import { FhevmType } from "@fhevm/hardhat-plugin";
import { task } from "hardhat/config";
import type { HardhatRuntimeEnvironment, TaskArguments } from "hardhat/types";

/**
 * TweetRush CLI tasks
 *
 *   npx hardhat --network sepolia tweetrush:status
 *   npx hardhat --network sepolia tweetrush:start-day
 *   npx hardhat --network sepolia tweetrush:start-classic
 *   npx hardhat --network sepolia tweetrush:time-guess --word crane [--mode classic]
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

task("tweetrush:status", "Shows today's TweetRush day and the caller's games and points")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .setAction(async (args: TaskArguments, hre) => {
    const { address, contract } = await getContract(hre, args);
    const [signer] = await hre.ethers.getSigners();
    const day = await contract.currentDay();
    const [ready, revealed] = await contract.getDay(day);
    const [guessCount, finished, claimed, won] = await contract.getDailyGame(day, signer.address);
    const classicCount = await contract.classicCount(signer.address);
    const s = await contract.getStats(signer.address);
    console.log(`TweetRush ${address}  day ${day}  players ${await contract.playerCount()}`);
    console.log(`  day:     ready=${ready} revealed=${revealed}`);
    console.log(`  daily:   guesses=${guessCount} finished=${finished} claimed=${claimed} won=${won}`);
    if (classicCount > 0n) {
      const [cg, cf, cc, cw] = await contract.getClassicGame(signer.address, classicCount - 1n);
      console.log(`  classic: game #${classicCount} guesses=${cg} finished=${cf} claimed=${cc} won=${cw}`);
    } else console.log("  classic: no games yet");
    console.log(
      `  points:  daily=${s.dailyPoints} (${s.dailyWins}/${s.dailyPlayed} won)  classic=${s.classicPoints} (${s.classicWins}/${s.classicPlayed} won)`,
    );
  });

task("tweetrush:start-day", "Draws today's daily word (one transaction)")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .setAction(async (args: TaskArguments, hre) => {
    const { address, contract } = await getContract(hre, args);
    const day = await contract.currentDay();
    const [ready] = await contract.getDay(day);
    if (ready) return console.log(`TweetRush ${address}  day ${day} is already drawn`);
    const t = Date.now();
    const receipt = await (await contract.startDay({ gasLimit: 16_000_000 })).wait();
    console.log(`TweetRush ${address}  day ${day} drawn  gas=${receipt!.gasUsed}  ${secs(Date.now() - t)}`);
  });

task("tweetrush:start-classic", "Draws a new classic word for the caller (one transaction)")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .setAction(async (args: TaskArguments, hre) => {
    const { address, contract } = await getContract(hre, args);
    const t = Date.now();
    const receipt = await (await contract.startClassic({ gasLimit: 16_000_000 })).wait();
    const [signer] = await hre.ethers.getSigners();
    const n = await contract.classicCount(signer.address);
    console.log(`TweetRush ${address}  classic game #${n} drawn  gas=${receipt!.gasUsed}  ${secs(Date.now() - t)}`);
  });

task("tweetrush:time-guess", "Sends one encrypted guess and times every step until the colours are decrypted")
  .addOptionalParam("address", "TweetRush address (defaults to the deployment)")
  .addParam("word", "5-letter guess, lowercase")
  .addOptionalParam("mode", "daily or classic", "daily")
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

    const classic = args.mode === "classic";
    const tx = classic
      ? await contract.connect(signer).guessClassic(enc.handles[0], enc.inputProof)
      : await contract.connect(signer).guessDaily(enc.handles[0], enc.inputProof);
    mark("send transaction");

    const receipt = await tx.wait();
    mark("wait for block");

    let fbHandle: string;
    if (classic) {
      const id = (await contract.classicCount(signer.address)) - 1n;
      const [guessCount] = await contract.getClassicGame(signer.address, id);
      [, fbHandle] = await contract.getClassicGuess(signer.address, id, Number(guessCount) - 1);
    } else {
      const day = await contract.currentDay();
      const [guessCount] = await contract.getDailyGame(day, signer.address);
      [, fbHandle] = await contract.getDailyGuess(day, signer.address, Number(guessCount) - 1);
    }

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
