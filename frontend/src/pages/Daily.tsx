import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { GameScreen, PageHead } from "../components/GameScreen";
import { ScoreTally } from "../components/ScoreTally";
import { ResultDialog } from "../components/ResultDialog";
import { WalletGate } from "../components/WalletGate";
import { useCountdown } from "../hooks/useCountdown";
import { DRAWING_ROWS, useDraw } from "../hooks/useDraw";
import { useGame } from "../hooks/useGame";
import { LAUNCH_DAY } from "../lib/config";
import { drawDaily, readCurrentDay, readDay, readDayLength, type GameRef } from "../lib/game";

export function DailyPage() {
  return (
    <WalletGate>
      <DailyGame />
    </WalletGate>
  );
}

function DailyGame() {
  const [day, setDay] = useState<bigint | null>(null);
  const [dayLength, setDayLength] = useState(86_400n);
  const [ready, setReady] = useState<boolean | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const draw = useDraw();
  const ref: GameRef | null = day !== null && ready ? { mode: "daily", day } : null;
  const game = useGame(ref);
  const countdown = useCountdown(day, dayLength);

  useEffect(() => {
    void (async () => {
      const [d, len] = await Promise.all([readCurrentDay(), readDayLength()]);
      setDayLength(len);
      setDay(d);
      setReady((await readDay(d)).ready);
    })();
  }, []);

  useEffect(() => {
    if (game.justFinished) setResultOpen(true);
  }, [game.justFinished]);

  const label = day !== null ? `Daily ${(day - LAUNCH_DAY + 1n).toString()}` : "Daily";

  const doDraw = async () => {
    if (day === null) return;
    const ok = await draw.run(() => drawDaily(day));
    if (ok !== null) setReady(true);
  };

  let below = null;
  if (ready === false && !draw.drawing) {
    below = (
      <section className="panel">
        <h2>Today's word hasn't been drawn yet</h2>
        <p>
          The contract picks a random word that nobody can read, in a single transaction. Anyone can do it, once a day,
          and then everyone plays the same word.
        </p>
        <div className="panel__actions">
          <button className="btn btn--primary" onClick={doDraw}>
            Draw today's word
          </button>
        </div>
      </section>
    );
  } else if (draw.drawing) {
    below = (
      <p className="page__note">Eight encrypted random bits pick one of 256 words. Not even this page knows which.</p>
    );
  } else if (game.phase === "over" && game.result) {
    below = (
      <section className="panel">
        <h2>{game.result.won ? `Solved in ${game.result.guesses}` : "The word stays sealed until tomorrow"}</h2>
        <ScoreTally points={game.result.points} guesses={game.result.guesses} />
        <p className="muted">Next daily word in {countdown}.</p>
        <div className="panel__actions">
          <Link className="btn btn--primary" to="/classic">
            Play classic while you wait
          </Link>
          <button className="btn" onClick={() => setResultOpen(true)}>
            Share result
          </button>
          <Link className="btn btn--quiet" to="/leaderboard">
            Today's leaderboard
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
      <PageHead back="/" title="Daily" sub={`${label}. Same word for everyone, points count double.`} />
      <GameScreen
        game={ref ? game : null}
        rowsOverride={draw.drawing ? DRAWING_ROWS : undefined}
        statusOverride={draw.drawing ? draw.status : ready === null ? "Loading today's puzzle" : undefined}
        timer={draw.drawing ? draw.elapsed : undefined}
        below={below}
      />
      <ResultDialog
        open={resultOpen}
        onClose={() => setResultOpen(false)}
        label={label}
        result={game.result}
        answer={null}
        rows={game.rows}
        lossText="The word stays sealed until the day ends. Check yesterday's word on the leaderboard tomorrow."
        primary={
          <Link className="btn btn--primary" to="/classic">
            Play classic
          </Link>
        }
      />
    </>
  );
}
