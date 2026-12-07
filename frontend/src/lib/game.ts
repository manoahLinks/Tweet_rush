import type { Hex } from "viem";
import { TWEET_RUSH_ABI, TWEET_RUSH_ADDRESS } from "../generated/tweetRush";
import { publicClient } from "./chain";
import { wallet } from "./wallet";
import { MAX_GUESSES, decodeFeedback, packWord, unpackWord, type Mark } from "./word";

const address = TWEET_RUSH_ADDRESS;
const abi = TWEET_RUSH_ABI;
/** The active player: the game wallet or the connected MetaMask account. */
const player = () => wallet().address;
const sdk = () => wallet().sdk;

export type GameMode = "daily" | "classic";

/** One game: today's daily puzzle, or one of the player's classic puzzles (ids 0, 1, 2, ...). */
export type GameRef = { mode: "daily"; day: bigint } | { mode: "classic"; id: bigint };

// Fixed gas limits skip gas estimation (faster), and the draws can't be estimated at all because
// FHE randomness doesn't work in eth_call. Measured on Sepolia: draw ~10M, guess ~3.4M (with scoring).
const GAS = {
  draw: 14_000_000n,
  guess: 5_000_000n,
  finish: 500_000n,
  // claim is estimated: verifying the KMS proof plus the leaderboard update costs ~0.7M+ and varies.
  claimFloor: 1_000_000n,
  revealWord: 500_000n,
};

// Scoring, mirroring TweetRush: every guess earns 2 per green and 1 per yellow; solving adds
// 10 x (7 - guesses); daily games count double.
export const GREEN_POINTS = 2;
export const YELLOW_POINTS = 1;
export const DAILY_MULTIPLIER = 2;

/** Colour points for one guess. */
export const guessPoints = (marks: Mark[]) =>
  marks.reduce((sum, m) => sum + (m === "green" ? GREEN_POINTS : m === "yellow" ? YELLOW_POINTS : 0), 0);

export function solveBonus(guesses: number): number {
  return guesses < 1 || guesses > MAX_GUESSES ? 0 : (MAX_GUESSES + 1 - guesses) * 10;
}

export interface Points {
  score: number; // colour points over all guesses
  bonus: number; // solve bonus (0 if not solved)
  multiplier: number;
  total: number;
}

/** Mirrors TweetRush.pointsFor. */
export function pointsFor(mode: GameMode, guesses: number, won: boolean, score: number): Points {
  const bonus = won ? solveBonus(guesses) : 0;
  const multiplier = mode === "daily" ? DAILY_MULTIPLIER : 1;
  return { score, bonus, multiplier, total: (score + bonus) * multiplier };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The coprocessor finishes FHE work a few seconds after the block, so decryption is retried until ready. */
async function retry<T>(fn: () => Promise<T>, timeoutMs = 180_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (Date.now() - start > timeoutMs) throw e;
      await sleep(2500);
    }
  }
}

const ZERO_HANDLE = `0x${"0".repeat(64)}`;
const isNonceError = (e: unknown) => /nonce/i.test(e instanceof Error ? e.message : String(e));

/** writeContract with a retry for "nonce too low", which a lagging load-balanced RPC node can cause. */
async function write(functionName: string, args: readonly unknown[], gas: bigint): Promise<Hex> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await wallet().client.writeContract({
        account: wallet().client.account!,
        chain: wallet().client.chain,
        address,
        abi,
        functionName: functionName as never,
        args: args as never,
        gas,
      });
    } catch (e) {
      if (attempt >= 3 || !isNonceError(e)) throw e;
      await sleep(3000);
    }
  }
}

/** Gas estimate with 30% headroom, retried while a lagging node hasn't seen the previous transaction. */
async function estimate(functionName: string, args: readonly unknown[], floor: bigint): Promise<bigint> {
  const gas = await retry(
    () =>
      publicClient.estimateContractGas({
        account: wallet().client.account!,
        address,
        abi,
        functionName: functionName as never,
        args: args as never,
      }),
    30_000,
  );
  const padded = (gas * 13n) / 10n;
  return padded > floor ? padded : floor;
}

