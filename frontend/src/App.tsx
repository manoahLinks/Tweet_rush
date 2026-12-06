import { useCallback, useEffect, useRef, useState } from "react";
import { formatEther } from "viem";
import { Board, type BoardRow } from "./components/Board";
import { Keyboard } from "./components/Keyboard";
import { Sheet } from "./components/Sheet";
import { explorerTx } from "./lib/chain";
import { APP_URL, LAUNCH_DAY } from "./lib/config";
import { FUND_AMOUNT, MIN_PLAY_BALANCE, fundFromBrowserWallet } from "./lib/fund";
import {
  chooseQuickPlay,
  connectMetaMask,
  hasBrowserWallet,
  restoreWallet,
  type WalletMode,
} from "./lib/wallet";
import {
  CHUNK_COUNT,
  encryptGuess,
  readBalance,
  readBoard,
  readCurrentDay,
  readDay,
  readDayLength,
  readGame,
  sealDay,
  settle,
  submitGuess,
  type DayState,
  type Encrypted,
  type GameState,
  type GuessStep,
} from "./lib/game";
// Word-list check is paused for now; restore isValidWord to the import when re-enabling it.
import { MAX_GUESSES, WORD_LENGTH, /* isValidWord, */ isWin, marksToEmoji, type Mark } from "./lib/word";

const STEP_TEXT: Record<WalletMode, Record<GuessStep, string>> = {
  quick: {
    encrypting: "Encrypting your guess in the browser",
    sending: "Sending the sealed guess",
    mining: "Waiting for the block",
    decrypting: "Comparing against the sealed word and decrypting your colours",
  },
  metamask: {
    encrypting: "Encrypting your guess in the browser",
    sending: "Confirm the guess in MetaMask",
    mining: "Waiting for the block",
    decrypting:
      "Decrypting your colours. The first time, MetaMask asks you to sign once so only you can read them",
  },
};

type Phase = "loading" | "choose" | "unfunded" | "unsealed" | "sealing" | "playing" | "submitting" | "settling" | "over" | "error";

const MARK_RANK: Record<Mark, number> = { miss: 0, yellow: 1, green: 2 };

