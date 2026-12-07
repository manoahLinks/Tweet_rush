import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import classicWords from "../data/answers-classic.json";
import dailyWords from "../data/answers-daily.json";
import { TweetRush, TweetRushHarness } from "../types";

const DAY = 86_400;
const DAILY = 0;
const CLASSIC = 1;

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

/** Points a guess earns: 2 per green, 1 per yellow. */
function guessPoints(guess: string, word: string): number {
  const fb = expectedFeedback(guess, word);
  let pts = 0;
  for (let p = 0; p < 5; p++) pts += (fb >> BigInt(p)) & 1n ? 2 : (fb >> BigInt(p + 5)) & 1n ? 1 : 0;
  return pts;
}

/** Points for a finished game: green/yellow points + solve bonus 10 x (7 - n), doubled for daily. */
function gamePoints(guesses: string[], word: string, daily: boolean): bigint {
  const won = guesses.includes(word);
  const score = guesses.reduce((sum, g) => sum + guessPoints(g, word), 0);
  const total = score + (won ? 10 * (7 - guesses.length) : 0);
  return BigInt(daily ? total * 2 : total);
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

async function deploy<T extends "TweetRush" | "TweetRushHarness">(name: T) {
  // Start each test at the beginning of a fresh day so a day boundary never lands mid-test.
  const now = await time.latest();
  await time.increaseTo((Math.floor(now / DAY) + 1) * DAY + 10);
  const factory = await ethers.getContractFactory(name);
  const contract = (await factory.deploy(DAY)) as unknown as T extends "TweetRushHarness" ? TweetRushHarness : TweetRush;
  return { contract, address: await contract.getAddress() };
}

describe("TweetRush", function () {
  let deployer: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let other: HardhatEthersSigner;

  before(async function () {
    [deployer, player, other] = await ethers.getSigners();
  });

  beforeEach(function () {
    if (!fhevm.isMock) {
      console.warn("TweetRush tests only run on the local FHEVM mock");
      this.skip();
    }
  });

  const encrypt = (address: string, signer: HardhatEthersSigner, word: string) =>
    fhevm.createEncryptedInput(address, signer.address).add32(packWord(word)).encrypt();

  async function guessDaily(contract: TweetRush, address: string, signer: HardhatEthersSigner, word: string) {
    const enc = await encrypt(address, signer, word);
    return (await contract.connect(signer).guessDaily(enc.handles[0], enc.inputProof)).wait();
  }

  async function guessClassic(contract: TweetRush, address: string, signer: HardhatEthersSigner, word: string) {
    const enc = await encrypt(address, signer, word);
    return (await contract.connect(signer).guessClassic(enc.handles[0], enc.inputProof)).wait();
  }

  /** Draws today's word and returns it (decrypted via the test-only harness). */
  async function setupDaily() {
    const { contract, address } = await deploy("TweetRushHarness");
    const receipt = await (await contract.startDay()).wait();
    await (await contract.connect(player).debugAllowDailyWord()).wait();
    const [, , wordHandle] = await contract.getDay(await contract.currentDay());
    const word = unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, player));
    return { contract, address, word, drawGas: receipt!.gasUsed };
  }

  /** Starts a classic game for `signer` and returns its word (decrypted by `deployer` via the harness). */
  async function startClassic(contract: TweetRushHarness, address: string, signer: HardhatEthersSigner) {
    const receipt = await (await contract.connect(signer).startClassic()).wait();
    const id = (await contract.classicCount(signer.address)) - 1n;
    await (await contract.connect(deployer).debugAllowClassicWord(signer.address, id)).wait();
    const [, , , , , wordHandle] = await contract.getClassicGame(signer.address, id);
    const word = unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, deployer));
    return { id, word, drawGas: receipt!.gasUsed };
  }

  /** Publicly decrypts [won, score] in the order the contract's proof check expects. */
  async function publicResult(wonHandle: string, scoreHandle: string) {
    const res = await fhevm.publicDecrypt([wonHandle, scoreHandle]);
    return {
      won: res.clearValues[wonHandle as `0x${string}`] as boolean,
      score: res.clearValues[scoreHandle as `0x${string}`] as bigint,
      proof: res.decryptionProof,
    };
  }

  async function claimDaily(contract: TweetRush, signer: HardhatEthersSigner) {
    const day = await contract.currentDay();
    const [, , , , encWon, encScore] = await contract.getDailyGame(day, signer.address);
    const { won, score, proof } = await publicResult(encWon, encScore);
    await (await contract.claimDaily(day, signer.address, won, score, proof)).wait();
    return { day, won, score };
  }

  async function claimClassic(contract: TweetRush, signer: HardhatEthersSigner, id: bigint) {
    const [, , , , encWon, , encScore] = await contract.getClassicGame(signer.address, id);
    const { won, score, proof } = await publicResult(encWon, encScore);
    await (await contract.claimClassic(signer.address, id, won, score, proof)).wait();
    return won;
  }

  const wrongWord = (pool: string[], word: string, n = 0) => pool.filter((w) => w !== word)[n];

  describe("daily word", function () {
    it("draws an encrypted word from the daily pool in one transaction", async function () {
      const { contract, word, drawGas } = await setupDaily();
      const [ready, revealed] = await contract.getDay(await contract.currentDay());
      expect([ready, revealed]).to.deep.equal([true, false]);
      expect(dailyWords).to.include(word);
      console.log(`      word=${word}  startDay gas: ${drawGas}`);
    });

    it("draws different words over many days, all from the daily pool", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      const seen = new Set<string>();
      for (let d = 0; d < 6; d++) {
        await (await contract.startDay()).wait();
        await (await contract.connect(player).debugAllowDailyWord()).wait();
        const [, , h] = await contract.getDay(await contract.currentDay());
        const word = unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, h, address, player));
        expect(dailyWords).to.include(word);
        seen.add(word);
        await time.increase(DAY);
      }
      expect(seen.size).to.be.greaterThan(1);
    });

    it("does not let anyone decrypt the word, including the deployer", async function () {
      const { contract, address } = await deploy("TweetRush");
      await (await contract.startDay()).wait();
      const [, , wordHandle] = await contract.getDay(await contract.currentDay());
      for (const signer of [deployer, player]) {
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, signer)).to.be.rejected;
      }
    });

    it("rejects a second startDay and guesses before the word is drawn", async function () {
      const { contract, address } = await deploy("TweetRush");
      const enc = await encrypt(address, player, "crane");
      await expect(contract.connect(player).guessDaily(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "DayNotReady",
      );
      await (await contract.startDay()).wait();
      await expect(contract.startDay()).to.be.revertedWithCustomError(contract, "DayAlreadyStarted");
    });

    it("reveals the word publicly only after the day is over", async function () {
      const { contract, word } = await setupDaily();
      const day = await contract.currentDay();
      await expect(contract.revealWord(day)).to.be.revertedWithCustomError(contract, "DayNotOver");
      await time.increase(DAY);
      await (await contract.revealWord(day)).wait();
      const [, revealed, wordHandle] = await contract.getDay(day);
      expect(revealed).to.equal(true);
      expect(unpackWord(await fhevm.publicDecryptEuint(FhevmType.euint32, wordHandle))).to.equal(word);
    });
  });

  describe("guessing", function () {
    it("returns correct green/yellow feedback that only the player can decrypt", async function () {
      const { contract, address, word } = await setupDaily();
      const reversed = word.split("").reverse().join("");
      const noOverlap = dailyWords.find((w) => [...w].every((c) => !word.includes(c))) ?? "fuzzy";
      const guesses = [reversed, noOverlap, word];

      let gas = 0n;
      for (const g of guesses) gas = (await guessDaily(contract, address, player, g))!.gasUsed;
      const day = await contract.currentDay();
      for (let i = 0; i < guesses.length; i++) {
        const [, fb] = await contract.getDailyGuess(day, player.address, i);
        expect(await fhevm.userDecryptEuint(FhevmType.euint16, fb, address, player)).to.equal(
          expectedFeedback(guesses[i], word),
        );
      }
      console.log(`      word=${word} guesses=${guesses.join(",")}  guess gas: ${gas}`);

      const [guessHandle, fbHandle] = await contract.getDailyGuess(day, player.address, 0);
      expect(unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, guessHandle, address, player))).to.equal(
        reversed,
      );
      await expect(fhevm.userDecryptEuint(FhevmType.euint16, fbHandle, address, other)).to.be.rejected;
    });

    it("matches the reference rules for 30 random guesses, including yellows", async function () {
      const { contract, address, word } = await setupDaily();
      const signers = (await ethers.getSigners()).slice(1, 6);
      // Half the guesses are shuffles of the answer's letters, so yellows are guaranteed to come up.
      const shuffle = (w: string) => [...w].sort(() => Math.random() - 0.5).join("");
      const randomWord = () => Array.from({ length: 5 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("");
      let yellows = 0;
      for (const signer of signers) {
        const guesses = Array.from({ length: 6 }, (_, i) => (i % 2 ? shuffle(word) : randomWord()));
        for (const g of guesses) await guessDaily(contract, address, signer, g);
        const day = await contract.currentDay();
        for (let i = 0; i < guesses.length; i++) {
          const [, fb] = await contract.getDailyGuess(day, signer.address, i);
          const got = await fhevm.userDecryptEuint(FhevmType.euint16, fb, address, signer);
          expect(got, `${guesses[i]} vs ${word}`).to.equal(expectedFeedback(guesses[i], word));
          if (got >> 5n) yellows++;
        }
      }
      expect(yellows).to.be.greaterThan(0);
      console.log(`      word=${word}  ${yellows} of 30 guesses had a yellow`);
    });

    it("accepts any 5 letters, not just dictionary words", async function () {
      const { contract, address, word } = await setupDaily();
      await guessDaily(contract, address, player, "zzzzz");
      const [, fb] = await contract.getDailyGuess(await contract.currentDay(), player.address, 0);
      expect(await fhevm.userDecryptEuint(FhevmType.euint16, fb, address, player)).to.equal(
        expectedFeedback("zzzzz", word),
      );
    });
  });

  describe("daily results", function () {
    it("records a win, awards double points and lists the player", async function () {
      const { contract, address, word } = await setupDaily();
      const guesses = [wrongWord(dailyWords, word), word];
      for (const g of guesses) await guessDaily(contract, address, player, g);
      await (await contract.connect(player).finishDaily()).wait();

      const { day, won } = await claimDaily(contract, player);
      expect(won).to.equal(true);
      const [players, counts] = await contract.getWinners(day);
      expect(players).to.deep.equal([player.address]);
      expect(counts).to.deep.equal([2n]);

      const stats = await contract.getStats(player.address);
      // (colour points + solve bonus 50) x 2
      expect(stats.dailyPoints).to.equal(gamePoints(guesses, word, true));
      expect([stats.dailyPlayed, stats.dailyWins, stats.classicPoints]).to.deep.equal([1n, 1n, 0n]);
      const [listed] = await contract.getLeaderboard(0, 10);
      expect(listed).to.deep.equal([player.address]);
    });

    it("auto-finishes after 6 misses and still pays for greens and yellows", async function () {
      const { contract, address, word } = await setupDaily();
      const guesses = Array.from({ length: 6 }, (_, i) => wrongWord(dailyWords, word, i));
      for (const g of guesses) await guessDaily(contract, address, player, g);
      const enc = await encrypt(address, player, word);
      await expect(contract.connect(player).guessDaily(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "GameFinished",
      );
      const { day, won } = await claimDaily(contract, player);
      expect(won).to.equal(false);
      expect((await contract.getWinners(day))[0]).to.deep.equal([]);
      const stats = await contract.getStats(player.address);
      expect([stats.dailyPoints, stats.dailyPlayed, stats.dailyWins]).to.deep.equal([
        gamePoints(guesses, word, true),
        1n,
        0n,
      ]);
    });

    it("rejects a forged result and double claims", async function () {
      const { contract, address, word } = await setupDaily();
      await guessDaily(contract, address, player, wrongWord(dailyWords, word));
      const day = await contract.currentDay();
      await expect(contract.claimDaily(day, player.address, true, 0, "0x")).to.be.revertedWithCustomError(
        contract,
        "GameNotFinished",
      );
      await (await contract.connect(player).finishDaily()).wait();
      const [, , , , encWon, encScore] = await contract.getDailyGame(day, player.address);
      const { won, score, proof } = await publicResult(encWon, encScore);
      expect(won).to.equal(false);
      // a forged win, or a forged score, fails the proof check
      await expect(contract.claimDaily(day, player.address, true, score, proof)).to.be.reverted;
      await expect(contract.claimDaily(day, player.address, false, score + 10n, proof)).to.be.reverted;
      await (await contract.claimDaily(day, player.address, false, score, proof)).wait();
      await expect(contract.claimDaily(day, player.address, false, score, proof)).to.be.revertedWithCustomError(
        contract,
        "AlreadyClaimed",
      );
    });

    it("rejects finish without guesses and guesses after finishing", async function () {
      const { contract, address, word } = await setupDaily();
      await expect(contract.connect(player).finishDaily()).to.be.revertedWithCustomError(contract, "NoGuessesMade");
      await guessDaily(contract, address, player, word);
      await (await contract.connect(player).finishDaily()).wait();
      const enc = await encrypt(address, player, word);
      await expect(contract.connect(player).guessDaily(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "GameFinished",
      );
    });
  });

  describe("classic", function () {
    it("draws a personal word from the classic pool in one transaction", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      const { id, word, drawGas } = await startClassic(contract, address, player);
      expect(id).to.equal(0n);
      expect(classicWords).to.include(word);
      expect(dailyWords).to.not.include(word);
      console.log(`      word=${word}  startClassic gas: ${drawGas}`);
    });

    it("needs a started game, and locks the next game until the current one is finished", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      const enc = await encrypt(address, player, "crane");
      await expect(contract.connect(player).guessClassic(enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        contract,
        "NoClassicGame",
      );
      const { word } = await startClassic(contract, address, player);
      await expect(contract.connect(player).startClassic()).to.be.revertedWithCustomError(contract, "ClassicInProgress");
      await guessClassic(contract, address, player, word);
      await (await contract.connect(player).finishClassic()).wait();
      const { id } = await startClassic(contract, address, player);
      expect(id).to.equal(1n);
    });

    it("plays several games in a row with points adding up", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      let expected = 0n;
      // game 0: won in 1 guess
      let g = await startClassic(contract, address, player);
      await guessClassic(contract, address, player, g.word);
      await (await contract.connect(player).finishClassic()).wait();
      expect(await claimClassic(contract, player, g.id)).to.equal(true);
      expected += gamePoints([g.word], g.word, false); // 10 + 60
      // game 1: won in 3 guesses
      g = await startClassic(contract, address, player);
      const second = [wrongWord(classicWords, g.word, 0), wrongWord(classicWords, g.word, 1), g.word];
      for (const w of second) await guessClassic(contract, address, player, w);
      await (await contract.connect(player).finishClassic()).wait();
      expect(await claimClassic(contract, player, g.id)).to.equal(true);
      expected += gamePoints(second, g.word, false);
      // game 2: lost, auto-finished: colour points only
      g = await startClassic(contract, address, player);
      const third = Array.from({ length: 6 }, (_, i) => wrongWord(classicWords, g.word, i));
      for (const w of third) await guessClassic(contract, address, player, w);
      expect(await claimClassic(contract, player, g.id)).to.equal(false);
      expected += gamePoints(third, g.word, false);

      const stats = await contract.getStats(player.address);
      expect([stats.classicPoints, stats.classicPlayed, stats.classicWins]).to.deep.equal([expected, 3n, 2n]);
      expect([stats.dailyPoints, stats.dailyPlayed]).to.deep.equal([0n, 0n]);
      expect(await contract.classicCount(player.address)).to.equal(3n);
    });

    it("lets the player watch their running score as they play", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      const g = await startClassic(contract, address, player);
      const guesses = [wrongWord(classicWords, g.word, 0), wrongWord(classicWords, g.word, 1)];
      for (const w of guesses) await guessClassic(contract, address, player, w);
      const [, , , , , , encScore] = await contract.getClassicGame(player.address, g.id);
      const running = await fhevm.userDecryptEuint(FhevmType.euint16, encScore, address, player);
      expect(running).to.equal(BigInt(guesses.reduce((s, w) => s + guessPoints(w, g.word), 0)));
      await expect(fhevm.userDecryptEuint(FhevmType.euint16, encScore, address, other)).to.be.rejected;
    });

    it("lets the player decrypt the answer only after finishing, and nobody else", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      const { id, word } = await startClassic(contract, address, player);
      const [, , , , , wordHandle] = await contract.getClassicGame(player.address, id);
      await expect(fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, player)).to.be.rejected;

      await guessClassic(contract, address, player, wrongWord(classicWords, word));
      await (await contract.connect(player).finishClassic()).wait();
      expect(unpackWord(await fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, player))).to.equal(word);
      await expect(fhevm.userDecryptEuint(FhevmType.euint32, wordHandle, address, other)).to.be.rejected;
    });

    it("gives each player their own games", async function () {
      const { contract, address } = await deploy("TweetRushHarness");
      const mine = await startClassic(contract, address, player);
      await startClassic(contract, address, other);
      await guessClassic(contract, address, player, mine.word);
      const [, fb] = await contract.getClassicGuess(player.address, mine.id, 0);
      expect(await fhevm.userDecryptEuint(FhevmType.euint16, fb, address, player)).to.equal(0b11111n);
      const [otherCount] = await contract.getClassicGame(other.address, 0);
      expect(otherCount).to.equal(0n);
    });
  });

  describe("leaderboard", function () {
    it("combines daily and classic points per player", async function () {
      const { contract, address, word } = await setupDaily();
      // player: daily win in 1 + classic win in 2
      await guessDaily(contract, address, player, word);
      await (await contract.connect(player).finishDaily()).wait();
      await claimDaily(contract, player);
      const g = await startClassic(contract, address, player);
      const classicGuesses = [wrongWord(classicWords, g.word), g.word];
      for (const w of classicGuesses) await guessClassic(contract, address, player, w);
      await (await contract.connect(player).finishClassic()).wait();
      await claimClassic(contract, player, g.id);
      // other: daily loss in 1 guess (finished early)
      const otherGuess = wrongWord(dailyWords, word);
      await guessDaily(contract, address, other, otherGuess);
      await (await contract.connect(other).finishDaily()).wait();
      await claimDaily(contract, other);

      expect(await contract.playerCount()).to.equal(2n);
      const [players, stats] = await contract.getLeaderboard(0, 10);
      expect(players).to.deep.equal([player.address, other.address]);
      expect([stats[0].dailyPoints, stats[0].classicPoints]).to.deep.equal([
        gamePoints([word], word, true), // (10 + 60) x 2 = 140
        gamePoints(classicGuesses, g.word, false),
      ]);
      expect([stats[1].dailyPoints, stats[1].dailyPlayed]).to.deep.equal([gamePoints([otherGuess], word, true), 1n]);
      // paging
      const [page] = await contract.getLeaderboard(1, 10);
      expect(page).to.deep.equal([other.address]);
      const [empty] = await contract.getLeaderboard(5, 10);
      expect(empty).to.deep.equal([]);
    });

    it("scores colour points plus a solve bonus of 10 x (7 - n), doubled for daily", async function () {
      const { contract } = await deploy("TweetRush");
      const bonus = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => contract.solveBonus(n)));
      expect(bonus).to.deep.equal([60n, 50n, 40n, 30n, 20n, 10n]);
      expect(await contract.pointsFor(CLASSIC, 3, true, 17)).to.equal(57n); // 17 + 40
      expect(await contract.pointsFor(DAILY, 3, true, 17)).to.equal(114n);
      expect(await contract.pointsFor(CLASSIC, 6, false, 13)).to.equal(13n); // a loss keeps its colour points
      expect(await contract.pointsFor(DAILY, 6, false, 13)).to.equal(26n);
    });
  });
});
