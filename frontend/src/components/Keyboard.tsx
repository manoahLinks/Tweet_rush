import type { Mark } from "../lib/word";

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

export function Keyboard({
  letterMarks,
  onKey,
  disabled,
}: {
  letterMarks: Record<string, Mark>;
  onKey: (key: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="keyboard" aria-label="Keyboard">
      {ROWS.map((row, r) => (
        <div className="keyboard__row" key={row}>
          {r === 2 && (
            <button className="key key--wide" onClick={() => onKey("Enter")} disabled={disabled}>
              Enter
            </button>
          )}
          {row.split("").map((ch) => (
            <button
              key={ch}
              className={`key${letterMarks[ch] ? ` key--${letterMarks[ch]}` : ""}`}
              onClick={() => onKey(ch)}
              disabled={disabled}
            >
              {ch}
            </button>
          ))}
          {r === 2 && (
            <button className="key key--wide" onClick={() => onKey("Backspace")} disabled={disabled} aria-label="Delete letter">
              ⌫
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
