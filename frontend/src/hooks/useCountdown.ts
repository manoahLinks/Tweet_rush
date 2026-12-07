import { useEffect, useState } from "react";

/** Time left until the next game day starts, e.g. "14h 3m". */
export function useCountdown(day: bigint | null, dayLength: bigint) {
  const [left, setLeft] = useState("");
  useEffect(() => {
    if (day === null) return;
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