async function send(functionName: string, args: readonly unknown[], gas: bigint) {
  const hash = await write(functionName, args, gas);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} transaction reverted (${hash})`);
  return hash;
}

const read = <T>(functionName: string, args: readonly unknown[] = []) =>
  publicClient.readContract({ address, abi, functionName: functionName as never, args: args as never }) as Promise<T>;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export const readCurrentDay = () => read<bigint>("currentDay");
export const readDayLength = () => read<bigint>("dayLength");
export const readClassicCount = () => read<bigint>("classicCount", [player()]);
export const readBalance = () => publicClient.getBalance({ address: player() });

export interface DayState {
  ready: boolean;
  revealed: boolean;
  wordHandle: Hex;
}

export async function readDay(day: bigint): Promise<DayState> {
  const [ready, revealed, wordHandle] = await read<[boolean, boolean, Hex]>("getDay", [day]);
  return { ready, revealed, wordHandle };
}

export interface GameState {
  guessCount: number;
  finished: boolean;
  claimed: boolean;
  won: boolean;
  wonHandle: Hex;
  /** Encrypted running colour points; public once the game is finished. */
  scoreHandle: Hex;
  /** Plaintext colour points, set once the result is claimed. */
  score: number;
  /** Classic only: the answer, which the player can decrypt once the game is finished. */
  wordHandle?: Hex;
}

export async function readGame(ref: GameRef): Promise<GameState> {
  if (ref.mode === "daily") {
    const [guessCount, finished, claimed, won, wonHandle, scoreHandle, score] = await read<
      [number, boolean, boolean, boolean, Hex, Hex, number]
    >("getDailyGame", [ref.day, player()]);
    return { guessCount: Number(guessCount), finished, claimed, won, wonHandle, scoreHandle, score: Number(score) };
  }
  const [guessCount, finished, claimed, won, wonHandle, wordHandle, scoreHandle, score] = await read<
    [number, boolean, boolean, boolean, Hex, Hex, Hex, number]
  >("getClassicGame", [player(), ref.id]);
  return {
    guessCount: Number(guessCount),
    finished,
    claimed,
    won,
    wonHandle,
    wordHandle,
    scoreHandle,
    score: Number(score),
  };
}

const readGuess = (ref: GameRef, i: number) =>
  ref.mode === "daily"
    ? read<[Hex, Hex]>("getDailyGuess", [ref.day, player(), i])
    : read<[Hex, Hex]>("getClassicGuess", [player(), ref.id, i]);

export interface PlayedRow {
  word: string;
  marks: Mark[];
}

/** Decrypts this player's earlier guesses and colours, so a reload restores the board. */
export async function readBoard(ref: GameRef, guessCount: number): Promise<PlayedRow[]> {
  if (guessCount === 0) return [];
  const handles = await Promise.all(Array.from({ length: guessCount }, (_, i) => readGuess(ref, i)));
  // 6 x (32 + 16) bits = 288 bits, well under the 2048-bit per-request limit.
  const inputs = handles.flatMap(([g, fb]) => [
    { encryptedValue: g, contractAddress: address },
    { encryptedValue: fb, contractAddress: address },
  ]);
  const clear = await retry(() => sdk().decryption.decryptValues(inputs));
  return handles.map(([g, fb]) => ({
    word: unpackWord(BigInt(clear[g] as bigint)),
    marks: decodeFeedback(BigInt(clear[fb] as bigint)),
  }));
}

/** A finished classic game's answer: only this player can decrypt it. */
export async function readClassicAnswer(wordHandle: Hex): Promise<string> {
  const clear = await retry(() => sdk().decryption.decryptValues([{ encryptedValue: wordHandle, contractAddress: address }]), 60_000);
  return unpackWord(BigInt(clear[wordHandle] as bigint));
}

export interface Winner {
  player: string;
  guesses: number;
}

export async function readWinners(day: bigint): Promise<Winner[]> {
  const [players, counts] = await read<[string[], number[]]>("getWinners", [day]);
  return players
    .map((p, i) => ({ player: p, guesses: Number(counts[i]) }))
    .sort((a, b) => a.guesses - b.guesses);
}

export interface Stats {
  dailyPoints: number;
  classicPoints: number;
  dailyPlayed: number;
  dailyWins: number;
  classicPlayed: number;
  classicWins: number;
}

export interface Standing extends Stats {
  player: string;
  total: number;
}

type RawStats = Record<keyof Stats, number | bigint>;
const toStats = (s: RawStats): Stats => ({
  dailyPoints: Number(s.dailyPoints),
  classicPoints: Number(s.classicPoints),
  dailyPlayed: Number(s.dailyPlayed),
  dailyWins: Number(s.dailyWins),
  classicPlayed: Number(s.classicPlayed),
  classicWins: Number(s.classicWins),
});

export async function readStats(): Promise<Stats> {
  return toStats(await read<RawStats>("getStats", [player()]));
}

/** Everyone with a recorded result. Fine for an MVP; page through getLeaderboard if it grows large. */
export async function readStandings(): Promise<Standing[]> {
  const [players, stats] = await read<[string[], RawStats[]]>("getLeaderboard", [0n, 1000n]);
  return players.map((p, i) => {
    const s = toStats(stats[i]);
    return { player: p, ...s, total: s.dailyPoints + s.classicPoints };
  });
}

// ---------------------------------------------------------------------------
// Drawing a secret word (one transaction each)
// ---------------------------------------------------------------------------

/** Draws today's shared word. Safe if someone else draws it at the same time. */
export async function drawDaily(day: bigint) {
  if ((await readDay(day)).ready) return;
  try {
    await send("startDay", [], GAS.draw);
  } catch (e) {
    if (!(await readDay(day)).ready) throw e; // someone else got there first: fine
  }
}

/** Draws the player's next classic word and returns its game id. */
export async function drawClassic(): Promise<bigint> {
  // The new game's id is the count before the draw (reading it after could hit a node that's a block behind).
  const id = await readClassicCount();
  await send("startClassic", [], GAS.draw);
  return id;
}

// ---------------------------------------------------------------------------
// Guessing
// ---------------------------------------------------------------------------

export type GuessStep = "encrypting" | "sending" | "mining" | "decrypting";

export interface Encrypted {
  handle: Hex;
  inputProof: Hex;
}

/** Encrypts a guess. Called as soon as 5 letters are typed, so it's usually done before Enter. */
export async function encryptGuess(word: string): Promise<Encrypted> {
  const { encryptedValues, inputProof } = await sdk().encrypt({
    values: [{ value: packWord(word), type: "euint32" }],
    contractAddress: address,
    userAddress: player(),
  });
  return { handle: encryptedValues[0] as Hex, inputProof };
}

export async function submitGuess(
  ref: GameRef,
  guessIndex: number,
  encrypted: Promise<Encrypted>,
  onStep: (step: GuessStep) => void,
): Promise<{ marks: Mark[]; txHash: Hex }> {
  onStep("encrypting");
  const { handle, inputProof } = await encrypted;

  onStep("sending");
  const txHash = await write(ref.mode === "daily" ? "guessDaily" : "guessClassic", [handle, inputProof], GAS.guess);

  onStep("mining");
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== "success") throw new Error(`Guess transaction reverted (${txHash})`);

  onStep("decrypting");
  const fb = await retry(async () => {
    // Read inside the retry: a node a block behind returns an empty handle for the new guess.
    const [, fbHandle] = await readGuess(ref, guessIndex);
    if (fbHandle === ZERO_HANDLE) throw new Error("feedback not on this node yet");
    const clear = await sdk().decryption.decryptValues([{ encryptedValue: fbHandle, contractAddress: address }]);
    return BigInt(clear[fbHandle] as bigint);
  });
  return { marks: decodeFeedback(fb), txHash };
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

/**
 * finish() if needed, then publicly decrypt the won flag and the colour score, and record both on-chain with the
 * KMS proof. The handles go in the order the contract checks them: [won, score].
 */
export async function settle(ref: GameRef): Promise<{ won: boolean; points: Points }> {
  let game = await readGame(ref);
  if (!game.claimed) {
    if (!game.finished) {
      await send(ref.mode === "daily" ? "finishDaily" : "finishClassic", [], GAS.finish);
      game = { ...game, finished: true };
    }
    const result = await retry(async () => {
      if (!game.finished || game.wonHandle === ZERO_HANDLE) game = await readGame(ref); // lagging node
      if (!game.finished) throw new Error("finish not on this node yet");
      return sdk().decryption.decryptPublicValues([game.wonHandle, game.scoreHandle]);
    });
    const won = Boolean(result.clearValues[game.wonHandle]);
    const score = Number(result.clearValues[game.scoreHandle]);
    const [fn, args] =
      ref.mode === "daily"
        ? (["claimDaily", [ref.day, player(), won, score, result.decryptionProof]] as const)
        : (["claimClassic", [player(), ref.id, won, score, result.decryptionProof]] as const);
    await send(fn, args, await estimate(fn, args, GAS.claimFloor));
    game = { ...game, claimed: true, won, score };
  }
  return { won: game.won, points: pointsFor(ref.mode, game.guessCount, game.won, game.score) };
}

/** Yesterday's answer: reveal it if nobody has yet, then publicly decrypt it. */
export async function revealWord(day: bigint, alreadyRevealed: boolean): Promise<string> {
  if (!alreadyRevealed) await send("revealWord", [day], GAS.revealWord);
  const { wordHandle } = await readDay(day);
  const result = await retry(() => sdk().decryption.decryptPublicValues([wordHandle]));
  return unpackWord(BigInt(result.clearValues[wordHandle] as bigint));
}

export async function readRevealedWord(day: bigint): Promise<string> {
  const { wordHandle } = await readDay(day);
  const result = await retry(() => sdk().decryption.decryptPublicValues([wordHandle]), 30_000);
  return unpackWord(BigInt(result.clearValues[wordHandle] as bigint));
}

export { player, address as contractAddress };

export interface LevelSummary {
  id: bigint;
  guessCount: number;
  finished: boolean;
  claimed: boolean;
  won: boolean;
}

/** Every classic game this player has started, for the level map. */
export async function readClassicLevels(): Promise<LevelSummary[]> {
  const count = await readClassicCount();
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
  const games = await Promise.all(ids.map((id) => readGame({ mode: "classic", id })));
  return games.map((g, i) => ({ id: ids[i], guessCount: g.guessCount, finished: g.finished, claimed: g.claimed, won: g.won }));
}
