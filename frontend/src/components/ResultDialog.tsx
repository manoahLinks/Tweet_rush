import type { ReactNode } from "react";
import type { GameResult } from "../hooks/useGame";
import { useSession } from "../lib/session";
import { marksToEmoji, MAX_GUESSES, type Mark } from "../lib/word";
import { Dialog } from "./Dialog";
import { ScoreTally } from "./ScoreTally";

export function ResultDialog({
  open,
  onClose,
  label,
  result,
  answer,
  rows,
  lossText,
  primary,
}: {
  open: boolean;
  onClose: () => void;
  label: string; // e.g. "Daily 3", "Classic level 7"
  result: GameResult | null;
  answer: string | null;
  rows: { word: string; marks?: Mark[] }[];
  lossText: string;
  primary: ReactNode;
}) {
  const { flash } = useSession();
  if (!result) return null;
  const played = rows.filter((r) => r.marks);
  const shareText = [
    `TweetRush ${label} ${result.won ? result.guesses : "X"}/${MAX_GUESSES}`,
    "",
    ...played.map((r) => marksToEmoji(r.marks!)),
    "",
    "The word was sealed with FHE. Nobody could peek, not even the devs.",
    window.location.origin,
  ].join("\n");
  const last = played[played.length - 1];

  return (
    <Dialog open={open} onClose={onClose} title={result.won ? `Solved in ${result.guesses}` : "Out of guesses"}>
      <section className="result">
        {last && (
          <p className="revealed-word" aria-label={`Last guess ${last.word}`}>
            {last.word.split("").map((c, i) => (
              <span key={i} className={`tile--${last.marks![i]}`}>
                {c}
              </span>
            ))}
          </p>
        )}
        {open && <ScoreTally points={result.points} guesses={result.guesses} animate />}
        {!result.won &&
          (answer ? (
            <div className="answer">
              <span className="muted">The word was</span>
              <p className="revealed-word" aria-label={`The word was ${answer}`}>
                {answer.split("").map((c, i) => (
                  <span key={i}>{c}</span>
                ))}
              </p>
            </div>
          ) : (
            <p className="muted">{lossText}</p>
          ))}
        <div className="panel__actions">
          {primary}
          <a
            className="btn"
            href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noreferrer"
          >
            Post on X
          </a>
          <button
            className="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(shareText);
              flash("Result copied");
            }}
          >
            Copy result
          </button>
        </div>
      </section>
    </Dialog>
  );
}
