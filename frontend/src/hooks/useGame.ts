import { useCallback, useEffect, useRef, useState } from "react";
import { REVEAL_MS, type BoardRow } from "../components/Board";
import {
  encryptGuess,
  guessPoints,
  pointsFor,
  readBoard,
  readClassicAnswer,
  readGame,
  settle,
  submitGuess,
  type Encrypted,
  type GameRef,
  type GameState,
  type GuessStep,
  type Points,
} from "../lib/game";
import { useSession } from "../lib/session";
import { sound } from "../lib/sound";
import type { WalletMode } from "../lib/wallet";
// Word-list check is paused for now; restore isValidWord to the import when re-enabling it.
import { MAX_GUESSES, WORD_LENGTH, /* isValidWord, */ isWin, type Mark } from "../lib/word";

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
    decrypting: "Decrypting your colours. The first time, MetaMask asks you to sign once so only you can read them",
  },
};

export type GamePhase = "loading" | "playing" | "submitting" | "settling" | "over" | "error";

export interface GameResult {
  won: boolean;
  guesses: number;
  points: Points;
}

const refKey = (r: GameRef | null) => (r ? `${r.mode}:${r.mode === "daily" ? r.day : r.id}` : "");

const MARK_RANK: Record<Mark, number> = { miss: 0, yellow: 1, green: 2 };
export function letterMarksFrom(rows: BoardRow[]): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  for (const row of rows) {
    row.marks?.forEach((m, i) => {
      const ch = row.word[i];
      if (!out[ch] || MARK_RANK[m] > MARK_RANK[out[ch]]) out[ch] = m;
    });
  }
  return out;
}

