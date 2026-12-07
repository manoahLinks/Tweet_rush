import { useEffect, useState } from "react";
import { GREEN_POINTS, YELLOW_POINTS } from "../lib/game";
import { reducedMotion, sound } from "../lib/sound";
import { MAX_GUESSES, WORD_LENGTH, type Mark } from "../lib/word";

/** Reveal timing: each tile starts its flip FLIP_STAGGER ms after the previous one and takes FLIP_MS. */
export const FLIP_STAGGER = 140;
export const FLIP_MS = 520;
/** When the last tile of a fresh row has finished turning over. */
export const REVEAL_MS = FLIP_STAGGER * (WORD_LENGTH - 1) + FLIP_MS;

const GAIN: Partial<Record<Mark, number>> = { green: GREEN_POINTS, yellow: YELLOW_POINTS };

export interface BoardRow {
  word: string;
  marks?: Mark[]; // set once the colours are decrypted
  pending?: boolean; // in flight: show the cipher scramble
  fresh?: boolean; // just revealed: play the flip
  invalid?: boolean; // shake
  label?: string; // overrides the pending row's screen-reader text
}

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&@";

/** A tile cycling through random glyphs: the guess is ciphertext until the colours come back. */
function CipherTile({ index }: { index: number }) {
  const [glyph, setGlyph] = useState("#");
  useEffect(() => {
    if (reducedMotion()) return;
    const id = setInterval(
      () => setGlyph(GLYPHS[Math.floor(Math.random() * GLYPHS.length)]),
      70 + index * 17,
    );
    return () => clearInterval(id);
  }, [index]);
  return (
    <div className="tile tile--cipher" aria-hidden="true">
      {glyph}
    </div>
  );
}

function Row({ row, current, loading }: { row?: BoardRow; current: boolean; loading: boolean }) {
  const letters = (row?.word ?? "").padEnd(WORD_LENGTH).split("");
  const fresh = !!(row?.fresh && row.marks);
  const marks = row?.marks;
  const won = fresh && marks!.every((m) => m === "green");

  // One note per tile as it turns over.
  useEffect(() => {
    if (!fresh || !marks) return;
    const timers = marks.map((m, i) => setTimeout(() => sound.tile(m, i), i * FLIP_STAGGER + FLIP_MS / 2));
    return () => timers.forEach(clearTimeout);
  }, [fresh, marks]);

  if (row?.pending) {
    return (
      <div className="row" aria-label={row.label ?? `${row.word}, encrypted, waiting for colours`}>
        {letters.map((_, i) => (
          <CipherTile key={i} index={i} />
        ))}
      </div>
    );
  }
  const label = row?.marks
    ? `${row.word}: ${row.marks.map((m, i) => `${row.word[i]} ${m === "miss" ? "not in word" : m}`).join(", ")}`
    : current
      ? `current guess ${row?.word ?? ""}`
      : "empty row";
  return (
    <div className={`row${row?.invalid ? " row--shake" : ""}${won ? " row--win" : ""}`} aria-label={label}>
      {letters.map((ch, i) => {
        const mark = marks?.[i];
        const cls = [
          "tile",
          ch.trim() ? "tile--filled" : "",
          mark ? `tile--${mark}` : "",
          mark && fresh ? "tile--flip" : "",
          loading ? "tile--loading" : "",
        ].join(" ");
        const flipAt = i * FLIP_STAGGER;
        const gain = fresh && mark ? GAIN[mark] : undefined;
        return (
          <div
            key={i}
            className={cls}
            style={{
              animationDelay: won ? `${flipAt}ms, ${REVEAL_MS + i * 90}ms` : loading ? `${i * 80}ms` : `${flipAt}ms`,
            }}
            aria-hidden="true"
          >
            {ch.trim()}
            {gain && (
              <span className="tile__gain" style={{ animationDelay: `${flipAt + FLIP_MS - 60}ms` }}>
                +{gain}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Board({
  rows,
  currentIndex,
  loading = false,
}: {
  rows: BoardRow[];
  currentIndex: number;
  /** Shimmer the empty tiles while the board is read and decrypted. */
  loading?: boolean;
}) {
  return (
    <div className="board" role="grid" aria-label="Guesses" aria-busy={loading}>
      {Array.from({ length: MAX_GUESSES }, (_, i) => (
        <Row key={i} row={rows[i]} current={i === currentIndex} loading={loading && !rows[i]} />
      ))}
    </div>
  );
}
