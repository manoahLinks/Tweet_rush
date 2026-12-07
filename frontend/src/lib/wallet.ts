import type { ZamaSDK } from "@zama-fhe/sdk";
import { createWalletClient, custom, type Address, type EIP1193Provider, type WalletClient } from "viem";
import { getBurner } from "./burner";
import { chain } from "./chain";
import { makeSdk } from "./zama";

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

/** quick = game wallet in this browser (no popups); metamask = the player's own wallet (a popup per guess). */
export type WalletMode = "quick" | "metamask";

export interface ActiveWallet {
  mode: WalletMode;
  address: Address;
  client: WalletClient;
  sdk: ZamaSDK;
}

const MODE_KEY = "tweetrush.walletMode";
let active: ActiveWallet | null = null;

export const hasBrowserWallet = () => typeof window !== "undefined" && !!window.ethereum;

export function wallet(): ActiveWallet {
  if (!active) throw new Error("No wallet selected");
  return active;
}

function activateQuick(): ActiveWallet {
  const { account, client } = getBurner();
  active = { mode: "quick", address: account.address, client, sdk: makeSdk(client) };
  return active;
}

function activateMetaMask(address: Address): ActiveWallet {
  const ethereum = window.ethereum!;
  const client = createWalletClient({ account: address, chain, transport: custom(ethereum) });
  active = { mode: "metamask", address, client, sdk: makeSdk(client, ethereum) };
  // Switching account or network in MetaMask means a different player: start fresh.
  const reload = () => window.location.reload();
  (ethereum as unknown as { on?: (e: string, f: () => void) => void }).on?.("accountsChanged", reload);
  (ethereum as unknown as { on?: (e: string, f: () => void) => void }).on?.("chainChanged", reload);
  return active;
}

async function ensureSepolia(ethereum: EIP1193Provider) {
  const probe = createWalletClient({ chain, transport: custom(ethereum) });
  if ((await probe.getChainId()) === chain.id) return;
  try {
    await probe.switchChain({ id: chain.id });
  } catch {
    await probe.addChain({ chain });
    await probe.switchChain({ id: chain.id });
  }
}

/** Restores the wallet chosen on an earlier visit, without any popup. Returns null if the player must choose. */
export async function restoreWallet(): Promise<ActiveWallet | null> {
  const mode = localStorage.getItem(MODE_KEY) as WalletMode | null;
  if (mode === "quick") return activateQuick();
  if (mode === "metamask" && window.ethereum) {
    const probe = createWalletClient({ chain, transport: custom(window.ethereum) });
    const [address] = await probe.getAddresses(); // eth_accounts: no popup
    if (address && (await probe.getChainId()) === chain.id) return activateMetaMask(address);
  }
  return null;
}

export function chooseQuickPlay(): ActiveWallet {
  localStorage.setItem(MODE_KEY, "quick");
  return activateQuick();
}

export async function connectMetaMask(): Promise<ActiveWallet> {
  if (!window.ethereum) throw new Error("No browser wallet found. Install MetaMask, or use quick play.");
  const probe = createWalletClient({ chain, transport: custom(window.ethereum) });
  const [address] = await probe.requestAddresses();
  await ensureSepolia(window.ethereum);
  localStorage.setItem(MODE_KEY, "metamask");
  return activateMetaMask(address);
}

/** Forget the choice and reload, so the player picks again. The game wallet's key is kept. */
export function switchWallet() {
  localStorage.removeItem(MODE_KEY);
  window.location.reload();
}
