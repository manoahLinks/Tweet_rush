import { createWalletClient, custom, parseEther } from "viem";
import { getBurner } from "./burner";
import { chain, publicClient } from "./chain";

export const FUND_AMOUNT = "0.05";
/** Enough for a guess even when Sepolia gas spikes. */
export const MIN_PLAY_BALANCE = parseEther("0.01");

/** Sends test ETH from the player's own browser wallet (MetaMask etc.) to their game wallet. */
export async function fundFromBrowserWallet(amountEth = FUND_AMOUNT) {
  if (!window.ethereum) throw new Error("No browser wallet found. Send Sepolia ETH to your game wallet address instead.");
  const wallet = createWalletClient({ chain, transport: custom(window.ethereum) });
  const [from] = await wallet.requestAddresses();
  if ((await wallet.getChainId()) !== chain.id) await wallet.switchChain({ id: chain.id });
  const hash = await wallet.sendTransaction({
    account: from,
    to: getBurner().account.address,
    value: parseEther(amountEth),
    chain,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
