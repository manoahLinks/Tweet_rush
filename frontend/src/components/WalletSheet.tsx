import { formatEther } from "viem";
import { explorerAddress } from "../lib/chain";
import { FUND_AMOUNT } from "../lib/fund";
import { contractAddress } from "../lib/game";
import { totalPoints, useSession } from "../lib/session";
import { hasBrowserWallet, switchWallet } from "../lib/wallet";
import { Dialog } from "./Dialog";
import { NameForm } from "./NameForm";

export function WalletSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { mode, address, balance, stats, fund } = useSession();
  return (
    <Dialog open={open} onClose={onClose} title="Your wallet">
      {stats && (
        <section className="mine">
          <p className="mine__total">
            <strong>{totalPoints(stats)}</strong> points
          </p>
          <p className="muted small">
            Daily {stats.dailyPoints} ({stats.dailyWins} of {stats.dailyPlayed} won). Classic {stats.classicPoints} (
            {stats.classicWins} of {stats.classicPlayed} won).
          </p>
        </section>
      )}
      <section>
        <h3>Username</h3>
        {open && <NameForm />}
      </section>
      <section>
        <h3>{mode === "metamask" ? "Playing with MetaMask" : "Playing with your game wallet"}</h3>
        <p className="muted">
          {mode === "metamask"
            ? "You confirm each guess in MetaMask."
            : "Lives in this browser and pays for your guesses, so there are no popups."}{" "}
          Balance: {balance === null ? "…" : `${Number(formatEther(balance)).toFixed(4)} Sepolia ETH`}
        </p>
        <code className="address">{address}</code>
        <div className="sheet__actions">
          {mode === "quick" && hasBrowserWallet() && (
            <button className="btn" onClick={fund}>
              Top up {FUND_AMOUNT} ETH
            </button>
          )}
          {mode && (
            <button className="btn btn--quiet" onClick={switchWallet}>
              {mode === "metamask" ? "Switch to quick play" : "Switch to MetaMask"}
            </button>
          )}
        </div>
        <p className="muted small">Each wallet is a separate player with its own games and points.</p>
      </section>
      <section>
        <a href={explorerAddress(contractAddress)} target="_blank" rel="noreferrer">
          Read the contract on Etherscan
        </a>
      </section>
    </Dialog>
  );
}
