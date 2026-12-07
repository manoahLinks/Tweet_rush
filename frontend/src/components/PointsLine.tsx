import type { Points } from "../lib/game";

/** "+114 points" with how it adds up: colour points, solve bonus, daily double. */
export function PointsLine({ points }: { points: Points }) {
  const parts = [`${points.score} for greens and yellows`];
  if (points.bonus) parts.push(`${points.bonus} solve bonus`);
  return (
    <div className="score">
      <strong>+{points.total}</strong>
      <span>
        points
        <small>
          {parts.join(" + ")}
          {points.multiplier > 1 && `, doubled for daily`}
        </small>
      </span>
    </div>
  );
}
