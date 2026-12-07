import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useCountUp } from "../hooks/useCountUp";
import type { Game } from "../hooks/useGame";
import { explorerTx } from "../lib/chain";
import { MAX_GUESSES } from "../lib/word";
import { Board, REVEAL_MS, type BoardRow } from "./Board";
import { Confetti } from "./Confetti";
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
  const loading = !rowsOverride && (!game || game.phase === "loading");
  const seconds = timer ?? (game?.timing ? game.elapsed : undefined);

  return (
    <div className="game">
      {game && !rowsOverride && game.phase !== "loading" && <ScoreHud game={game} />}
      <Board
        rows={rowsOverride ?? game?.displayRows ?? []}
        currentIndex={game?.played.length ?? 0}
        loading={loading}
      />
      {game && game.celebrate > 0 && <Confetti key={game.celebrate} />}
      <p className="status" role="status" aria-live="polite">
        {status}
        {seconds !== undefined && status && (
          <>
            {" "}
            <span className="status__timer">{seconds}s</span>
          </>
        )}
      </p>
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

/**
 * Guess count and this game's points. The score counts up once the new row has turned over, with a "+N"
 * bubble for what the guess earned. Daily points are shown already doubled.
 */
function ScoreHud({ game }: { game: Game }) {
  const target = game.result ? game.result.points.total : game.pendingPoints;
  const shown = useCountUp(target, { delay: REVEAL_MS });
  const [gain, setGain] = useState<{ n: number; key: number } | null>(null);
  const last = useRef(target);

  useEffect(() => {
    const diff = target - last.current;
    last.current = target;
    if (diff <= 0) return;
    const show = setTimeout(() => setGain({ n: diff, key: Date.now() }), REVEAL_MS);
    const hide = setTimeout(() => setGain(null), REVEAL_MS + 1600);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [target]);

  const guess = Math.min(game.played.length + (game.phase === "over" ? 0 : 1), MAX_GUESSES);
  return (
    <div className="hud" aria-live="off">
      <div className="hud__cell">
        <span className="hud__label">{game.phase === "over" ? "Guesses" : "Guess"}</span>
        <span className="hud__value">
          {game.phase === "over" ? game.played.length : guess}
          <small>/{MAX_GUESSES}</small>
        </span>
      </div>
      {game.mode === "daily" && <span className="hud__badge">2× points</span>}
      <div className="hud__cell hud__cell--score" aria-label={`${target} points this game`}>
        <span className="hud__label">{game.phase === "over" ? "Final score" : "Score"}</span>
        <span className="hud__value hud__value--score" key={shown === target ? "done" : "counting"}>
          {shown}
        </span>
        {gain && (
          <span className="hud__gain" key={gain.key}>
            +{gain.n}
          </span>
        )}
      </div>
    </div>
  );
}
