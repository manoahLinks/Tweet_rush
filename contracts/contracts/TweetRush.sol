// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import { FHE, ebool, euint8, euint16, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { WordList } from "./WordList.sol";

/// @title TweetRush: Wordle where nobody can peek at the secret word
/// @notice Every secret word is drawn with FHE randomness and stays encrypted. Two modes:
///
///   Daily    one shared word per day for everyone. Anyone calls startDay() once to draw it.
///            The word becomes public (revealWord) only after the day is over.
///   Classic  unlimited personal puzzles. startClassic() draws a fresh word for the caller; the next one
///            unlocks once the current one is finished. The player may decrypt a classic answer once that
///            game is finished. Classic words come from a separate pool, so they say nothing about the daily.
///
/// Per game: guess() up to 6x, finish() (automatic after the 6th guess) makes the encrypted "won" flag and
/// the encrypted score publicly decryptable, then claim() records the KMS-verified result, awards points and
/// updates the leaderboard stats.
///
/// Points: every guess earns 2 per green and 1 per yellow (grey earns nothing), added up under encryption as
/// the game goes. Solving adds a bonus of 10 * (7 - n) for n guesses. Daily games count double.
///
/// Encoding: letters a=0..z=25, 5 bits each; letter i of a word sits at bits [5i, 5i+4] of a uint32.
/// Feedback (euint16): bit i = letter i is green; bit 5+i = letter i is yellow.
/// MVP rule: yellow means "this letter is somewhere else in the word"; repeated letters are not counted.
contract TweetRush is ZamaEthereumConfig {
    uint8 public constant MAX_GUESSES = 6;
    uint8 private constant POOL_BITS = 8; // WordList.COUNT == 2 ** POOL_BITS
    uint16 public constant GREEN_POINTS = 2;
    uint16 public constant YELLOW_POINTS = 1;
    uint32 public constant SOLVE_BONUS_PER_SPARE_GUESS = 10;
    uint32 public constant DAILY_MULTIPLIER = 2;

    /// @notice Length of one game day in seconds (86400 in production; shorter for tests and demos).
    uint256 public immutable dayLength;

    enum Mode {
        Daily,
        Classic
    }

    struct Puzzle {
        bool ready;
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
        euint16 encScore; // running total of green/yellow points over all guesses
        uint16 score; // plaintext green/yellow points, only meaningful once claimed
        euint32[MAX_GUESSES] guesses; // encrypted guesses, decryptable by the player (for reloads)
        euint16[MAX_GUESSES] feedback; // encrypted feedback, decryptable by the player
    }

    struct Stats {
        uint32 dailyPoints;
        uint32 classicPoints;
        uint32 dailyPlayed;
        uint32 dailyWins;
        uint32 classicPlayed;
        uint32 classicWins;
    }

    // Daily
    mapping(uint256 day => Puzzle) internal _daily;
    mapping(uint256 day => bool) private _revealed;
    mapping(uint256 day => mapping(address player => Game)) private _dailyGames;
    mapping(uint256 day => address[]) private _winners;

    // Classic: game ids per player are 0, 1, 2, ...
    mapping(address player => uint256) private _classicCount;
    mapping(address player => mapping(uint256 id => Puzzle)) internal _classic;
    mapping(address player => mapping(uint256 id => Game)) private _classicGames;

    // Leaderboard
    mapping(address player => Stats) private _stats;
    mapping(address player => bool) private _listed;
    address[] private _players;

    event DayStarted(uint256 indexed day, address indexed by);
    event ClassicStarted(address indexed player, uint256 indexed id);
    event Guessed(Mode indexed mode, address indexed player, uint256 id, uint8 guessNumber, bytes32 feedbackHandle);
    event Finished(Mode indexed mode, address indexed player, uint256 id, uint8 guessCount, bytes32 wonHandle);
    event Claimed(
        Mode indexed mode,
        address indexed player,
        uint256 id,
        bool won,
        uint8 guessCount,
        uint16 score,
        uint32 points
    );
    event WordRevealed(uint256 indexed day, bytes32 wordHandle);

    error DayAlreadyStarted();
    error DayNotReady();
    error DayNotOver();
    error AlreadyRevealed();
    error ClassicInProgress();
    error NoClassicGame();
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
    // Drawing a secret word
    // ---------------------------------------------------------------------

    /// @dev Draws 8 encrypted random bits and walks a binary select tree over the 256-word pool:
    ///      level 0 picks within each pair by bit 0, level 1 within each pair of pairs by bit 1, and so on.
    ///      255 selects (~14M HCU) and a select depth of 8, so it fits in one transaction.
    ///      Nobody learns which word was picked, including the caller.
    function _draw(Puzzle storage p, bytes memory pool) private {
        ebool[POOL_BITS] memory bits;
        for (uint8 b = 0; b < POOL_BITS; b++) bits[b] = FHE.randEbool();

        euint32[] memory level = new euint32[](WordList.COUNT / 2);
        for (uint256 i = 0; i < level.length; i++) {
            level[i] = FHE.select(
                bits[0],
                FHE.asEuint32(WordList.at(pool, 2 * i + 1)),
                FHE.asEuint32(WordList.at(pool, 2 * i))
            );
        }
        for (uint8 b = 1; b < POOL_BITS; b++) {
            uint256 n = WordList.COUNT >> (b + 1);
            for (uint256 i = 0; i < n; i++) level[i] = FHE.select(bits[b], level[2 * i + 1], level[2 * i]);
        }

        p.word = level[0];
        FHE.allowThis(p.word);

        euint32 mask = FHE.asEuint32(0);
        for (uint8 pos = 0; pos < 5; pos++) {
            euint8 letter = FHE.asEuint8(FHE.and(FHE.shr(p.word, pos * 5), uint32(31)));
            p.letters[pos] = letter;
            FHE.allowThis(letter);
            mask = FHE.or(mask, FHE.shl(FHE.asEuint32(1), letter));
        }
        p.letterMask = mask;
        FHE.allowThis(mask);
        p.ready = true;
    }

    // ---------------------------------------------------------------------
    // Daily
    // ---------------------------------------------------------------------

    function currentDay() public view returns (uint256) {
        return block.timestamp / dayLength;
    }

    /// @notice Draw today's shared word. Anyone can call it, once per day.
    function startDay() external {
        uint256 day = currentDay();
        Puzzle storage p = _daily[day];
        if (p.ready) revert DayAlreadyStarted();
        _draw(p, WordList.daily());
        emit DayStarted(day, msg.sender);
    }

    /// @notice After a day is over, make its word publicly decryptable so everyone can see the answer.
    function revealWord(uint256 day) external {
        if (day >= currentDay()) revert DayNotOver();
        Puzzle storage p = _daily[day];
        if (!p.ready) revert DayNotReady();
        if (_revealed[day]) revert AlreadyRevealed();
        _revealed[day] = true;
        FHE.makePubliclyDecryptable(p.word);
        emit WordRevealed(day, FHE.toBytes32(p.word));
    }

    /// @notice Submit an encrypted 5-letter guess for today's word.
    /// @param encGuess packed word (5 bits per letter), encrypted client-side for this contract + msg.sender
    function guessDaily(externalEuint32 encGuess, bytes calldata inputProof) external {
        uint256 day = currentDay();
        Puzzle storage p = _daily[day];
        if (!p.ready) revert DayNotReady();
        Game storage g = _dailyGames[day][msg.sender];
        _guess(p, g, encGuess, inputProof, Mode.Daily, day);
        if (g.guessCount == MAX_GUESSES) _finish(g, Mode.Daily, day);
    }

    /// @notice Stop playing today (normally right after a win) and make the result publicly decryptable.
    function finishDaily() external {
        uint256 day = currentDay();
        Game storage g = _dailyGames[day][msg.sender];
        _checkFinishable(g);
        _finish(g, Mode.Daily, day);
    }

    /// @notice Record a finished daily game, verified against the KMS decryption proof.
    /// @dev Anyone can submit it (e.g. a relayer bot); the result is bound to `player` by the proof.
    function claimDaily(uint256 day, address player, bool won, uint16 score, bytes calldata decryptionProof) external {
        Game storage g = _dailyGames[day][player];
        _verify(g, won, score, decryptionProof);
        uint32 points = pointsFor(Mode.Daily, g.guessCount, won, score);
        Stats storage s = _listedStats(player);
        s.dailyPlayed += 1;
        s.dailyPoints += points;
        if (won) {
            s.dailyWins += 1;
            _winners[day].push(player);
        }
        emit Claimed(Mode.Daily, player, day, won, g.guessCount, score, points);
    }

    // ---------------------------------------------------------------------
    // Classic
    // ---------------------------------------------------------------------

    /// @notice Draw a fresh personal word. The next one unlocks once the current game is finished.
    function startClassic() external returns (uint256 id) {
        id = _classicCount[msg.sender];
        if (id > 0 && !_classicGames[msg.sender][id - 1].finished) revert ClassicInProgress();
        _classicCount[msg.sender] = id + 1;
        _draw(_classic[msg.sender][id], WordList.classic());
        emit ClassicStarted(msg.sender, id);
    }

    /// @notice Submit an encrypted guess for the caller's current classic game.
    function guessClassic(externalEuint32 encGuess, bytes calldata inputProof) external {
        uint256 id = _currentClassic(msg.sender);
        Game storage g = _classicGames[msg.sender][id];
        _guess(_classic[msg.sender][id], g, encGuess, inputProof, Mode.Classic, id);
        if (g.guessCount == MAX_GUESSES) _finishClassic(msg.sender, id, g);
    }

    /// @notice Stop the current classic game (normally right after a win).
    function finishClassic() external {
        uint256 id = _currentClassic(msg.sender);
        Game storage g = _classicGames[msg.sender][id];
        _checkFinishable(g);
        _finishClassic(msg.sender, id, g);
    }

    /// @notice Record a finished classic game, verified against the KMS decryption proof.
    function claimClassic(
        address player,
        uint256 id,
        bool won,
        uint16 score,
        bytes calldata decryptionProof
    ) external {
        Game storage g = _classicGames[player][id];
        _verify(g, won, score, decryptionProof);
        uint32 points = pointsFor(Mode.Classic, g.guessCount, won, score);
        Stats storage s = _listedStats(player);
        s.classicPlayed += 1;
        s.classicPoints += points;
        if (won) s.classicWins += 1;
        emit Claimed(Mode.Classic, player, id, won, g.guessCount, score, points);
    }

    function _currentClassic(address player) private view returns (uint256) {
        uint256 count = _classicCount[player];
        if (count == 0) revert NoClassicGame();
        return count - 1;
    }

    /// @dev A finished classic game shows the player its answer: the word is theirs to decrypt.
    function _finishClassic(address player, uint256 id, Game storage g) private {
        FHE.allow(_classic[player][id].word, player);
        _finish(g, Mode.Classic, id);
    }

    // ---------------------------------------------------------------------
    // Shared game logic
    // ---------------------------------------------------------------------

    function _guess(
        Puzzle storage p,
        Game storage g,
        externalEuint32 encGuess,
        bytes calldata inputProof,
        Mode mode,
        uint256 id
    ) private {
        if (g.finished) revert GameFinished();
        if (g.guessCount >= MAX_GUESSES) revert NoGuessesLeft();

        euint32 guessWord = FHE.fromExternal(encGuess, inputProof);

        euint16 fb = FHE.asEuint16(0);
        euint16 guessPoints = FHE.asEuint16(0);
        for (uint8 pos = 0; pos < 5; pos++) {
            (ebool green, ebool yellow) = _markLetter(p, guessWord, pos);
            fb = FHE.or(fb, FHE.shl(FHE.asEuint16(green), pos));
            fb = FHE.or(fb, FHE.shl(FHE.asEuint16(yellow), pos + 5));
            guessPoints = FHE.add(guessPoints, _letterPoints(green, yellow));
        }

        ebool hit = FHE.eq(guessWord, p.word);
        g.encWon = g.guessCount == 0 ? hit : FHE.or(g.encWon, hit);
        g.encScore = g.guessCount == 0 ? guessPoints : FHE.add(g.encScore, guessPoints);

        uint8 n = g.guessCount;
        g.guesses[n] = guessWord;
        g.feedback[n] = fb;
        g.guessCount = n + 1;

        FHE.allowThis(g.encWon);
        FHE.allow(g.encWon, msg.sender);
        FHE.allowThis(g.encScore);
        FHE.allow(g.encScore, msg.sender);
        FHE.allowThis(guessWord);
        FHE.allow(guessWord, msg.sender);
        FHE.allowThis(fb);
        FHE.allow(fb, msg.sender);

        emit Guessed(mode, msg.sender, id, n + 1, FHE.toBytes32(fb));
    }

    /// @dev Green: the guess has the word's letter at `pos`. Yellow: the letter is elsewhere in the word.
    function _markLetter(
        Puzzle storage p,
        euint32 guessWord,
        uint8 pos
    ) private returns (ebool green, ebool yellow) {
        euint8 letter = FHE.asEuint8(FHE.and(FHE.shr(guessWord, pos * 5), uint32(31)));
        green = FHE.eq(letter, p.letters[pos]);
        // letter's bit in the word's letter set (letters 26..31 always miss: those bits are 0)
        ebool present = FHE.ne(FHE.and(FHE.shr(p.letterMask, letter), uint32(1)), uint32(0));
        yellow = FHE.and(present, FHE.not(green));
    }

    /// @dev GREEN_POINTS for green, YELLOW_POINTS for yellow, 0 for grey (green and yellow never both hold).
    function _letterPoints(ebool green, ebool yellow) private returns (euint16) {
        return
            FHE.select(
                green,
                FHE.asEuint16(GREEN_POINTS),
                FHE.select(yellow, FHE.asEuint16(YELLOW_POINTS), FHE.asEuint16(0))
            );
    }

    function _checkFinishable(Game storage g) private view {
        if (g.guessCount == 0) revert NoGuessesMade();
        if (g.finished) revert GameFinished();
    }

    function _finish(Game storage g, Mode mode, uint256 id) private {
        g.finished = true;
        FHE.makePubliclyDecryptable(g.encWon);
        FHE.makePubliclyDecryptable(g.encScore);
        emit Finished(mode, msg.sender, id, g.guessCount, FHE.toBytes32(g.encWon));
    }

    /// @dev The proof covers [encWon, encScore] in that order; the client must decrypt them in the same order.
    function _verify(Game storage g, bool won, uint16 score, bytes calldata decryptionProof) private {
        if (!g.finished) revert GameNotFinished();
        if (g.claimed) revert AlreadyClaimed();
        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(g.encWon);
        cts[1] = FHE.toBytes32(g.encScore);
        FHE.checkSignatures(cts, abi.encode(won, score), decryptionProof);
        g.claimed = true;
        g.won = won;
        g.score = score;
    }

    function _listedStats(address player) private returns (Stats storage) {
        if (!_listed[player]) {
            _listed[player] = true;
            _players.push(player);
        }
        return _stats[player];
    }

    /// @notice Bonus for solving in `guesses` guesses: 10 * (7 - guesses), before the daily multiplier.
    function solveBonus(uint8 guesses) public pure returns (uint32) {
        if (guesses == 0 || guesses > MAX_GUESSES) return 0;
        return uint32(MAX_GUESSES + 1 - guesses) * SOLVE_BONUS_PER_SPARE_GUESS;
    }

    /// @notice Points for a finished game: green/yellow points plus the solve bonus, doubled for daily.
    function pointsFor(Mode mode, uint8 guesses, bool won, uint16 score) public pure returns (uint32) {
        uint32 total = uint32(score) + (won ? solveBonus(guesses) : 0);
        return mode == Mode.Daily ? total * DAILY_MULTIPLIER : total;
    }

    // ---------------------------------------------------------------------
    // Views (encrypted values come back as handles; decrypt them off-chain)
    // ---------------------------------------------------------------------

    function getDay(uint256 day) external view returns (bool ready, bool revealed, euint32 word) {
        return (_daily[day].ready, _revealed[day], _daily[day].word);
    }

    function getDailyGame(
        uint256 day,
        address player
    )
        external
        view
        returns (uint8 guessCount, bool finished, bool claimed, bool won, ebool encWon, euint16 encScore, uint16 score)
    {
        Game storage g = _dailyGames[day][player];
        guessCount = g.guessCount;
        finished = g.finished;
        claimed = g.claimed;
        won = g.won;
        encWon = g.encWon;
        encScore = g.encScore;
        score = g.score;
    }

    function getDailyGuess(
        uint256 day,
        address player,
        uint8 i
    ) external view returns (euint32 encGuess, euint16 encFeedback) {
        Game storage g = _dailyGames[day][player];
        return (g.guesses[i], g.feedback[i]);
    }

    /// @notice Number of classic games the player has started; the current one is count - 1.
    function classicCount(address player) external view returns (uint256) {
        return _classicCount[player];
    }

    /// @notice `word` is the encrypted answer; the player can decrypt it once the game is finished.
    function getClassicGame(
        address player,
        uint256 id
    )
        external
        view
        returns (
            uint8 guessCount,
            bool finished,
            bool claimed,
            bool won,
            ebool encWon,
            euint32 word,
            euint16 encScore,
            uint16 score
        )
    {
        Game storage g = _classicGames[player][id];
        guessCount = g.guessCount;
        finished = g.finished;
        claimed = g.claimed;
        won = g.won;
        encWon = g.encWon;
        word = _classic[player][id].word;
        encScore = g.encScore;
        score = g.score;
    }

    function getClassicGuess(
        address player,
        uint256 id,
        uint8 i
    ) external view returns (euint32 encGuess, euint16 encFeedback) {
        Game storage g = _classicGames[player][id];
        return (g.guesses[i], g.feedback[i]);
    }

    /// @notice Daily winners, in claim order. Rank them off-chain by guess count (fewer is better).
    function getWinners(uint256 day) external view returns (address[] memory players, uint8[] memory guessCounts) {
        players = _winners[day];
        guessCounts = new uint8[](players.length);
        for (uint256 i = 0; i < players.length; i++) {
            guessCounts[i] = _dailyGames[day][players[i]].guessCount;
        }
    }

    function getStats(address player) external view returns (Stats memory) {
        return _stats[player];
    }

    function playerCount() external view returns (uint256) {
        return _players.length;
    }

    /// @notice Everyone with a recorded result, in first-claim order, with their stats. Sort off-chain.
    function getLeaderboard(
        uint256 offset,
        uint256 limit
    ) external view returns (address[] memory players, Stats[] memory stats) {
        uint256 total = _players.length;
        uint256 end = offset + limit > total ? total : offset + limit;
        uint256 n = end > offset ? end - offset : 0;
        players = new address[](n);
        stats = new Stats[](n);
        for (uint256 i = 0; i < n; i++) {
            players[i] = _players[offset + i];
            stats[i] = _stats[players[i]];
        }
    }
}
