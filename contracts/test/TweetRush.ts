import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import answers from "../data/answers.json";
import { TweetRush, TweetRushHarness } from "../types";

const DAY = 86_400;

function packWord(word: string): bigint {
  let packed = 0n;
  for (let i = 0; i < 5; i++) packed += BigInt(word.charCodeAt(i) - 97) << BigInt(5 * i);
  return packed;
}

function unpackWord(packed: bigint): string {
  let word = "";
  for (let i = 0; i < 5; i++) word += String.fromCharCode(97 + Number((packed >> BigInt(5 * i)) & 31n));
  return word;
}

/** MVP rules: green = right letter right spot; yellow = letter is elsewhere in the word (no counting). */
function expectedFeedback(guess: string, word: string): bigint {
  let fb = 0n;
  for (let p = 0; p < 5; p++) {
    const green = guess[p] === word[p];
    const yellow = !green && word.includes(guess[p]);
    if (green) fb |= 1n << BigInt(p);
    if (yellow) fb |= 1n << BigInt(p + 5);
  }
  return fb;
}

async function deploy(name: "TweetRush" | "TweetRushHarness") {
  // Start each test at the beginning of a fresh day so a day boundary never lands mid-test.
  const now = await time.latest();
  await time.increaseTo((Math.floor(now / DAY) + 1) * DAY + 10);
  const factory = await ethers.getContractFactory(name);
  const contract = await factory.deploy(DAY);
  return { contract, address: await contract.getAddress() };
}

async function buildDay(contract: TweetRush) {
  await (await contract.startDay()).wait();
  const chunkGas: bigint[] = [];
  for (let i = 0; i < 8; i++) {
    const receipt = await (await contract.buildChunk()).wait();
    chunkGas.push(receipt!.gasUsed);
  }
  return chunkGas;
}

