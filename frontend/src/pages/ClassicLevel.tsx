import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { GameScreen, PageHead } from "../components/GameScreen";
import { ResultDialog } from "../components/ResultDialog";
import { WalletGate } from "../components/WalletGate";
import { DRAWING_ROWS, useDraw } from "../hooks/useDraw";
import { useGame } from "../hooks/useGame";
import { drawClassic, readClassicCount, type GameRef } from "../lib/game";

export function ClassicLevelPage() {
  return (
    <WalletGate>
      <ClassicLevel />
    </WalletGate>
  );
}

function ClassicLevel() {
  const params = useParams();
  const navigate = useNavigate();
  const level = Number(params.level);
  const id = BigInt(Number.isInteger(level) && level > 0 ? level - 1 : 0);
  // The player's level count, tagged with the level it was read for: a stale count from the previous
  // level (or from a node a block behind, right after a draw) must not bounce the player back to the map.
  const drawn = (useLocation().state as { drawn?: number } | null)?.drawn;
  const [known, setKnown] = useState<{ id: bigint; count: bigint } | null>(
    drawn !== undefined ? { id: BigInt(drawn), count: BigInt(drawn) + 1n } : null,
  );
  const count = known && known.id === id ? known.count : null;
  const [resultOpen, setResultOpen] = useState(false);
  const draw = useDraw();
  const exists = count !== null && id < count;
  const ref: GameRef | null = exists ? { mode: "classic", id } : null;
  const game = useGame(ref);

  useEffect(() => {
    setResultOpen(false);
    void readClassicCount().then((c) =>
      setKnown((k) => ({ id, count: k && k.id === id && k.count > c ? k.count : c })),
    );
  }, [id]);

  useEffect(() => {
    if (game.justFinished) setResultOpen(true);
  }, [game.justFinished]);

  // Levels that haven't been drawn yet are reached from the map, never by URL.
  if (!Number.isInteger(level) || level < 1 || (count !== null && !exists)) return <Navigate to="/classic" replace />;

  const nextLevel = async () => {
    setResultOpen(false);
    const newId = await draw.run(drawClassic);
    if (newId === null) return;
    setKnown({ id: newId, count: newId + 1n });
    navigate(`/classic/${Number(newId) + 1}`);
  };

  const finished = game.phase === "over";
  const isLatest = count !== null && id === count - 1n;

  let below = null;
  if (draw.drawing) {
    below = (
      <p className="page__note">Eight encrypted random bits pick one of 256 words. Not even this page knows which.</p>
    );
  } else if (finished && game.result) {
    below = (
      <section className="panel">
        <h2>{game.result.won ? `Solved in ${game.result.guesses}` : "Out of guesses"}</h2>
        {game.result.won ? (
          <p className="score">
            <strong>+{game.result.points}</strong>
            <span>points</span>
          </p>
        ) : (
          game.answer && <p className="muted">The word was {game.answer.toUpperCase()}.</p>
        )}
        <div className="panel__actions">
          {isLatest ? (
            <button className="btn btn--primary" onClick={nextLevel}>
              Unlock level {level + 1}
            </button>
          ) : (
            <Link className="btn btn--primary" to={`/classic/${level + 1}`}>
              Go to level {level + 1}
            </Link>
          )}
          <button className="btn" onClick={() => setResultOpen(true)}>
            Share result
          </button>
          <Link className="btn btn--quiet" to="/classic">
            Back to the map
          </Link>
        </div>
      </section>
    );
  } else if (game.phase === "error") {
    below = (
      <section className="panel">
        <h2>Something went wrong</h2>
        <p className="error">{game.error}</p>
        <div className="panel__actions">
          <button className="btn btn--primary" onClick={() => void game.reload()}>
            Try again
          </button>
        </div>
      </section>
    );
  } else if (game.phase === "settling") {
    below = <p className="page__note">Publishing whether you solved it, with a proof the contract checks.</p>;
  }

  return (
    <>
      <PageHead back="/classic" title={`Level ${level}`} sub="Classic. Your own secret word." />
      <GameScreen
        game={ref ? game : null}
        rowsOverride={draw.drawing ? DRAWING_ROWS : undefined}
        statusOverride={draw.drawing ? draw.status : count === null ? "Loading the level" : undefined}
        timer={draw.drawing ? draw.elapsed : undefined}
        below={below}
      />
      <ResultDialog
        open={resultOpen}
        onClose={() => setResultOpen(false)}
        label={`Classic level ${level}`}
        result={game.result}
        answer={game.answer}
        rows={game.rows}
        lossText="Better luck on the next level."
        primary={
          isLatest ? (
            <button className="btn btn--primary" onClick={nextLevel}>
              Unlock level {level + 1}
            </button>
          ) : (
            <Link className="btn btn--primary" to={`/classic/${level + 1}`} onClick={() => setResultOpen(false)}>
              Go to level {level + 1}
            </Link>
          )
        }
      />
    </>
  );
}
