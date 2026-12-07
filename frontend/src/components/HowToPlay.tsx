import { Dialog } from "./Dialog";

const EXAMPLE = [
  { ch: "s", mark: "green", note: "S is in the word, in this spot." },
  { ch: "t", mark: "yellow", note: "T is in the word, somewhere else." },
  { ch: "a", mark: "miss", note: "A isn't in the word." },
] as const;

export function HowToPlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="How to play">
      <section>
        <p>Find the five-letter word in six guesses. After each guess the tiles change colour:</p>
        <ul className="legend">
          {EXAMPLE.map((e) => (
            <li key={e.ch}>
              <span className={`tile tile--${e.mark} legend__tile`}>{e.ch}</span>
              {e.note}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Two ways to play</h3>
        <p>
          <strong>Daily</strong> is one word for everyone, new each day. <strong>Classic</strong> is a run of levels,
          each with its own word. Finish a level to unlock the next one.
        </p>
      </section>
      <section>
        <h3>Points</h3>
        <p>
          Every guess scores: 2 points for each green and 1 for each yellow. Grey scores nothing. Solve the word and you
          also get a bonus of 10 × (7 − n) for n guesses, so 60 for one guess and 10 for six. Daily points count double.
        </p>
      </section>
      <section>
        <h3>Why nobody can peek</h3>
        <p className="muted">
          The contract picks every word with encrypted randomness and keeps it as ciphertext. Your guess is encrypted in
          this browser and compared with the sealed word under fully homomorphic encryption, and only you can decrypt
          your colours. Nobody, including the people who made this, can read the daily word before the day ends, or a
          classic word before you finish its level.
        </p>
      </section>
    </Dialog>
  );
}
