import { useEffect, useRef } from "react";
import { reducedMotion } from "../lib/sound";

const COLORS = ["#2fa37a", "#f2b632", "#eef2f5", "#5fd3a8", "#ffd56b"];

/** One burst of tile-shaped confetti from the board, drawn on a canvas. Mount it again for another burst. */
export function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || reducedMotion()) return;
    const c = canvas.getContext("2d");
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    c.scale(dpr, dpr);

    const pieces = Array.from({ length: 140 }, (_, i) => {
      const side = i % 2 ? 1 : -1;
      return {
        x: w / 2 + side * (20 + Math.random() * 60),
        y: h * 0.42,
        vx: side * (2 + Math.random() * 7) + (Math.random() - 0.5) * 3,
        vy: -(7 + Math.random() * 9),
        size: 5 + Math.random() * 7,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.35,
        color: COLORS[i % COLORS.length],
      };
    });

    let raf = 0;
    const start = performance.now();
    const frame = (now: number) => {
      const t = now - start;
      c.clearRect(0, 0, w, h);
      for (const p of pieces) {
        p.vy += 0.32;
        p.vx *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.spin;
        c.save();
        c.globalAlpha = Math.max(0, 1 - t / 2600);
        c.translate(p.x, p.y);
        c.rotate(p.rot);
        c.fillStyle = p.color;
        // squash on one axis so the pieces look like they're tumbling
        c.fillRect(-p.size / 2, (-p.size / 2) * Math.abs(Math.cos(p.rot * 2)), p.size, p.size * Math.abs(Math.cos(p.rot * 2)));
        c.restore();
      }
      if (t < 2700) raf = requestAnimationFrame(frame);
      else c.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="confetti" aria-hidden="true" />;
}
