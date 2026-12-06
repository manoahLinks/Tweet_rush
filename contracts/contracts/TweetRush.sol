// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, ebool, euint8, euint16, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { WordList } from "./WordList.sol";

/// @title TweetRush: a daily Wordle where nobody can peek at the secret word
/// @notice The daily word is picked with FHE randomness and stays encrypted. Nobody (players, deployer,
///         RPC readers) gets decryption rights to it until the day is over and it is revealed publicly.
///
/// Daily flow (every function is permissionless):
///   1. startDay()          draws an encrypted random index into WordList (0..511)
///   2. buildChunk() x 8    turns the encrypted index into the encrypted word, 64 words per call
///                          (the last call also derives the encrypted letters and letter bitmask)
///   3. guess() up to 6x    player sends an encrypted word; contract returns encrypted green/yellow feedback
///   4. finish()            makes the player's encrypted "won" flag publicly decryptable
///   5. claim()             submits the decrypted "won" flag + KMS proof; winners land on the leaderboard
///   6. revealWord(day)     after the day ends, makes that day's word publicly decryptable
///
/// Encoding: letters a=0..z=25, 5 bits each; letter i of a word sits at bits [5i, 5i+4] of a uint32.
/// Feedback (euint16): bit i = letter i is green; bit 5+i = letter i is yellow.
/// MVP rule: yellow means "this letter is somewhere else in the word"; repeated letters are not counted.
contract TweetRush is ZamaEthereumConfig {
    uint8 public constant MAX_GUESSES = 6;
    uint256 public constant CHUNK_SIZE = 64;
    uint256 public constant CHUNK_COUNT = WordList.COUNT / CHUNK_SIZE; // 8

    /// @notice Length of one game day in seconds (86400 in production; shorter for tests and demos).
    uint256 public immutable dayLength;

    struct Day {
        bool started;
        bool ready; // all chunks built, guesses open
        bool revealed; // word made publicly decryptable
        uint8 chunksBuilt;
        euint16 index; // encrypted position in WordList
        euint32 word; // encrypted packed word
        euint32 letterMask; // encrypted 26-bit set of letters in the word
        euint8[5] letters; // encrypted letter at each position
    }

    struct Game {
        uint8 guessCount;
        bool finished; // won flag is publicly decryptable, no more guesses
        bool claimed; // result verified on-chain
        bool won; // plaintext result, only meaningful once claimed
        ebool encWon; // OR of "guess == word" over all guesses
        euint32[MAX_GUESSES] guesses; // encrypted guesses, decryptable by the player (for reloads)
        euint16[MAX_GUESSES] feedback; // encrypted feedback, decryptable by the player
    }

    mapping(uint256 day => Day) internal _days;
    mapping(uint256 day => mapping(address player => Game)) private _games;
    mapping(uint256 day => address[]) private _winners;

    event DayStarted(uint256 indexed day, address indexed by);
    event ChunkBuilt(uint256 indexed day, uint8 chunk, address indexed by);
    event DayReady(uint256 indexed day);
    event Guessed(uint256 indexed day, address indexed player, uint8 guessNumber, bytes32 feedbackHandle);
    event Finished(uint256 indexed day, address indexed player, uint8 guessCount, bytes32 wonHandle);
    event Claimed(uint256 indexed day, address indexed player, bool won, uint8 guessCount);
    event WordRevealed(uint256 indexed day, bytes32 wordHandle);

    error DayAlreadyStarted();
    error DayNotStarted();
    error DayAlreadyReady();
    error DayNotReady();
    error DayNotOver();
    error AlreadyRevealed();
    error NoGuessesLeft();
    error GameFinished();
    error GameNotFinished();
    error NoGuessesMade();
    error AlreadyClaimed();

    constructor(uint256 dayLength_) {
        require(dayLength_ > 0, "dayLength = 0");
        dayLength = dayLength_;
    }

    // ---------------------------------------------------------------------
    // Daily word
    // ---------------------------------------------------------------------

    function currentDay() public view returns (uint256) {
        return block.timestamp / dayLength;
    }

    /// @notice Draw today's encrypted word index. Nobody learns the index, including the caller.
    function startDay() external {
        uint256 day = currentDay();
        Day storage d = _days[day];
        if (d.started) revert DayAlreadyStarted();

        d.started = true;
        d.index = FHE.randEuint16(uint16(WordList.COUNT)); // 512 is a power of 2
        d.word = FHE.asEuint32(0);
        FHE.allowThis(d.index);
        FHE.allowThis(d.word);

        emit DayStarted(day, msg.sender);
    }

    /// @notice Scan the next CHUNK_SIZE words and keep the one whose position equals the encrypted index.
    /// @dev The encrypted index can't address an array directly, so every word is compared once.
    function buildChunk() external {
        uint256 day = currentDay();
        Day storage d = _days[day];
        if (!d.started) revert DayNotStarted();
        if (d.ready) revert DayAlreadyReady();

        uint8 chunk = d.chunksBuilt;
        uint256 start = uint256(chunk) * CHUNK_SIZE;
        euint32 word = d.word;
        for (uint256 i = start; i < start + CHUNK_SIZE; i++) {
            ebool hit = FHE.eq(d.index, uint16(i));
            word = FHE.select(hit, FHE.asEuint32(WordList.wordAt(i)), word);
        }
        d.word = word;
        FHE.allowThis(d.word);
        d.chunksBuilt = chunk + 1;
        emit ChunkBuilt(day, chunk, msg.sender);

        if (d.chunksBuilt == CHUNK_COUNT) {
            _finalizeDay(d);
            emit DayReady(day);
        }
    }

    function _finalizeDay(Day storage d) private {
        euint32 mask = FHE.asEuint32(0);
        for (uint8 p = 0; p < 5; p++) {
            euint8 letter = FHE.asEuint8(FHE.and(FHE.shr(d.word, p * 5), uint32(31)));
            d.letters[p] = letter;
            FHE.allowThis(letter);
            mask = FHE.or(mask, FHE.shl(FHE.asEuint32(1), letter));
        }
        d.letterMask = mask;
        FHE.allowThis(d.letterMask);
        d.ready = true;
    }

    /// @notice After a day is over, make its word publicly decryptable so everyone can see the answer.
    function revealWord(uint256 day) external {
        if (day >= currentDay()) revert DayNotOver();
        Day storage d = _days[day];
        if (!d.ready) revert DayNotReady();
        if (d.revealed) revert AlreadyRevealed();
        d.revealed = true;
        FHE.makePubliclyDecryptable(d.word);
        emit WordRevealed(day, FHE.toBytes32(d.word));
    }

    // ---------------------------------------------------------------------
    // Playing
    // ---------------------------------------------------------------------

    /// @notice Submit an encrypted 5-letter guess for today's word.
    /// @param encGuess packed word (5 bits per letter), encrypted client-side for this contract + msg.sender
    function guess(externalEuint32 encGuess, bytes calldata inputProof) external {
        uint256 day = currentDay();
        Day storage d = _days[day];
        if (!d.ready) revert DayNotReady();

        Game storage g = _games[day][msg.sender];
        if (g.finished) revert GameFinished();
        if (g.guessCount >= MAX_GUESSES) revert NoGuessesLeft();

        euint32 guessWord = FHE.fromExternal(encGuess, inputProof);

        euint16 fb = FHE.asEuint16(0);
        for (uint8 p = 0; p < 5; p++) {
            euint8 letter = FHE.asEuint8(FHE.and(FHE.shr(guessWord, p * 5), uint32(31)));
            ebool green = FHE.eq(letter, d.letters[p]);
            // letter's bit in the word's letter set (letters 26..31 always miss: those bits are 0)
            ebool present = FHE.ne(FHE.and(FHE.shr(d.letterMask, letter), uint32(1)), uint32(0));
            ebool yellow = FHE.and(present, FHE.not(green));
            fb = FHE.or(fb, FHE.shl(FHE.asEuint16(green), p));
            fb = FHE.or(fb, FHE.shl(FHE.asEuint16(yellow), p + 5));
        }

        ebool hit = FHE.eq(guessWord, d.word);
        g.encWon = g.guessCount == 0 ? hit : FHE.or(g.encWon, hit);

        uint8 n = g.guessCount;
        g.guesses[n] = guessWord;
        g.feedback[n] = fb;
        g.guessCount = n + 1;

        FHE.allowThis(g.encWon);
        FHE.allow(g.encWon, msg.sender);
        FHE.allowThis(guessWord);
        FHE.allow(guessWord, msg.sender);
        FHE.allowThis(fb);
        FHE.allow(fb, msg.sender);

        emit Guessed(day, msg.sender, n + 1, FHE.toBytes32(fb));

        // Out of guesses: the result can be settled publicly.
        if (g.guessCount == MAX_GUESSES) _finish(day, g);
    }

    /// @notice Stop playing today (normally right after a win) and make the result publicly decryptable.
    function finish() external {
        uint256 day = currentDay();
        Game storage g = _games[day][msg.sender];
        if (g.guessCount == 0) revert NoGuessesMade();
        if (g.finished) revert GameFinished();
        _finish(day, g);
    }

    function _finish(uint256 day, Game storage g) private {
        g.finished = true;
        FHE.makePubliclyDecryptable(g.encWon);
        emit Finished(day, msg.sender, g.guessCount, FHE.toBytes32(g.encWon));
    }

    /// @notice Record a finished game's result, verified against the KMS decryption proof.
    /// @dev Anyone can submit it (e.g. a relayer bot), the result is bound to `player` by the proof.
    function claim(uint256 day, address player, bool won, bytes calldata decryptionProof) external {
        Game storage g = _games[day][player];
        if (!g.finished) revert GameNotFinished();
        if (g.claimed) revert AlreadyClaimed();

        bytes32[] memory cts = new bytes32[](1);
        cts[0] = FHE.toBytes32(g.encWon);
        FHE.checkSignatures(cts, abi.encode(won), decryptionProof);

        g.claimed = true;
        g.won = won;
        if (won) _winners[day].push(player);
        emit Claimed(day, player, won, g.guessCount);
    }

    // ---------------------------------------------------------------------
    // Views (encrypted values come back as handles; decrypt them off-chain)
    // ---------------------------------------------------------------------

    function getDay(
        uint256 day
    ) external view returns (bool started, bool ready, bool revealed, uint8 chunksBuilt, euint32 word) {
        Day storage d = _days[day];
        return (d.started, d.ready, d.revealed, d.chunksBuilt, d.word);
    }

    function getGame(
        uint256 day,
        address player
    ) external view returns (uint8 guessCount, bool finished, bool claimed, bool won, ebool encWon) {
        Game storage g = _games[day][player];
        return (g.guessCount, g.finished, g.claimed, g.won, g.encWon);
    }

    function getGuess(
        uint256 day,
        address player,
        uint8 i
    ) external view returns (euint32 encGuess, euint16 encFeedback) {
        Game storage g = _games[day][player];
        return (g.guesses[i], g.feedback[i]);
    }

    /// @notice Winners of a day, in claim order. Rank them off-chain by guess count (fewer is better).
    function getWinners(uint256 day) external view returns (address[] memory players, uint8[] memory guessCounts) {
        players = _winners[day];
        guessCounts = new uint8[](players.length);
        for (uint256 i = 0; i < players.length; i++) {
            guessCounts[i] = _games[day][players[i]].guessCount;
        }
    }
}