describe("TweetRush", function () {
  let player: HardhatEthersSigner;
  let other: HardhatEthersSigner;

  before(async function () {
    [, player, other] = await ethers.getSigners();
  });

  beforeEach(function () {
    if (!fhevm.isMock) {
      console.warn("TweetRush tests only run on the local FHEVM mock");
      this.skip();
    }
  });

  async function sendGuess(contract: TweetRush, address: string, signer: HardhatEthersSigner, word: string) {
    const enc = await fhevm.createEncryptedInput(address, signer.address).add32(packWord(word)).encrypt();
    return (await contract.connect(signer).guess(enc.handles[0], enc.inputProof)).wait();
  }

  async function decryptFeedback(contract: TweetRush, address: string, signer: HardhatEthersSigner, i: number) {
    const day = await contract.currentDay();
    const [, fbHandle] = await contract.getGuess(day, signer.address, i);
    return fhevm.userDecryptEuint(FhevmType.euint16, fbHandle, address, signer);
  }

  /** Builds today's word and returns it (decrypted via the test-only harness). */
  async function setupHarness() {
    const { contract, address } = await deploy("TweetRushHarness");
    const chunkGas = await buildDay(contract);
    await (await (contract as TweetRushHarness).connect(player).debugAllowWord()).wait();
    const day = await contract.currentDay();
    const [, , , , wordHandle] = await contract.getDay(day);
    const word = unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, player));
    return { contract, address, word, chunkGas };
  }

  describe("daily word", function () {
    it("builds an encrypted word from the answer list in 8 chunks", async function () {
      const { contract, word, chunkGas } = await setupHarness();
      const [started, ready, revealed, chunksBuilt] = await contract.getDay(await contract.currentDay());
      expect([started, ready, revealed, chunksBuilt]).to.deep.equal([true, true, false, 8n]);
      expect(answers).to.include(word);
      console.log(`      word=${word}  buildChunk gas: ${chunkGas.map(String).join(", ")}`);
    });

    it("does not let anyone decrypt the word, including the deployer", async function () {
      const { contract, address } = await deploy("TweetRush");
      await buildDay(contract);
      const [deployer] = await ethers.getSigners();
      const [, , , , wordHandle] = await contract.getDay(await contract.currentDay());
      for (const signer of [deployer, player]) {
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, signer)).to.be.rejected;
      }
    });

    it("rejects a second startDay, early guesses and building after ready", async function () {
      const { contract, address } = await deploy("TweetRush");
      await expect(contract.buildChunk()).to.be.revertedWithCustomError(contract, "DayNotStarted");
      await (await contract.startDay()).wait();
      await expect(contract.startDay()).to.be.revertedWithCustomError(contract, "DayAlreadyStarted");
      const enc = await fhevm.createEncryptedInput(address, player.address).add32(packWord("crane")).encrypt();
      await expect(contract.connect(player).guess(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "DayNotReady",
      );
      for (let i = 0; i < 8; i++) await (await contract.buildChunk()).wait();
      await expect(contract.buildChunk()).to.be.revertedWithCustomError(contract, "DayAlreadyReady");
    });

    it("reveals the word publicly only after the day is over", async function () {
      const { contract, word } = await setupHarness();
      const day = await contract.currentDay();
      await expect(contract.revealWord(day)).to.be.revertedWithCustomError(contract, "DayNotOver");
      await time.increase(DAY);
      await (await contract.revealWord(day)).wait();
      const [, , revealed, , wordHandle] = await contract.getDay(day);
      expect(revealed).to.equal(true);
      expect(unpackWord(await fhevm.publicDecryptEuint(FhevmType.euint32, wordHandle))).to.equal(word);
    });
  });

  describe("guessing", function () {
    it("returns correct green/yellow feedback that only the player can decrypt", async function () {
      const { contract, address, word } = await setupHarness();
      // the word itself, the word reversed (lots of yellows/greens), and a word with no shared letters if any
      const reversed = word.split("").reverse().join("");
      const noOverlap = answers.find((w) => [...w].every((c) => !word.includes(c))) ?? "fuzzy";
      const guesses = [reversed, noOverlap, word];

      let gas = 0n;
      for (const g of guesses) gas = (await sendGuess(contract, address, player, g))!.gasUsed;
      for (let i = 0; i < guesses.length; i++) {
        expect(await decryptFeedback(contract, address, player, i)).to.equal(expectedFeedback(guesses[i], word));
      }
      expect(await decryptFeedback(contract, address, player, 2)).to.equal(0b11111n);
      console.log(`      word=${word} guesses=${guesses.join(",")}  guess gas: ${gas}`);

      // the player can also decrypt their own guess (for reloading the board)
      const [guessHandle, fbHandle] = await contract.getGuess(await contract.currentDay(), player.address, 0);
      expect(unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, guessHandle, address, player))).to.equal(
        reversed,
      );
      // someone else cannot
      await expect(fhevm.userDecryptEuint(FhevmType.euint16, fbHandle, address, other)).to.be.rejected;
    });

    it("checks feedback across several random answer words", async function () {
      const { contract, address, word } = await setupHarness();
      const picks = [0, 101, 257, 399, 511].map((i) => answers[i]).filter((w) => w !== word);
      for (const g of picks) await sendGuess(contract, address, player, g);
      for (let i = 0; i < picks.length; i++) {
        expect(await decryptFeedback(contract, address, player, i)).to.equal(expectedFeedback(picks[i], word));
      }
    });
  });

  describe("results and leaderboard", function () {
    async function claimFor(contract: TweetRush, signer: HardhatEthersSigner) {
      const day = await contract.currentDay();
      const [, , , , encWon] = await contract.getGame(day, signer.address);
      const res = await fhevm.publicDecrypt([encWon]);
      const won = res.clearValues[encWon] as boolean;
      await (await contract.claim(day, signer.address, won, res.decryptionProof)).wait();
      return { day, won };
    }

    it("records a win with its guess count", async function () {
      const { contract, address, word } = await setupHarness();
      const wrong = answers.find((w) => w !== word)!;
      await sendGuess(contract, address, player, wrong);
      await sendGuess(contract, address, player, word);
      await (await contract.connect(player).finish()).wait();

      const { day, won } = await claimFor(contract, player);
      expect(won).to.equal(true);
      const [players, counts] = await contract.getWinners(day);
      expect(players).to.deep.equal([player.address]);
      expect(counts).to.deep.equal([2n]);
      const [guessCount, finished, claimed, wonFlag] = await contract.getGame(day, player.address);
      expect([guessCount, finished, claimed, wonFlag]).to.deep.equal([2n, true, true, true]);
    });

    it("auto-finishes after 6 misses and records a loss", async function () {
      const { contract, address, word } = await setupHarness();
      const wrongs = answers.filter((w) => w !== word).slice(0, 6);
      for (const w of wrongs) await sendGuess(contract, address, player, w);

      const enc = await fhevm.createEncryptedInput(address, player.address).add32(packWord(word)).encrypt();
      await expect(contract.connect(player).guess(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "GameFinished",
      );

      const { day, won } = await claimFor(contract, player);
      expect(won).to.equal(false);
      const [players] = await contract.getWinners(day);
      expect(players).to.deep.equal([]);
    });

    it("rejects a forged result and double claims", async function () {
      const { contract, address, word } = await setupHarness();
      await sendGuess(contract, address, player, answers.find((w) => w !== word)!);
      const day = await contract.currentDay();
      await expect(contract.claim(day, player.address, true, "0x")).to.be.revertedWithCustomError(
        contract,
        "GameNotFinished",
      );
      await (await contract.connect(player).finish()).wait();

      const [, , , , encWon] = await contract.getGame(day, player.address);
      const res = await fhevm.publicDecrypt([encWon]);
      expect(res.clearValues[encWon]).to.equal(false);
      // claiming a win with the proof for a loss must fail
      await expect(contract.claim(day, player.address, true, res.decryptionProof)).to.be.reverted;

      await (await contract.claim(day, player.address, false, res.decryptionProof)).wait();
      await expect(contract.claim(day, player.address, false, res.decryptionProof)).to.be.revertedWithCustomError(
        contract,
        "AlreadyClaimed",
      );
    });

    it("rejects finish without guesses and guesses after finishing", async function () {
      const { contract, address, word } = await setupHarness();
      await expect(contract.connect(player).finish()).to.be.revertedWithCustomError(contract, "NoGuessesMade");
      await sendGuess(contract, address, player, word);
      await (await contract.connect(player).finish()).wait();
      const enc = await fhevm.createEncryptedInput(address, player.address).add32(packWord(word)).encrypt();
      await expect(contract.connect(player).guess(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "GameFinished",
      );
    });
  });
});
