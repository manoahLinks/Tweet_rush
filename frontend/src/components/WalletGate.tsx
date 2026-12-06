import type { ReactNode } from "react";
import { FUND_AMOUNT } from "../lib/fund";
import { useSession } from "../lib/session";
import { hasBrowserWallet } from "../lib/wallet";

/** The wallet choice, shown wherever a page needs a player. */
export function WalletChoice() {
  const { pickQuick, pickMetaMask } = useSession();
  return (
    <section className="panel">
      <h2>How do you want to play?</h2>
      <div className="choices">
        <button className="choice" onClick={pickQuick}>
          <strong>Quick play</strong>
          <span>
            No popups. A game wallet is created in this browser; top it up once with test ETH. The leaderboard shows the
            game wallet's address.
          </span>
        </button>
        <button className="choice" onClick={pickMetaMask} disabled={!hasBrowserWallet()}>
          <strong>Connect MetaMask</strong>
          <span>
            {hasBrowserWallet()
              ? "Your own address on the leaderboard. You confirm each guess in MetaMask, so play is slower."
              : "No browser wallet found in this browser."}
          </span>
        </button>
      </div>
    </section>
  );
}

function FundPanel() {
  const { mode, address, fund, refresh, flash } = useSession();
  return (
    <section className="panel">
      {mode === "metamask" ? (
        <>
          <h2>Your MetaMask account needs Sepolia ETH</h2>
          <p>
            Each guess is a transaction on the Sepolia test network. Get free test ETH from a Sepolia faucet for this
            address, then check again.
          </p>
        </>
      ) : (
        <>
          <h2>Fund your game wallet</h2>
          <p>
            Each guess is an encrypted transaction. Your game wallet lives in this browser, so you won't see a wallet
            popup per guess. It needs a little Sepolia test ETH first.
          </p>
        </>
      )}
      <code className="address">{address}</code>
      <div className="panel__actions">
        {mode === "quick" && hasBrowserWallet() && (
          <button className="btn btn--primary" onClick={fund}>
            Send {FUND_AMOUNT} ETH from my wallet
          </button>
        )}
        <button
          className="btn"
          onClick={async () => {
            await navigator.clipboard.writeText(address);
            flash("Address copied");
          }}
        >
          Copy address
        </button>
        <button className="btn btn--quiet" onClick={() => void refresh()}>
          Check again
        </button>
      </div>
    </section>
  );
}

/** Renders its children only once there is a funded player. */
export function WalletGate({ children }: { children: ReactNode }) {
  const { status, funded, balance } = useSession();
  if (status === "loading" || (status === "ready" && balance === null)) {
    return <p className="page__note">Reading the contract on Sepolia.</p>;
  }
  if (status === "none") return <WalletChoice />;
  if (!funded) return <FundPanel />;
  return <>{children}</>;
}
