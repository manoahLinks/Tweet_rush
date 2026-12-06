import { createWalletClient, http, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { chain, RPC_URL } from "./chain";

// The "quick play" game wallet: lives in this browser, so guesses never need a popup.
// It only ever holds a little Sepolia test ETH. Created on first use.
const STORAGE_KEY = "tweetrush.burnerKey";

function loadKey(): Hex {
  const existing = localStorage.getItem(STORAGE_KEY) as Hex | null;
  if (existing) return existing;
  const key = generatePrivateKey();
  localStorage.setItem(STORAGE_KEY, key);
  return key;
}

let burner: { account: ReturnType<typeof privateKeyToAccount>; client: ReturnType<typeof makeClient> } | null = null;

function makeClient(account: ReturnType<typeof privateKeyToAccount>) {
  return createWalletClient({ account, chain, transport: http(RPC_URL) });
}

export function getBurner() {
  if (!burner) {
    const account = privateKeyToAccount(loadKey());
    burner = { account, client: makeClient(account) };
  }
  return burner;
}