function letterMarksFrom(rows: BoardRow[]): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  for (const row of rows) {
    row.marks?.forEach((m, i) => {
      const ch = row.word[i];
      if (!out[ch] || MARK_RANK[m] > MARK_RANK[out[ch]]) out[ch] = m;
    });
  }
  return out;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [mode, setMode] = useState<WalletMode | null>(null);
  const [address, setAddress] = useState<string>("");
  const [day, setDay] = useState<bigint>(0n);
  const [dayLength, setDayLength] = useState<bigint>(86_400n);
  const [dayState, setDayState] = useState<DayState | null>(null);
  const [game, setGame] = useState<GameState | null>(null);
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [current, setCurrent] = useState("");
  const [balance, setBalance] = useState<bigint | null>(null);
  const [status, setStatus] = useState("Loading today's puzzle");
  const [error, setError] = useState<string | null>(null);
  const [sealProgress, setSealProgress] = useState(0);
  const [lastTx, setLastTx] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const modeRef = useRef<WalletMode | null>(null);
  modeRef.current = mode;
  const preEncrypted = useRef<{ word: string; promise: Promise<Encrypted> } | null>(null);

  const puzzleNumber = day ? day - LAUNCH_DAY + 1n : 0n;
  const played = rows.filter((r) => r.marks);
  const won = played.length > 0 && isWin(played[played.length - 1].marks!);

  const flash = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 2200);
  }, []);

  const refreshBalance = useCallback(async () => {
    const b = await readBalance();
    setBalance(b);
    return b;
  }, []);

  // ---------------------------------------------------------------- load
  const load = useCallback(async () => {
    try {
      setPhase("loading");
      setError(null);
      setStatus("Loading today's puzzle");
      const w = await restoreWallet();
      if (!w) {
        setStatus("");
        setPhase("choose");
        return;
      }
      setMode(w.mode);
      setAddress(w.address);
      const [d, len] = await Promise.all([readCurrentDay(), readDayLength()]);
      setDay(d);
      setDayLength(len);
      const [ds, g, b] = await Promise.all([readDay(d), readGame(d), refreshBalance()]);
      setDayState(ds);
      setGame(g);
      setSealProgress((ds.started ? 1 : 0) + ds.chunksBuilt);

      if (g.guessCount > 0) {
        setStatus("Decrypting your earlier guesses");
        const board = await readBoard(d, g.guessCount);
        setRows(board.map((r) => ({ ...r })));
      }
      if (g.finished || g.guessCount >= MAX_GUESSES) {
        setPhase(g.claimed ? "over" : "settling");
        if (!g.claimed) void doSettle(d);
        else setStatus(g.won ? `Solved in ${g.guessCount}` : "Out of guesses today");
        return;
      }
      setStatus("");
      if (b < MIN_PLAY_BALANCE) return setPhase("unfunded");
      if (!ds.ready) return setPhase("unsealed");
      setPhase("playing");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshBalance]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---------------------------------------------------------------- settle (record result on-chain)
  const doSettle = useCallback(
    async (d: bigint) => {
      try {
        setPhase("settling");
        setStatus(
          modeRef.current === "metamask"
            ? "Recording your result. Confirm in MetaMask (up to 2 transactions)"
            : "Recording your result on the leaderboard",
        );
        const didWin = await settle(d);
        setGame(await readGame(d));
        setStatus(didWin ? "Solved" : "Out of guesses today");
        setPhase("over");
        setSheetOpen(true);
      } catch (e) {
        setError(`Couldn't record your result: ${e instanceof Error ? e.message : String(e)}`);
        setPhase("error");
      }
    },
    [],
  );

  // ---------------------------------------------------------------- seal today's word
  const doSeal = useCallback(async () => {
    try {
      setPhase("sealing");
      await sealDay(day, (done) => setSealProgress(done));
      setDayState(await readDay(day));
      await refreshBalance();
      setStatus("");
      setPhase("playing");
    } catch (e) {
      setError(`Sealing stopped: ${e instanceof Error ? e.message : String(e)}`);
      setPhase("error");
    }
  }, [day, refreshBalance]);

  // ---------------------------------------------------------------- funding
  const doFund = useCallback(async () => {
    try {
      setStatus("Confirm the transfer in your wallet");
      await fundFromBrowserWallet();
      flash("Game wallet funded");
      await load();
    } catch (e) {
      setStatus("");
      flash(e instanceof Error ? e.message.split("\n")[0] : "Transfer cancelled");
    }
  }, [flash, load]);

  // ---------------------------------------------------------------- wallet choice
  const pickQuick = useCallback(() => {
    chooseQuickPlay();
    void load();
  }, [load]);

  const pickMetaMask = useCallback(async () => {
    try {
      setStatus("Connect in MetaMask");
      await connectMetaMask();
      await load();
    } catch (e) {
      setStatus("");
      flash(e instanceof Error ? e.message.split("\n")[0] : "Connection cancelled");
    }
  }, [flash, load]);

  // ---------------------------------------------------------------- guessing
  const doSubmit = useCallback(async () => {
    const word = current;
    if (word.length < WORD_LENGTH) return flash("Not enough letters");
    // Word-list check paused: any 5 letters are sent to the contract for now. Re-enable later.
    // if (!isValidWord(word)) {
    //   setRows((r) => [...r.slice(0, played.length), { word, invalid: true }]);
    //   setTimeout(() => setRows((r) => r.map((row) => ({ ...row, invalid: false }))), 500);
    //   return flash("Not in the word list");
    // }
    const index = played.length;
    const encrypted =
      preEncrypted.current?.word === word ? preEncrypted.current.promise : encryptGuess(word);
    preEncrypted.current = null;

    setPhase("submitting");
    setCurrent("");
    setRows((r) => [...r.slice(0, index), { word, pending: true }]);
    setStartedAt(Date.now());
    try {
      const { marks, txHash } = await submitGuess(day, index, encrypted, (step) => setStatus(STEP_TEXT[mode ?? "quick"][step]));
      setLastTx(txHash);
      const newRows = [...rows.slice(0, index), { word, marks, fresh: true }];
      setRows(newRows);
      setStartedAt(null);
      void refreshBalance();
      if (isWin(marks) || index + 1 >= MAX_GUESSES) {
        setTimeout(() => void doSettle(day), 1200);
        setStatus(isWin(marks) ? "Solved" : "Out of guesses");
      } else {
        setStatus("");
        setPhase("playing");
      }
    } catch (e) {
      setStartedAt(null);
      setRows((r) => r.slice(0, index));
      setCurrent(word);
      setStatus("");
      setPhase("playing");
      flash(`Guess not sent: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      void refreshBalance();
    }
  }, [current, day, doSettle, flash, mode, played.length, refreshBalance, rows]);

  const onKey = useCallback(
    (key: string) => {
      if (phase !== "playing") return;
      if (key === "Enter") return void doSubmit();
      if (key === "Backspace") return setCurrent((c) => c.slice(0, -1));
      if (/^[a-z]$/i.test(key)) setCurrent((c) => (c.length < WORD_LENGTH ? c + key.toLowerCase() : c));
    },
    [doSubmit, phase],
  );

  // Physical keyboard
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || sheetOpen) return;
      onKey(e.key);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onKey, sheetOpen]);

  // Encrypt as soon as 5 letters are typed, so Enter only has to send it.
  useEffect(() => {
    if (phase === "playing" && current.length === WORD_LENGTH /* && isValidWord(current) */) {
      if (preEncrypted.current?.word !== current) {
        const promise = encryptGuess(current);
        promise.catch(() => {
          if (preEncrypted.current?.promise === promise) preEncrypted.current = null;
        });
        preEncrypted.current = { word: current, promise };
      }
    }
  }, [current, phase]);

  // Seconds counter on the pending row
  useEffect(() => {
    if (!startedAt) return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => clearInterval(id);
  }, [startedAt]);

  // ---------------------------------------------------------------- render helpers
  const displayRows: BoardRow[] =
    phase === "playing" && played.length < MAX_GUESSES ? [...rows.slice(0, played.length), { word: current }] : rows;

  const shareText = [
    `TweetRush #${puzzleNumber} ${won ? played.length : "X"}/${MAX_GUESSES}`,
    "",
    ...played.map((r) => marksToEmoji(r.marks!)),
    "",
    "The word was sealed with FHE. Nobody could peek, not even the devs.",
    APP_URL,
  ].join("\n");

  const copyShare = async () => {
    await navigator.clipboard.writeText(shareText);
    flash("Result copied");
  };

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="brand">
          Tweet<span aria-hidden="true">/</span>Rush
        </h1>
        <div className="topbar__meta">
          {puzzleNumber > 0n && <span className="puzzle-no">Puzzle {puzzleNumber.toString()}</span>}
          <button className="chip" onClick={() => setSheetOpen(true)} aria-haspopup="dialog">
            {mode === "metamask" ? "MetaMask" : mode === "quick" ? "Quick play" : "Wallet"}
            {balance !== null && <span className="chip__bal">{Number(formatEther(balance)).toFixed(3)} ETH</span>}
            <span className="chip__sep" aria-hidden="true" />
            Board
          </button>
        </div>
      </header>

      <main className="stage">
        <Board rows={displayRows} currentIndex={played.length} />

        <p className="status" role="status" aria-live="polite">
          {phase === "submitting" ? (
            <>
              {status} <span className="status__timer">{elapsed}s</span>
            </>
          ) : (
            status
          )}
        </p>

        {phase === "playing" || phase === "submitting" ? (
          <Keyboard letterMarks={letterMarksFrom(rows)} onKey={onKey} disabled={phase !== "playing"} />
        ) : (
          <section className="panel">
            {phase === "loading" && <p className="panel__lead">Reading the contract on Sepolia.</p>}

            {phase === "choose" && (
              <>
                <h2>How do you want to play?</h2>
                <div className="choices">
                  <button className="choice" onClick={pickQuick}>
                    <strong>Quick play</strong>
                    <span>
                      No popups. A game wallet is created in this browser; top it up once with test ETH. The
                      leaderboard shows the game wallet's address.
                    </span>
                  </button>
                  <button className="choice" onClick={pickMetaMask} disabled={!hasBrowserWallet()}>
                    <strong>Connect MetaMask</strong>
                    <span>
                      {hasBrowserWallet()
                        ? "Your own address on the leaderboard. You confirm each guess in MetaMask, so play is slower."
                        : "No browser wallet found in this browser."}
                    </span>
                  </button>
                </div>
              </>
            )}

            {phase === "unfunded" && mode === "metamask" && (
              <>
                <h2>Your MetaMask account needs Sepolia ETH</h2>
                <p>
                  Each guess is a transaction on the Sepolia test network. Get free test ETH from a Sepolia faucet for
                  this address, then check again.
                </p>
                <code className="address">{address}</code>
                <div className="panel__actions">
                  <button className="btn btn--primary" onClick={() => void load()}>
                    Check again
                  </button>
                </div>
              </>
            )}

            {phase === "unfunded" && mode === "quick" && (
              <>
                <h2>Fund your game wallet</h2>
                <p>
                  Each guess is an encrypted transaction. Your game wallet lives in this browser, so you won't see a
                  wallet popup per guess. It needs a little Sepolia test ETH first.
                </p>
                <code className="address">{address}</code>
                <div className="panel__actions">
                  {hasBrowserWallet() && (
                    <button className="btn btn--primary" onClick={doFund}>
                      Send {FUND_AMOUNT} ETH from my wallet
                    </button>
                  )}
                  <button
                    className="btn"
                    onClick={async () => {
                      await navigator.clipboard.writeText(address);
                      flash("Address copied");
                    }}
                  >
                    Copy address
                  </button>
                  <button className="btn btn--quiet" onClick={() => void load()}>
                    I've sent it, check again
                  </button>
                </div>
              </>
            )}

            {(phase === "unsealed" || phase === "sealing") && (
              <>
                <h2>{phase === "sealing" ? "Sealing today's word" : "Today's word isn't sealed yet"}</h2>
                <p>
                  The contract draws a random word that nobody can read, then locks it in over {CHUNK_COUNT + 1}{" "}
                  transactions. It takes two or three minutes, once a day, and anyone can do it.
                  {mode === "metamask" && " With MetaMask you'll confirm each of those transactions."}
                </p>
                <div
                  className="seal-meter"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={CHUNK_COUNT + 1}
                  aria-valuenow={sealProgress}
                  aria-label="Sealing progress"
                >
                  {Array.from({ length: CHUNK_COUNT + 1 }, (_, i) => (
                    <span key={i} className={i < sealProgress ? "on" : i === sealProgress && phase === "sealing" ? "busy" : ""} />
                  ))}
                </div>
                {phase === "unsealed" && (
                  <div className="panel__actions">
                    <button className="btn btn--primary" onClick={doSeal}>
                      Seal today's word
                    </button>
                  </div>
                )}
              </>
            )}

            {phase === "settling" && <p className="panel__lead">Publishing whether you solved it, with a proof the contract checks.</p>}

            {phase === "over" && (
              <>
                <h2>{game?.won || won ? `Solved in ${played.length}` : "The word stays sealed until tomorrow"}</h2>
                <pre className="share">{played.map((r) => marksToEmoji(r.marks!)).join("\n")}</pre>
                <div className="panel__actions">
                  <a
                    className="btn btn--primary"
                    href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Post on X
                  </a>
                  <button className="btn" onClick={copyShare}>
                    Copy result
                  </button>
                  <button className="btn btn--quiet" onClick={() => setSheetOpen(true)}>
                    See the board
                  </button>
                </div>
              </>
            )}

            {phase === "error" && (
              <>
                <h2>Something went wrong</h2>
                <p className="error">{error}</p>
                <div className="panel__actions">
                  <button className="btn btn--primary" onClick={() => void load()}>
                    Try again
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {lastTx && (
          <a className="txlink" href={explorerTx(lastTx)} target="_blank" rel="noreferrer">
            Last guess on Etherscan
          </a>
        )}
      </main>

      {toast && (
        <div className="toast" role="alert">
          {toast}
        </div>
      )}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        day={day}
        dayLength={dayLength}
        dayState={dayState}
        balance={balance}
        onRefreshBalance={refreshBalance}
        onFund={doFund}
        mode={mode}
        address={address}
      />
    </div>
  );
}
