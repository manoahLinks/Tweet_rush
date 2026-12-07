# TweetRush

**A Wordle where nobody can see the secret word: not other players, not block explorers, not even us.**

TweetRush runs on Ethereum Sepolia using the [Zama Protocol (FHEVM)](https://docs.zama.org/protocol). The word is drawn on-chain while encrypted. Your guesses stay encrypted, and the colours are worked out on encrypted data, so only you can read them.

[Play it](#links) · [Demo video](#links) · [How FHE is used](#how-fhe-powers-each-part-of-the-game) · [Contracts](#deployed-contracts)

---

## The game

Guess the 5-letter word in 6 tries. After each guess every letter turns:

- 🟩 **green:** right letter, right spot
- 🟨 **yellow:** the letter is in the word, but in another spot
- ⬛ **grey:** the letter is not in the word

There are two modes:

| Mode | How it works |
|---|---|
| **Daily** | One word per day, the same for everyone. It's revealed publicly once the day is over. Points count double. |
| **Classic** | Unlimited personal words, played as levels. Finish a level to unlock the next one. At the end, you can decrypt that level's answer. |

**Points:** each guess earns 2 points per green and 1 per yellow. Solving adds a bonus of 10 × (7 − guesses). Daily and classic points add up on one leaderboard, where players appear under their on-chain usernames.

---

## The problem: Wordle can't keep a secret on-chain

A blockchain is public by design, and that breaks a guessing game:

| Without FHE | Why it fails |
|---|---|
| Store the word in the contract | `private` variables can still be read from storage. Anyone can read the answer. |
| Store a hash of the word | Checking a guess needs the plaintext word. Also, there are only ~2,300 possible answers, so the hash can be cracked in milliseconds. |
| Let a server pick and check | You have to trust the server. The operator knows the word and can rig the results. |
| Send guesses in the clear | Everyone sees your guesses and results in the transaction data. The first player to solve the daily word gives it away to everyone else. |

On-chain Wordle needs the contract to **compute on a word it cannot see**.

## The solution: Fully Homomorphic Encryption

FHE lets the contract run comparisons and arithmetic directly on ciphertexts. TweetRush keeps every sensitive value encrypted, end to end:

| Step | What happens | Who can read it |
|---|---|---|
| **Pick the word** | 8 encrypted random bits walk an encrypted binary tree of 256 words (`FHE.randEbool` + `FHE.select`), all in one transaction. | Nobody |
| **Guess** | The browser encrypts the guess with `@zama-fhe/sdk` and sends it along with a zero-knowledge input proof. | Only you |
| **Colour the letters** | The contract compares each letter with `FHE.eq`. It checks whether a letter appears anywhere in the word using an encrypted 26-bit letter mask, then packs the greens and yellows into an encrypted `euint16`. | Only you (`FHE.allow`) |
| **Score** | Points are added up under encryption after every guess. | Only you, while you play |
| **Finish** | The "won" flag and the score are made publicly decryptable. Zama's KMS decrypts them and signs the result, and `claim()` checks that signature (`FHE.checkSignatures`) before recording points. A faked win or score is rejected. | Everyone |
| **Reveal** | The daily word is published once the day ends. A classic answer is decryptable only by its player. | As stated |

There's no admin key. Anyone can draw the day's word or reveal yesterday's, and no one, including the deployer, can decrypt the word early.

```mermaid
sequenceDiagram
    participant P as Player (browser)
    participant C as TweetRush contract
    participant K as Zama KMS
    P->>C: startClassic() / startDay(): encrypted random word
    loop up to 6 guesses
        P->>P: encrypt guess + input proof
        P->>C: guess(encGuess, proof)
        C->>C: FHE: colours + running score (encrypted)
        P->>K: user-decrypt colours (only the player is allowed)
    end
    P->>C: finish(): won and score made public
    P->>K: public decrypt with signed proof
    P->>C: claim(won, score, proof): verified, points recorded
```

---

## How FHE powers each part of the game

Everything below is in [`contracts/contracts/TweetRush.sol`](contracts/contracts/TweetRush.sol), built on `@fhevm/solidity` 0.11.1. The contract inherits `ZamaEthereumConfig`.

### 1. Encrypted state

A word is packed into one integer, 5 bits per letter (`a = 0 … z = 25`, letter *i* at bits `5i … 5i+4`). That lets one `euint32` carry a whole word, and lets the contract pull any letter out with shifts and masks.

| Field | Type | Holds |
|---|---|---|
| `Puzzle.word` | `euint32` | the secret word, packed |
| `Puzzle.letters[5]` | `euint8[5]` | the letter at each position, for green checks |
| `Puzzle.letterMask` | `euint32` | a 26-bit set of the letters in the word, for yellow checks |
| `Game.guesses[6]` | `euint32[6]` | the player's guesses |
| `Game.feedback[6]` | `euint16[6]` | colours: bit *i* = green, bit *5+i* = yellow |
| `Game.encWon` | `ebool` | whether any guess equalled the word |
| `Game.encScore` | `euint16` | the running points |

### 2. Drawing a word nobody knows: `FHE.randEbool` + `FHE.select`

You can't index an array with a ciphertext, so `pool[encryptedIndex]` is impossible. Instead, the contract draws 8 encrypted random bits and runs a tournament over the 256-word pool. Each round halves the candidates, using one encrypted bit to pick within every pair:

```solidity
for (uint8 b = 0; b < 8; b++) bits[b] = FHE.randEbool();
// round 0: 128 selects between plaintext words, encrypted as constants
level[i] = FHE.select(bits[0], FHE.asEuint32(pool[2*i+1]), FHE.asEuint32(pool[2*i]));
// rounds 1..7: 64, 32, ... 1 selects between ciphertexts
level[i] = FHE.select(bits[b], level[2*i+1], level[2*i]);
p.word = level[0];
```

That's 255 selects with a depth of 8, about 14M HCU, so it fits within the 20M per-transaction limit. A draw costs about 10M gas. The winner is a uniformly random word that nobody, the caller included, can see.

The contract then precomputes what it needs to check guesses, still encrypted:

```solidity
euint8 letter = FHE.asEuint8(FHE.and(FHE.shr(p.word, pos * 5), uint32(31)));   // letter at pos
mask = FHE.or(mask, FHE.shl(FHE.asEuint32(1), letter));                        // add it to the letter set
```

### 3. Accepting an encrypted guess: `externalEuint32` + `FHE.fromExternal`

The browser packs the guess and encrypts it with the Zama SDK, which also produces a zero-knowledge input proof:

```ts
const { encryptedValues, inputProof } = await sdk.encrypt({
  values: [{ value: packWord(word), type: "euint32" }], contractAddress, userAddress,
});
```

The contract checks the proof and turns the input into a usable ciphertext:

```solidity
function guessDaily(externalEuint32 encGuess, bytes calldata inputProof) external {
    euint32 guessWord = FHE.fromExternal(encGuess, inputProof);
```

### 4. Colouring the letters without branching

The contract can't use `if (letter == answer)` on encrypted values. Every check produces an `ebool`, and the results are combined with bit operations:

```solidity
euint8 letter  = FHE.asEuint8(FHE.and(FHE.shr(guessWord, pos * 5), uint32(31)));
ebool green    = FHE.eq(letter, p.letters[pos]);
ebool present  = FHE.ne(FHE.and(FHE.shr(p.letterMask, letter), uint32(1)), uint32(0));
ebool yellow   = FHE.and(present, FHE.not(green));

fb = FHE.or(fb, FHE.shl(FHE.asEuint16(green),  pos));       // pack green into bit pos
fb = FHE.or(fb, FHE.shl(FHE.asEuint16(yellow), pos + 5));   // pack yellow into bit pos+5
```

The yellow check shifts the encrypted letter mask by an encrypted amount, the guessed letter. That's one homomorphic lookup into the word's letter set. A whole guess is also checked with `FHE.eq(guessWord, p.word)`, and the result is ORed into `encWon`.

### 5. Scoring under encryption: `FHE.select` + `FHE.add`

```solidity
euint16 pts = FHE.select(green, FHE.asEuint16(2), FHE.select(yellow, FHE.asEuint16(1), FHE.asEuint16(0)));
guessPoints = FHE.add(guessPoints, pts);
g.encScore  = FHE.add(g.encScore, guessPoints);
```

The running score stays encrypted for the whole game, so other players can't tell how close you are.

### 6. Access control: who can decrypt what

| Call | On | Effect |
|---|---|---|
| `FHE.allowThis` | the word, letters, mask, guesses, feedback, encWon, encScore | the contract can reuse them in later transactions |
| `FHE.allow(x, msg.sender)` | the guess, feedback, encWon, encScore | only the player can decrypt their own colours and score |
| `FHE.allow(word, player)` | the classic word, when the game finishes | the player sees their answer after the game, never before |
| `FHE.makePubliclyDecryptable` | `encWon` + `encScore` at finish; the daily word after its day | the value becomes public, but only at that point |

The daily word is never given to any address. Before `revealWord` there is no one in the ACL who could decrypt it, the deployer included.

### 7. Getting results out: two kinds of decryption

**User decryption** (private). After each guess the browser calls `sdk.decryption.decryptValues([{ encryptedValue: feedbackHandle, contractAddress }])`. The player signs an EIP-712 request once, and the KMS re-encrypts the colours to the player's key. Only the player sees them.

**Public decryption with on-chain verification** (for the leaderboard). `finish()` marks `encWon` and `encScore` publicly decryptable. Then:
1. The browser calls `sdk.decryption.decryptPublicValues([wonHandle, scoreHandle])`. The KMS returns the plaintext values and a signed proof.
2. Anyone can submit them with `claim(won, score, proof)`.
3. The contract checks them against the stored ciphertexts:

```solidity
bytes32[] memory cts = new bytes32[](2);
cts[0] = FHE.toBytes32(g.encWon);
cts[1] = FHE.toBytes32(g.encScore);
FHE.checkSignatures(cts, abi.encode(won, score), decryptionProof);   // reverts on any forgery
```

Only then are points and stats written in plaintext. A forged win or an inflated score reverts, and the tests check both cases.

### FHE functions used

| Function | Used for |
|---|---|
| `FHE.randEbool` | encrypted random bits for the word draw |
| `FHE.select` | the word draw tournament; points per letter |
| `FHE.asEuint8/16/32` | encrypting constants; casting `ebool` to an integer to pack bits |
| `FHE.shr`, `FHE.shl`, `FHE.and`, `FHE.or` | unpacking letters, building the letter set, packing feedback bits |
| `FHE.eq`, `FHE.ne`, `FHE.not` | green, yellow and win checks |
| `FHE.add` | the running score |
| `FHE.fromExternal` | verifying encrypted guesses from the browser |
| `FHE.allowThis`, `FHE.allow` | the access control above |
| `FHE.makePubliclyDecryptable`, `FHE.checkSignatures`, `FHE.toBytes32` | revealing and verifying results |

**Zama SDK in the frontend** ([`frontend/src/lib/game.ts`](frontend/src/lib/game.ts)): `sdk.encrypt` for guesses, `sdk.decryption.decryptValues` for your own colours and the classic answer, and `sdk.decryption.decryptPublicValues` for results and the daily reveal.

---

## Architecture

```
contracts/                 Hardhat + @fhevm/solidity 0.11.1
  contracts/TweetRush.sol        the game: draw, guess, finish, claim, leaderboard
  contracts/TweetRushNames.sol   public username registry (no FHE needed)
  contracts/WordList.sol         generated: daily and classic pools of 256 words each, with no overlap
  test/                          24 tests using the @fhevm/hardhat-plugin
frontend/                  Vite + React + viem + @zama-fhe/sdk
  src/lib/game.ts                contract calls, encryption, decryption, retries
  src/hooks/useGame.ts           the play loop
  src/pages/                     Home, Daily, Classic map and levels, Leaderboard
```

**Wallets:**
- **Quick play:** an in-browser wallet you fund once from MetaMask. Every guess is signed automatically, with no popups.
- **MetaMask:** play straight from your own wallet.

---

## Run it

**Requirements:** Node 20+, and Sepolia ETH for playing or deploying.

### 1. Contracts: test

```bash
cd contracts
npm install
npm test            # 24 tests: feedback rules, randomness, ACL, proofs, scoring, usernames
```

### 2. Contracts: deploy to Sepolia (optional)

The contracts below are already live, so you only need this to deploy your own copy.

```bash
npx hardhat vars set MNEMONIC                  # or PRIVATE_KEY
npx hardhat vars set ALCHEMY_API_KEY_SEPOLIA   # or INFURA_API_KEY
npx hardhat deploy --network sepolia --tags TweetRushNames
npx hardhat deploy --network sepolia --tags TweetRush
npx hardhat --network sepolia tweetrush:status
```

### 3. Frontend

```bash
cd frontend
npm install
npm run sync        # copies the contract addresses and ABIs from ../contracts/deployments
npm run dev         # http://localhost:5173
```

The repo already contains the generated addresses for the live deployment, so `npm run sync` is only needed after a redeploy. You can set `VITE_SEPOLIA_RPC` to use your own RPC; otherwise a public endpoint is used.

**To play:**
1. Open the app and choose **Quick play** or **MetaMask**.
2. If you chose Quick play, fund the game wallet with 0.05 Sepolia ETH.
3. Pick a username, then start the Daily or Classic level 1.

Times measured on Sepolia: a guess takes about 25 s end to end (encrypt, send, compute and decrypt), and drawing a word takes about 10 s.

---

## Deployed contracts

Ethereum Sepolia (chain ID 11155111):

| Contract | Address |
|---|---|
| TweetRush | [`0x4CdB952A366B8d01484Ac806a81a29Dc564Aa079`](https://sepolia.etherscan.io/address/0x4CdB952A366B8d01484Ac806a81a29Dc564Aa079) |
| TweetRushNames | [`0x9217b2E5dAF2bf357F40b5416d4aadE724287bC6`](https://sepolia.etherscan.io/address/0x9217b2E5dAF2bf357F40b5416d4aadE724287bC6) |

## Known limitations

- **Any 5 letters are accepted as a guess.** The dictionary check is turned off for now.
- **Repeated letters:** if a guess repeats a letter, every copy that's in the wrong spot shows yellow, even when the word has that letter only once.
- **One person can play from several wallets.** There's no protection against that yet.

---

## Links

- **Live app:** _add the deployed URL here_
- **Demo video:** _add the video link here_
- **Pull request:** [#1](https://github.com/manoahLinks/Tweet_rush/pull/1)

Built with [Zama FHEVM](https://docs.zama.org/protocol).
