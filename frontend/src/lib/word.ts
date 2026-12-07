import dictionaryJson from "../generated/dictionary.json";

export const WORD_LENGTH = 5;
export const MAX_GUESSES = 6;

export type Mark = "green" | "yellow" | "miss";

const dictionary = new Set<string>(dictionaryJson as string[]);

export function isValidWord(word: string): boolean {
  return dictionary.has(word);
}

/** a=0..z=25, 5 bits per letter, letter i at bits [5i, 5i+4]. Must match TweetRush.sol. */
export function packWord(word: string): bigint {
  let packed = 0n;
  for (let i = 0; i < WORD_LENGTH; i++) packed += BigInt(word.charCodeAt(i) - 97) << BigInt(5 * i);
  return packed;
}

export function unpackWord(packed: bigint): string {
  let word = "";
  for (let i = 0; i < WORD_LENGTH; i++) word += String.fromCharCode(97 + Number((packed >> BigInt(5 * i)) & 31n));
  return word;
}

/** Feedback bit i = green at position i; bit 5+i = yellow at position i. */
export function decodeFeedback(fb: bigint): Mark[] {
  return Array.from({ length: WORD_LENGTH }, (_, p) =>
    (fb >> BigInt(p)) & 1n ? "green" : (fb >> BigInt(p + 5)) & 1n ? "yellow" : "miss",
  );
}

export const isWin = (marks: Mark[]) => marks.every((m) => m === "green");

const EMOJI: Record<Mark, string> = { green: "🟩", yellow: "🟨", miss: "⬛" };
export const marksToEmoji = (marks: Mark[]) => marks.map((m) => EMOJI[m]).join("");
