import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fundFromBrowserWallet, MIN_PLAY_BALANCE } from "./fund";
import { readBalance, readStats, type Stats } from "./game";
import { readName } from "./names";
import { chooseQuickPlay, connectMetaMask, restoreWallet, wallet, type WalletMode } from "./wallet";

const skipKey = (address: string) => `tweetrush.nameSkipped.${address.toLowerCase()}`;

/** Who is playing: shared by every page through the layout. */
interface Session {
  /** loading: restoring an earlier choice; none: the player must pick a wallet; ready: playing. */
  status: "loading" | "none" | "ready";
  mode: WalletMode | null;
  address: string;
  balance: bigint | null;
  stats: Stats | null;
  /** The player's username: null while loading, "" if they have none yet. */
  name: string | null;
  /** True once the player has picked a name or chosen to skip the step. */
  namePromptDone: boolean;
  skipName: () => void;
  funded: boolean;
  /** Points earned in the game being played, not yet added to the on-chain total (that happens when it ends). */
  pending: number;
  setPending: (points: number) => void;
  toast: string | null;
  flash: (text: string) => void;
  refresh: () => Promise<void>;
  pickQuick: () => Promise<void>;
  pickMetaMask: () => Promise<void>;
  fund: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Session["status"]>("loading");
  const [mode, setMode] = useState<WalletMode | null>(null);
  const [address, setAddress] = useState("");
  const [balance, setBalance] = useState<bigint | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flash = useCallback((text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const refresh = useCallback(async () => {
    const [b, s, n] = await Promise.all([readBalance(), readStats(), readName(wallet().address)]);
    setBalance(b);
    setStats(s);
    setName(n);
  }, []);

  const activate = useCallback(
    async (w: { mode: WalletMode; address: string }) => {
      setMode(w.mode);
      setAddress(w.address);
      setSkipped(localStorage.getItem(skipKey(w.address)) === "1");
      setStatus("ready");
      await refresh();
    },
    [refresh],
  );

  useEffect(() => {
    void (async () => {
      try {
        const w = await restoreWallet();
        if (w) await activate(w);
        else setStatus("none");
      } catch {
        setStatus("none");
      }
    })();
  }, [activate]);

  const pickQuick = useCallback(() => activate(chooseQuickPlay()), [activate]);

  const pickMetaMask = useCallback(async () => {
    try {
      await activate(await connectMetaMask());
    } catch (e) {
      flash(e instanceof Error ? e.message.split("\n")[0] : "Connection cancelled");
    }
  }, [activate, flash]);

  const fund = useCallback(async () => {
    try {
      flash("Confirm the transfer in your wallet");
      await fundFromBrowserWallet();
      await refresh();
      flash("Game wallet funded");
    } catch (e) {
      flash(e instanceof Error ? e.message.split("\n")[0] : "Transfer cancelled");
    }
  }, [flash, refresh]);

  const skipName = useCallback(() => {
    localStorage.setItem(skipKey(address), "1");
    setSkipped(true);
  }, [address]);

  const value = useMemo<Session>(
    () => ({
      status,
      mode,
      address,
      balance,
      stats,
      name,
      namePromptDone: skipped || !!name,
      skipName,
      funded: balance !== null && balance >= MIN_PLAY_BALANCE,
      pending,
      setPending,
      toast,
      flash,
      refresh,
      pickQuick,
      pickMetaMask,
      fund,
    }),
    [
      status,
      mode,
      address,
      balance,
      stats,
      name,
      skipped,
      skipName,
      pending,
      toast,
      flash,
      refresh,
      pickQuick,
      pickMetaMask,
      fund,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

export const totalPoints = (s: Stats | null) => (s ? s.dailyPoints + s.classicPoints : 0);
export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
