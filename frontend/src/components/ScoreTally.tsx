import { useEffect, useState } from "react";
import { useCountUp } from "../hooks/useCountUp";
import type { Points } from "../lib/game";
import { reducedMotion, sound } from "../lib/sound";

const STEP_MS = 750;

/**
 * How the points add up: colour points, solve bonus, daily double, then the total.
 * With `animate`, the lines land one at a time and each number counts up from zero; the total lands last with a coin.
 */
export function ScoreTally({ points, guesses, animate = false }: { points: Points; guesses: number; animate?: boolean }) {
  const lines = [
    { label: "Greens and yellows", value: points.score, prefix: "" },
    ...(points.bonus ? [{ label: `Solve bonus, ${guesses} ${guesses === 1 ? "guess" : "guesses"}`, value: points.bonus, prefix: "+" }] : []),
    ...(points.multiplier > 1 ? [{ label: "Daily double", value: points.multiplier, prefix: "×" }] : []),
  ];
  const still = !animate || reducedMotion();
  // stage n: the first n lines are showing; lines.length + 1 shows the total
  const [stage, setStage] = useState(still ? lines.length + 1 : 0);

  useEffect(() => {
    if (still) return;
    const timers = Array.from({ length: lines.length + 1 }, (_, i) =>
      setTimeout(() => setStage(i + 1), 250 + i * STEP_MS),
    );
    return () => timers.forEach(clearTimeout);
  }, [still, lines.length]);

  const totalShown = stage > lines.length;

  return (
    <div className="tally">
      <ul className="tally__lines">
        {lines.map((l, i) => (
          <li key={l.label} className={`tally__line${stage > i ? " is-in" : ""}`}>
            <span>{l.label}</span>
            {l.prefix === "×" ? (
              <strong>×{l.value}</strong>
            ) : (
              <TallyNumber value={l.value} prefix={l.prefix} running={stage > i} still={still} />
            )}
          </li>
        ))}
      </ul>
      <div className={`tally__total${totalShown ? " is-in" : ""}`}>
        <span>Points</span>
        <TallyNumber value={points.total} prefix="+" running={totalShown} still={still} big onDone={sound.coin} />
      </div>
    </div>
  );
}

function TallyNumber({
  value,
  prefix,
  running,
  still,
  big = false,
  onDone,
}: {
  value: number;
  prefix: string;
  running: boolean;
  still: boolean;
  big?: boolean;
  onDone?: () => void;
}) {
  const shown = useCountUp(running ? value : 0, { from: still ? value : 0, duration: big ? 900 : 600 });
  const done = running && shown === value;
  useEffect(() => {
    if (done && !still) onDone?.();
  }, [done, still, onDone]);
  return (
    <strong className={big && done && !still ? "tally__stamp" : undefined}>
      {prefix}
      {shown}
    </strong>
  );
}
