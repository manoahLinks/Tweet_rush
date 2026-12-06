import { useEffect, useRef, useState } from "react";
import { formatEther } from "viem";
import { explorerAddress } from "../lib/chain";
import { FUND_AMOUNT } from "../lib/fund";
import { hasBrowserWallet, switchWallet, type WalletMode } from "../lib/wallet";
import {
  contractAddress,
  readDay,
  readRevealedWord,
  readWinners,
  revealWord,
  type DayState,
  type Winner,
} from "../lib/game";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function useCountdown(day: bigint, dayLength: bigint) {
  const [left, setLeft] = useState("");
  useEffect(() => {
    if (!day) return;
    const end = Number((day + 1n) * dayLength) * 1000;
    const tick = () => {
      const s = Math.max(0, Math.floor((end - Date.now()) / 1000));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      setLeft(h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [day, dayLength]);
  return left;
}

export function Sheet({
  open,
  onClose,
  day,
  dayLength,
  dayState,
  balance,
  onRefreshBalance,
  onFund,
  mode,
  address,
}: {
  open: boolean;
  onClose: () => void;
  day: bigint;
  dayLength: bigint;
  dayState: DayState | null;
  balance: bigint | null;
  onRefreshBalance: () => Promise<bigint>;
  onFund: () => Promise<void>;
  mode: WalletMode | null;
  address: string;
}) {
  const me = address.toLowerCase();
  const ref = useRef<HTMLDialogElement>(null);
  const [winners, setWinners] = useState<Winner[] | null>(null);
  const [yesterday, setYesterday] = useState<{ state: DayState; word?: string } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const countdown = useCountdown(day, dayLength);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open || !day) return;
    void readWinners(day).then(setWinners);
    void onRefreshBalance();
    void (async () => {
      const state = await readDay(day - 1n);
      setYesterday({ state });
      if (state.revealed) {
        try {
          setYesterday({ state, word: await readRevealedWord(day - 1n) });
        } catch {
          /* leave it unrevealed in the UI */
        }
      }
    })();
  }, [open, day, onRefreshBalance]);

  const doReveal = async () => {
    if (!yesterday) return;
    setRevealing(true);
    setRevealError(null);
    try {
      const word = await revealWord(day - 1n, yesterday.state.revealed);
      setYesterday({ state: { ...yesterday.state, revealed: true }, word });
    } catch (e) {
      setRevealError(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setRevealing(false);
    }
  };

  return (
    <dialog ref={ref} className="sheet" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="sheet__body">
        <div className="sheet__head">
          <h2>Today's board</h2>
          <button className="btn btn--quiet" onClick={onClose} aria-label="Close">
            Close
          </button>
        </div>

        <section>
          {winners === null ? (
            <p className="muted">Loading winners.</p>
          ) : winners.length === 0 ? (
            <p className="muted">
              {dayState?.ready ? "Nobody has solved today's word yet." : "Today's word hasn't been sealed yet."}
            </p>
          ) : (
            <ol className="leaderboard">
              {winners.map((w) => (
                <li key={w.player} className={w.player.toLowerCase() === me ? "you" : ""}>
                  <span>{w.player.toLowerCase() === me ? "You" : short(w.player)}</span>
                  <span>
                    {w.guesses} {w.guesses === 1 ? "guess" : "guesses"}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <p className="muted">Fewer guesses ranks higher. Next word in {countdown}.</p>
        </section>

        <section>
          <h3>Yesterday's word</h3>
          {!yesterday?.state.ready ? (
            <p className="muted">There was no puzzle yesterday.</p>
          ) : yesterday.word ? (
            <p className="revealed-word" aria-label={`Yesterday's word was ${yesterday.word}`}>
              {yesterday.word.split("").map((c, i) => (
                <span key={i}>{c}</span>
              ))}
            </p>
          ) : (
            <>
              <p className="muted">It's still sealed. Anyone can open it now that the day is over.</p>
              <button className="btn" onClick={doReveal} disabled={revealing}>
                {revealing ? "Opening the seal" : "Reveal yesterday's word"}
              </button>
              {revealError && <p className="error">{revealError}</p>}
            </>
          )}
        </section>

        <section>
          <h3>{mode === "metamask" ? "Playing with MetaMask" : "Playing with your game wallet"}</h3>
          <p className="muted">
            {mode === "metamask"
              ? "You confirm each guess in MetaMask."
              : "Lives in this browser and pays for your guesses, so there are no popups."}{" "}
            Balance: {balance === null ? "…" : `${Number(formatEther(balance)).toFixed(4)} Sepolia ETH`}
          </p>
          <code className="address">{address}</code>
          <div className="sheet__actions">
            {mode === "quick" && hasBrowserWallet() && (
              <button className="btn" onClick={onFund}>
                Top up {FUND_AMOUNT} ETH
              </button>
            )}
            {mode && (
              <button className="btn btn--quiet" onClick={switchWallet}>
                {mode === "metamask" ? "Switch to quick play" : "Switch to MetaMask"}
              </button>
            )}
          </div>
          <p className="muted small">Each wallet is a separate player with its own board for the day.</p>
        </section>

        <section>
          <h3>How nobody can peek</h3>
          <p className="muted">
            The contract picks the word with encrypted randomness and keeps it as ciphertext. Your guess is encrypted
            in this browser, compared with the sealed word under fully homomorphic encryption, and only you can decrypt
            your colours. No one, including the people who made this, can read the word until the day ends.
          </p>
          <a href={explorerAddress(contractAddress)} target="_blank" rel="noreferrer">
            Read the contract on Etherscan
          </a>
        </section>
      </div>
    </dialog>
  );
}
