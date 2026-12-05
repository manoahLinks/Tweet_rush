# tweet_rush

A daily Wordle where nobody, not even the developers, can peek at the secret word.
The word is picked and checked with Fully Homomorphic Encryption on the Zama Protocol (FHEVM).

## Layout

| Folder | What's in it |
|---|---|
| `contracts/` | Hardhat + FHEVM Solidity contracts, tests and deploy scripts |
| `frontend/` | Web app (React + viem + `@zama-fhe/sdk`) |

## Contracts

```bash
cd contracts
npm install
npm test
```
