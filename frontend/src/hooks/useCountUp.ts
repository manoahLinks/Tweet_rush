import { useEffect, useRef, useState } from "react";
import { reducedMotion, sound } from "../lib/sound";

/**
 * Animates a number from where it is now to `target`: waits `delay` ms (e.g. for the tiles to flip),
 * then counts up with an ease-out, ticking once per point. Jumps straight there with reduced motion.
 */
export function useCountUp(
  target: number,
  { delay = 0, duration = 700, ticks = true, from }: { delay?: number; duration?: number; ticks?: boolean; from?: number } = {},
) {
  // `from` sets where the first count starts (e.g. 0 for a tally); otherwise the first value shows as is.
  const [value, setValue] = useState(from ?? target);
  const shown = useRef(from ?? target);

  useEffect(() => {
    const from = shown.current;
    if (from === target) return;
    if (reducedMotion() || target < from) {
      shown.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    let start = 0;
    const span = Math.min(duration, 120 + (target - from) * 45);
    const step = (now: number) => {
      if (!start) start = now;
      const t = Math.min(1, (now - start) / span);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(from + (target - from) * eased);
      if (next !== shown.current) {
        if (ticks) sound.tick(next - from);
        shown.current = next;
        setValue(next);
      }
      if (t < 1) raf = requestAnimationFrame(step);
    };
    const timer = setTimeout(() => (raf = requestAnimationFrame(step)), delay);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      // land on the target if interrupted, so the next run starts from the right place
      shown.current = target;
    };
  }, [target, delay, duration, ticks]);

  return value;
}
