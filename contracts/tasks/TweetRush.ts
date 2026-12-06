import { FhevmType } from "@fhevm/hardhat-plugin";
import { task } from "hardhat/config";
import type { HardhatRuntimeEnvironment, TaskArguments } from "hardhat/types";

/**
 * TweetRush CLI tasks
 *
 *   npx hardhat --network sepolia tweetrush:status
 *   npx hardhat --network sepolia tweetrush:build-day
 *   npx hardhat --network sepolia tweetrush:time-guess --word crane
 *
 * All accept --address to target a specific deployment.
 */

function packWord(word: string): bigint {
  if (!/^[a-z]{5}$/.test(word)) throw new Error(`"${word}" is not a 5-letter lowercase word`);
  let packed = 0n;
  for (let i = 0; i < 5; i++) packed += BigInt(word.charCodeAt(i) - 97) << BigInt(5 * i);
  return packed;
}

function renderFeedback(word: string, fb: bigint): string {
  let out = "";
  for (let p = 0; p < 5; p++) {
    const green = (fb >> BigInt(p)) & 1n;
    const yellow = (fb >> BigInt(p + 5)) & 1n;
    out += green ? "🟩" : yellow ? "🟨" : "⬛";
  }
  return `${word.toUpperCase()}  ${out}`;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getContract(hre: HardhatRuntimeEnvironment, args: TaskArguments) {
  const address: string = args.address ?? (await hre.deployments.get("TweetRush")).address;
  const contract = await hre.ethers.getContractAt("TweetRush", address);
  return { address, contract };
}

task("tweetrush:status", "Shows today's TweetRush day and the caller's game")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .setAction(async (args: TaskArguments, hre) => {
    const { address, contract } = await getContract(hre, args);
    const [signer] = await hre.ethers.getSigners();
    const day = await contract.currentDay();
    const [started, ready, revealed, chunksBuilt] = await contract.getDay(day);
    const [guessCount, finished, claimed, won] = await contract.getGame(day, signer.address);
    console.log(`TweetRush ${address}  day ${day}`);
    console.log(`  day:  started=${started} ready=${ready} revealed=${revealed} chunks=${chunksBuilt}/8`);
    console.log(`  game: guesses=${guessCount} finished=${finished} claimed=${claimed} won=${won}`);
  });

task("tweetrush:build-day", "Starts today's word and builds all chunks")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .setAction(async (args: TaskArguments, hre) => {
    const { address, contract } = await getContract(hre, args);
    const day = await contract.currentDay();
    console.log(`TweetRush ${address}  day ${day}`);

    let [started, ready, , chunksBuilt] = await contract.getDay(day);
    const t0 = Date.now();
    if (!started) {
      const t = Date.now();
      const receipt = await (await contract.startDay()).wait();
      console.log(`  startDay      gas=${receipt!.gasUsed}  ${secs(Date.now() - t)}`);
    }
    while (!ready) {
      const t = Date.now();
      const receipt = await (await contract.buildChunk()).wait();
      console.log(`  buildChunk ${chunksBuilt}  gas=${receipt!.gasUsed}  ${secs(Date.now() - t)}`);
      [, ready, , chunksBuilt] = await contract.getDay(day);
    }
    console.log(`  day ready in ${secs(Date.now() - t0)}`);
  });

task("tweetrush:time-guess", "Sends one encrypted guess and times every step until the colours are decrypted")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .addParam("word", "5-letter guess, lowercase")
  .setAction(async (args: TaskArguments, hre) => {
    const { ethers, fhevm } = hre;
    await fhevm.initializeCLIApi();
    const { address, contract } = await getContract(hre, args);
    const [signer] = await ethers.getSigners();
    const word: string = args.word;
    const timings: [string, number][] = [];
    const t0 = Date.now();
    let t = t0;
    const mark = (step: string) => {
      const now = Date.now();
      timings.push([step, now - t]);
      t = now;
    };

    const enc = await fhevm.createEncryptedInput(address, signer.address).add32(packWord(word)).encrypt();
    mark("encrypt + input proof");

    const tx = await contract.connect(signer).guess(enc.handles[0], enc.inputProof);
    mark("send transaction");

    const receipt = await tx.wait();
    mark("wait for block");

    const day = await contract.currentDay();
    const [guessCount] = await contract.getGame(day, signer.address);
    const [, fbHandle] = await contract.getGuess(day, signer.address, Number(guessCount) - 1);

    // The coprocessor computes asynchronously after the block; retry until the result can be decrypted.
    let fb: bigint | undefined;
    let attempts = 0;
    while (fb === undefined) {
      attempts++;
      try {
        fb = await fhevm.userDecryptEuint(FhevmType.euint16, fbHandle, address, signer);
      } catch (e) {
        if (Date.now() - t > 180_000) throw e;
        await sleep(2000);
      }
    }
    mark(`compute + decrypt (${attempts} attempt${attempts > 1 ? "s" : ""})`);

    console.log(`tx ${receipt!.hash}  gas=${receipt!.gasUsed}`);
    console.log(renderFeedback(word, fb));
    for (const [step, ms] of timings) console.log(`  ${step.padEnd(32)} ${secs(ms)}`);
    console.log(`  ${"TOTAL".padEnd(32)} ${secs(Date.now() - t0)}`);
  });
