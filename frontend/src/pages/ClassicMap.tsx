import { Lock, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHead } from "../components/GameScreen";
import { WalletGate } from "../components/WalletGate";
import { useDraw } from "../hooks/useDraw";
import { drawClassic, readClassicLevels, type LevelSummary } from "../lib/game";
import { MAX_GUESSES } from "../lib/word";

type LevelState = "won" | "lost" | "playing" | "next" | "locked";

const SPACING = 112; // px between levels
const SWING = 30; // % of the width the path swings either side of centre

const levelX = (i: number) => 50 + Math.sin(i * 1.3) * SWING;
const levelY = (i: number) => i * SPACING + 56;

export function ClassicMapPage() {
  return (
    <WalletGate>
      <ClassicMap />
    </WalletGate>
  );
}

function ClassicMap() {
  const navigate = useNavigate();
  const [levels, setLevels] = useState<LevelSummary[] | null>(null);
  const draw = useDraw();
  const hereRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    void readClassicLevels().then(setLevels);
  }, []);

  // Bring the current level into view once the map is drawn.
  useEffect(() => {
    if (levels) hereRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [levels]);

  if (!levels) return <p className="page__note">Loading your levels.</p>;

  const count = levels.length;
  const last = levels[count - 1];
  const nextUnlocked = !last || last.finished;
  const total = Math.max(count + 5, 10);
  const states: LevelState[] = Array.from({ length: total }, (_, i) => {
    const l = levels[i];
    if (l) return !l.finished ? "playing" : l.won ? "won" : "lost";
    if (i === count && nextUnlocked) return "next";
    return "locked";
  });
  const hereIndex = nextUnlocked ? count : count - 1;
  const wins = levels.filter((l) => l.won).length;

  const startNext = async () => {
    const id = await draw.run(drawClassic);
    // Tell the level page it exists, in case its first read hits a node a block behind.
    if (id !== null) navigate(`/classic/${Number(id) + 1}`, { state: { drawn: Number(id) } });
  };

  const open = (i: number) => {
    if (states[i] === "next") void startNext();
    else if (states[i] !== "locked") navigate(`/classic/${i + 1}`);
  };

  const path = states
    .map((_, i) => {
      if (i === 0) return `M ${levelX(0)} ${levelY(0)}`;
      const midY = (levelY(i - 1) + levelY(i)) / 2;
      return `C ${levelX(i - 1)} ${midY}, ${levelX(i)} ${midY}, ${levelX(i)} ${levelY(i)}`;
    })
    .join(" ");
  const height = levelY(total - 1) + 72;

  return (
    <>
      <PageHead
        back="/"
        title="Classic"
        sub={count ? `${wins} of ${count} levels solved` : "Every level is a new secret word"}
        action={
          <button
            className="btn btn--primary btn--small"
            onClick={startNext}
            disabled={!nextUnlocked || draw.drawing}
            title={nextUnlocked ? undefined : `Finish level ${count} first`}
          >
            {nextUnlocked ? <Plus size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}
            {draw.drawing ? "Drawing" : "New level"}
          </button>
        }
      />
      {draw.drawing && (
        <p className="status" role="status">
          {draw.status} <span className="status__timer">{draw.elapsed}s</span>
        </p>
      )}
      {!nextUnlocked && (
        <p className="page__note">
          Level {count} is still open. Finish it to unlock level {count + 1}.
        </p>
      )}

      <div className="map" style={{ height }}>
        <svg className="map__trail" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={path} vectorEffect="non-scaling-stroke" />
        </svg>
        <ol className="map__levels" aria-label="Levels">
          {states.map((state, i) => {
            const l = levels[i];
            const here = i === hereIndex;
            const label =
              state === "won"
                ? `Level ${i + 1}, solved in ${l.guessCount}`
                : state === "lost"
                  ? `Level ${i + 1}, not solved`
                  : state === "playing"
                    ? `Level ${i + 1}, in progress, ${l.guessCount} of ${MAX_GUESSES} guesses`
                    : state === "next"
                      ? `Level ${i + 1}, draw a new word`
                      : `Level ${i + 1}, locked`;
            return (
              <li
                key={i}
                className="map__stop"
                style={{ left: `${levelX(i)}%`, top: levelY(i) }}
                ref={here ? hereRef : undefined}
              >
                {here && <span className="map__here">{state === "next" ? "Next" : "You're here"}</span>}
                <button
                  className={`level level--${state}`}
                  onClick={() => open(i)}
                  disabled={state === "locked" || (state === "next" && draw.drawing)}
                  aria-label={label}
                >
                  {state === "locked" ? <Lock size={20} aria-hidden="true" /> : <span className="level__no">{i + 1}</span>}
                  {state === "won" && <span className="level__tag">{l.guessCount}/{MAX_GUESSES}</span>}
                  {state === "lost" && <span className="level__tag">X/{MAX_GUESSES}</span>}
                  {state === "playing" && <span className="level__tag">Play</span>}
                  {state === "next" && <span className="level__tag">{draw.drawing ? "…" : "Draw"}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </>
  );
}
