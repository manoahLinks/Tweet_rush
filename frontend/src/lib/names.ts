import { NAMES_ABI, NAMES_ADDRESS } from "../generated/tweetRush";
import { publicClient } from "./chain";
import { wallet } from "./wallet";

/** Usernames live in the TweetRushNames contract: public, unique, one per address. */
export const NAME_RULE = /^[a-z0-9_]{3,16}$/;
export const NAME_HINT = "3 to 16 characters: letters, numbers and underscores.";

export const normalizeName = (raw: string) => raw.trim().toLowerCase();

export async function readName(address: string): Promise<string> {
  return publicClient.readContract({
    address: NAMES_ADDRESS,
    abi: NAMES_ABI,
    functionName: "nameOf",
    args: [address as `0x${string}`],
  });
}

/** Names for many addresses at once; "" for players without one. */
export async function readNames(addresses: string[]): Promise<Record<string, string>> {
  if (addresses.length === 0) return {};
  const names = await publicClient.readContract({
    address: NAMES_ADDRESS,
    abi: NAMES_ABI,
    functionName: "namesOf",
    args: [addresses as `0x${string}`[]],
  });
  return Object.fromEntries(addresses.map((a, i) => [a.toLowerCase(), names[i]]));
}

/** null = free; otherwise the address holding it. */
export async function nameOwner(name: string): Promise<string | null> {
  const owner = await publicClient.readContract({
    address: NAMES_ADDRESS,
    abi: NAMES_ABI,
    functionName: "ownerOf",
    args: [name],
  });
  return /^0x0+$/.test(owner) ? null : owner;
}

export async function claimName(name: string) {
  const client = wallet().client;
  const hash = await client.writeContract({
    account: client.account!,
    chain: client.chain,
    address: NAMES_ADDRESS,
    abi: NAMES_ABI,
    functionName: "setName",
    args: [name],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`setName reverted (${hash})`);
}
