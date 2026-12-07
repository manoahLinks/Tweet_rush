import { ChevronLeft } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Game } from "../hooks/useGame";
import { explorerTx } from "../lib/chain";
import { Board, type BoardRow } from "./Board";
import { Keyboard } from "./Keyboard";

export function PageHead({ back, title, sub, action }: { back?: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="pagehead">
      {back ? (
        <Link to={back} className="icon-btn" aria-label="Back">
          <ChevronLeft size={22} aria-hidden="true" />
        </Link>
      ) : (
        <span />
      )}
      <div className="pagehead__title">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {action ?? <span />}
    </div>
  );
}

/**
 * Board, status line and keyboard for one game. `rowsOverride` replaces the board (e.g. while a word is drawn),
 * and `below` replaces the keyboard when the game isn't taking guesses.
 */
export function GameScreen({
  game,
  rowsOverride,
  statusOverride,
  timer,
  below,
}: {
  game: Game | null;
  rowsOverride?: BoardRow[];
  statusOverride?: string;
  timer?: number;
  below?: ReactNode;
}) {
  const typing = game && (game.phase === "playing" || game.phase === "submitting");
  const onKey = game?.onKey;

  // Physical keyboard, ignored while a dialog is open.
  useEffect(() => {
    if (!onKey) return;
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      onKey(e.key);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onKey]);

  const status = statusOverride ?? game?.status ?? "";
  const seconds = timer ?? (game?.timing ? game.elapsed : undefined);

  return (
    <div className="game">
      <Board rows={rowsOverride ?? game?.displayRows ?? []} currentIndex={game?.played.length ?? 0} />
      <p className="status" role="status" aria-live="polite">
        {status}
        {seconds !== undefined && status && (
          <>
            {" "}
            <span className="status__timer">{seconds}s</span>
          </>
        )}
      </p>
      {!rowsOverride && typing && game.played.length > 0 && (
        <p className="pending-points">
          <strong>{game.pendingPoints}</strong> points this game, added to your total when it ends
        </p>
      )}
      {!rowsOverride && typing ? (
        <Keyboard letterMarks={game.letterMarks} onKey={game.onKey} disabled={game.phase !== "playing"} />
      ) : (
        below
      )}
      {game?.lastTx && (
        <a className="txlink" href={explorerTx(game.lastTx)} target="_blank" rel="noreferrer">
          Last guess on Etherscan
        </a>
      )}
    </div>
  );
}
