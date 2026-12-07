import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";

/** Sepolia RPC. Set VITE_SEPOLIA_RPC (e.g. an Alchemy URL) for better reliability than the public node. */
export const RPC_URL: string = import.meta.env.VITE_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";

export const chain = sepolia;
export const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

export const explorerTx = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;
export const explorerAddress = (address: string) => `https://sepolia.etherscan.io/address/${address}`;
