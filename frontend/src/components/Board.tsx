import { useEffect, useState } from "react";
import { MAX_GUESSES, WORD_LENGTH, type Mark } from "../lib/word";

export interface BoardRow {
  word: string;
  marks?: Mark[]; // set once the colours are decrypted
  pending?: boolean; // in flight: show the cipher scramble
  fresh?: boolean; // just revealed: play the flip
  invalid?: boolean; // shake
  label?: string; // overrides the pending row's screen-reader text
}

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&@";
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

function Row({ row, current }: { row?: BoardRow; current: boolean }) {
  const letters = (row?.word ?? "").padEnd(WORD_LENGTH).split("");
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
    <div className={`row${row?.invalid ? " row--shake" : ""}`} aria-label={label}>
      {letters.map((ch, i) => {
        const mark = row?.marks?.[i];
        const cls = [
          "tile",
          ch.trim() ? "tile--filled" : "",
          mark ? `tile--${mark}` : "",
          mark && row?.fresh ? "tile--flip" : "",
        ].join(" ");
        return (
          <div key={i} className={cls} style={{ animationDelay: `${i * 140}ms` }} aria-hidden="true">
            {ch.trim()}
          </div>
        );
      })}
    </div>
  );
}

export function Board({ rows, currentIndex }: { rows: BoardRow[]; currentIndex: number }) {
  return (
    <div className="board" role="grid" aria-label="Guesses">
      {Array.from({ length: MAX_GUESSES }, (_, i) => (
        <Row key={i} row={rows[i]} current={i === currentIndex} />
      ))}
    </div>
  );
}
