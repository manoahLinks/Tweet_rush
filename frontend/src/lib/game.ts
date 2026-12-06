import type { Hex } from "viem";
import { TWEET_RUSH_ABI, TWEET_RUSH_ADDRESS } from "../generated/tweetRush";
import { publicClient } from "./chain";
import { wallet } from "./wallet";
import { decodeFeedback, packWord, unpackWord, type Mark } from "./word";

const address = TWEET_RUSH_ADDRESS;
const abi = TWEET_RUSH_ABI;
/** The active player: the game wallet or the connected MetaMask account. */
const player = () => wallet().address;
const sdk = () => wallet().sdk;

export const CHUNK_COUNT = 8;

// Fixed gas limits skip gas estimation (faster), and startDay can't be estimated reliably
// because FHE randomness doesn't work in eth_call. Measured on Sepolia: guess ~2.6M,
// buildChunk ~3.1M (last ~4.9M), startDay ~0.66M.
const GAS = {
  startDay: 1_500_000n,
  buildChunk: 4_500_000n,
  buildLastChunk: 7_000_000n,
  guess: 4_000_000n,
  finish: 500_000n,
  claim: 700_000n,
  revealWord: 500_000n,
};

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

async function send(functionName: string, args: readonly unknown[], gas: bigint) {
  const hash = await wallet().client.writeContract({
    account: wallet().client.account!,
    chain: wallet().client.chain,
    address,
    abi,
    functionName: functionName as never,
    args: args as never,
    gas,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} transaction reverted (${hash})`);
  return hash;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function readCurrentDay(): Promise<bigint> {
  return publicClient.readContract({ address, abi, functionName: "currentDay" });
}

export async function readDayLength(): Promise<bigint> {
  return publicClient.readContract({ address, abi, functionName: "dayLength" });
}

export interface DayState {
  started: boolean;
  ready: boolean;
  revealed: boolean;
  chunksBuilt: number;
  wordHandle: Hex;
}

export async function readDay(day: bigint): Promise<DayState> {
  const [started, ready, revealed, chunksBuilt, wordHandle] = await publicClient.readContract({
    address,
    abi,
    functionName: "getDay",
    args: [day],
  });
  return { started, ready, revealed, chunksBuilt: Number(chunksBuilt), wordHandle };
}

export interface GameState {
  guessCount: number;
  finished: boolean;
  claimed: boolean;
  won: boolean;
  wonHandle: Hex;
}

export async function readGame(day: bigint): Promise<GameState> {
  const [guessCount, finished, claimed, won, wonHandle] = await publicClient.readContract({
    address,
    abi,
    functionName: "getGame",
    args: [day, player()],
  });
  return { guessCount: Number(guessCount), finished, claimed, won, wonHandle };
}

export interface PlayedRow {
  word: string;
  marks: Mark[];
}

/** Decrypts this player's earlier guesses and colours, so a reload restores the board. */
export async function readBoard(day: bigint, guessCount: number): Promise<PlayedRow[]> {
  if (guessCount === 0) return [];
  const handles = await Promise.all(
    Array.from({ length: guessCount }, (_, i) =>
      publicClient.readContract({ address, abi, functionName: "getGuess", args: [day, player(), i] }),
    ),
  );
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

export interface Winner {
  player: string;
  guesses: number;
}

export async function readWinners(day: bigint): Promise<Winner[]> {
  const [players, counts] = await publicClient.readContract({ address, abi, functionName: "getWinners", args: [day] });
  return players
    .map((p, i) => ({ player: p, guesses: Number(counts[i]) }))
    .sort((a, b) => a.guesses - b.guesses);
}

export async function readBalance(): Promise<bigint> {
  return publicClient.getBalance({ address: player() });
}

// ---------------------------------------------------------------------------
// Sealing today's word
// ---------------------------------------------------------------------------

/** Runs startDay + the remaining buildChunk calls. Safe if someone else is sealing at the same time. */
export async function sealDay(day: bigint, onProgress: (done: number, total: number) => void) {
  const total = CHUNK_COUNT + 1;
  for (;;) {
    const state = await readDay(day);
    const done = (state.started ? 1 : 0) + state.chunksBuilt;
    onProgress(done, total);
    if (state.ready) return;
    try {
      if (!state.started) await send("startDay", [], GAS.startDay);
      else {
        const last = state.chunksBuilt === CHUNK_COUNT - 1;
        await send("buildChunk", [], last ? GAS.buildLastChunk : GAS.buildChunk);
      }
    } catch (e) {
      // Another player may have taken this step first; re-read and carry on.
      const after = await readDay(day);
      if ((after.started ? 1 : 0) + after.chunksBuilt === done) throw e;
    }
  }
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
  day: bigint,
  guessIndex: number,
  encrypted: Promise<Encrypted>,
  onStep: (step: GuessStep) => void,
): Promise<{ marks: Mark[]; txHash: Hex }> {
  onStep("encrypting");
  const { handle, inputProof } = await encrypted;

  onStep("sending");
  const txHash = await wallet().client.writeContract({
    account: wallet().client.account!,
    chain: wallet().client.chain,
    address,
    abi,
    functionName: "guess",
    args: [handle, inputProof],
    gas: GAS.guess,
  });

  onStep("mining");
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== "success") throw new Error(`Guess transaction reverted (${txHash})`);

  onStep("decrypting");
  const [, fbHandle] = await publicClient.readContract({
    address,
    abi,
    functionName: "getGuess",
    args: [day, player(), guessIndex],
  });
  const clear = await retry(() => sdk().decryption.decryptValues([{ encryptedValue: fbHandle, contractAddress: address }]));
  return { marks: decodeFeedback(BigInt(clear[fbHandle] as bigint)), txHash };
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

/** finish() if needed, then publicly decrypt the won flag and record it on-chain with the KMS proof. */
export async function settle(day: bigint): Promise<boolean> {
  let game = await readGame(day);
  if (game.claimed) return game.won;
  if (!game.finished) {
    await send("finish", [], GAS.finish);
    game = await readGame(day);
  }
  const result = await retry(() => sdk().decryption.decryptPublicValues([game.wonHandle]));
  const won = Boolean(result.clearValues[game.wonHandle]);
  await send("claim", [day, player(), won, result.decryptionProof], GAS.claim);
  return won;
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
