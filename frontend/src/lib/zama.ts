import { ZamaSDK, indexedDBStorage } from "@zama-fhe/sdk";
import { sepolia } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import type { EIP1193Provider, WalletClient } from "viem";
import { publicClient } from "./chain";

/** One SDK per wallet. The wallet signs the decryption permit (silently for the game wallet, one popup for MetaMask). */
export function makeSdk(walletClient: WalletClient, ethereum?: EIP1193Provider) {
  return new ZamaSDK(
    createConfig({
      chains: [sepolia],
      publicClient,
      walletClient,
      ethereum,
      storage: indexedDBStorage,
      relayers: { [sepolia.id]: web({ timeout: 5 * 60_000 }) },
    }),
  );
}