/** The whole play loop for one game: restore the board, guess, settle the result, show the answer. */
export function useGame(ref: GameRef | null) {
  const { mode, flash, refresh, setPending } = useSession();
  const [phase, setPhase] = useState<GamePhase>("loading");
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [current, setCurrent] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GameResult | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  /** Set when a game finishes while the player watches (not when opening an old one): pages open the result. */
  const [justFinished, setJustFinished] = useState(false);
  /** Bumped when the player solves the word, after the winning row has turned over: pages fire confetti. */
  const [celebrate, setCelebrate] = useState(0);
  const [shake, setShake] = useState(false);
  const preEncrypted = useRef<{ word: string; promise: Promise<Encrypted> } | null>(null);
  const key = refKey(ref);
  const refRef = useRef(ref);
  refRef.current = ref;

  const played = rows.filter((r) => r.marks);

  const showOver = useCallback(async (r: GameRef, g: GameState, won: boolean, points: Points) => {
    setResult({ won, guesses: g.guessCount, points });
    setPhase("over");
    setStatus("");
    if (r.mode === "classic" && g.wordHandle && !won) {
      try {
        setAnswer(await readClassicAnswer(g.wordHandle));
      } catch {
        /* the answer is a nice-to-have */
      }
    }
  }, []);

  const doSettle = useCallback(
    async (r: GameRef) => {
      try {
        setPhase("settling");
        setStatus(
          mode === "metamask"
            ? "Recording your result. Confirm in MetaMask (up to 2 transactions)"
            : "Recording your result on the leaderboard",
        );
        const res = await settle(r);
        const g = await readGame(r);
        void refresh();
        await showOver(r, { ...g, guessCount: g.guessCount || MAX_GUESSES }, res.won, res.points);
        setJustFinished(true);
      } catch (e) {
        setError(`Couldn't record your result: ${e instanceof Error ? e.message : String(e)}`);
        setPhase("error");
      }
    },
    [mode, refresh, showOver],
  );

  const load = useCallback(async () => {
    const r = refRef.current;
    if (!r) return;
    try {
      setPhase("loading");
      setError(null);
      setRows([]);
      setCurrent("");
      setResult(null);
      setAnswer(null);
      setLastTx(null);
      setJustFinished(false);
      setStatus("Loading the board");
      const g = await readGame(r);
      if (g.guessCount > 0) {
        setStatus("Decrypting your earlier guesses");
        setRows(await readBoard(r, g.guessCount));
      }
      if (g.finished || g.guessCount >= MAX_GUESSES) {
        if (!g.claimed) void doSettle(r);
        else await showOver(r, g, g.won, pointsFor(r.mode, g.guessCount, g.won, g.score));
        return;
      }
      setStatus("");
      setPhase("playing");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }, [doSettle, showOver]);

  useEffect(() => {
    if (key) void load();
  }, [key, load]);

  const submit = useCallback(async () => {
    const r = refRef.current;
    if (!r) return;
    const word = current;
    if (word.length < WORD_LENGTH) {
      sound.error();
      setShake(true);
      setTimeout(() => setShake(false), 400);
      return flash("Not enough letters");
    }
    // Word-list check paused: any 5 letters are sent to the contract for now. Re-enable later.
    // if (!isValidWord(word)) {
    //   setRows((rs) => [...rs.slice(0, played.length), { word, invalid: true }]);
    //   setTimeout(() => setRows((rs) => rs.map((row) => ({ ...row, invalid: false }))), 500);
    //   return flash("Not in the word list");
    // }
    const index = played.length;
    const encrypted = preEncrypted.current?.word === word ? preEncrypted.current.promise : encryptGuess(word);
    preEncrypted.current = null;

    setPhase("submitting");
    setCurrent("");
    setRows((rs) => [...rs.slice(0, index), { word, pending: true }]);
    setElapsed(0);
    setStartedAt(Date.now());
    try {
      const { marks, txHash } = await submitGuess(r, index, encrypted, (step) =>
        setStatus(STEP_TEXT[mode ?? "quick"][step]),
      );
      setLastTx(txHash);
      setRows((rs) => [...rs.slice(0, index), { word, marks, fresh: true }]);
      setStartedAt(null);
      void refresh();
      const earned = guessPoints(marks);
      const soFar = [...played.map((p) => p.marks!), marks].reduce((sum, m) => sum + guessPoints(m), 0);
      const tally = `+${earned} ${earned === 1 ? "point" : "points"}, ${soFar} this game`;
      if (isWin(marks) || index + 1 >= MAX_GUESSES) {
        const won = isWin(marks);
        setStatus(won ? `Solved. ${tally}` : `Out of guesses. ${tally}`);
        // Let the row turn over (and bounce, on a win) before the fanfare, then record the result.
        setTimeout(
          () => {
            if (won) {
              sound.win();
              setCelebrate((n) => n + 1);
            } else sound.lose();
          },
          won ? REVEAL_MS + 450 : REVEAL_MS + 150,
        );
        setTimeout(() => void doSettle(r), REVEAL_MS + 2200);
      } else {
        setStatus("");
        setPhase("playing");
      }
    } catch (e) {
      setStartedAt(null);
      setRows((rs) => rs.slice(0, index));
      setCurrent(word);
      setStatus("");
      setPhase("playing");
      sound.error();
      flash(`Guess not sent: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      void refresh();
    }
  }, [current, doSettle, flash, mode, played, refresh]);

  const onKey = useCallback(
    (k: string) => {
      if (phase !== "playing") return;
      if (k === "Enter") return void submit();
      if (k === "Backspace") {
        sound.key();
        return setCurrent((c) => c.slice(0, -1));
      }
      if (/^[a-z]$/i.test(k)) {
        sound.key();
        setCurrent((c) => (c.length < WORD_LENGTH ? c + k.toLowerCase() : c));
      }
    },
    [phase, submit],
  );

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

  const runningScore = played.reduce((sum, r) => sum + guessPoints(r.marks!), 0);
  /** This game's points so far, with the daily double: shown at once, recorded on-chain when the game ends. */
  const pendingPoints =
    ref && result === null ? pointsFor(ref.mode, played.length, false, runningScore).total : 0;

  // Show the points in the header straight away. Once the result is recorded they're part of the total.
  useEffect(() => {
    setPending(pendingPoints);
  }, [pendingPoints, setPending]);
  useEffect(() => () => setPending(0), [setPending]);

  const displayRows: BoardRow[] =
    phase === "playing" && played.length < MAX_GUESSES
      ? [...rows.slice(0, played.length), { word: current, invalid: shake }]
      : rows;

  return {
    mode: ref?.mode ?? null,
    phase,
    rows,
    played,
    displayRows,
    status,
    error,
    result,
    answer,
    lastTx,
    elapsed,
    /** True while a guess is in flight (the seconds counter is running). */
    timing: startedAt !== null,
    justFinished,
    celebrate,
    letterMarks: letterMarksFrom(rows),
    /** Colour points so far, worked out from the decrypted colours (the contract keeps the same total, encrypted). */
    runningScore,
    pendingPoints,
    onKey,
    reload: load,
  };
}

export type Game = ReturnType<typeof useGame>;
