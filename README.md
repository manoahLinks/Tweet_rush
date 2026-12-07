# TweetRush

**A Wordle where nobody can see the secret word: not other players, not block explorers, not even us.**

TweetRush runs on Ethereum Sepolia using the [Zama Protocol (FHEVM)](https://docs.zama.org/protocol). The word is drawn on-chain while encrypted. Your guesses stay encrypted, and the colours are worked out on encrypted data, so only you can read them.

[Play it](#links) · [Demo video](#links) · [Contracts](#deployed-contracts)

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
