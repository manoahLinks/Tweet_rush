import { useCallback, useEffect, useState } from "react";
import type { BoardRow } from "../components/Board";
import { useSession } from "../lib/session";
import { MAX_GUESSES } from "../lib/word";

/** Every row scrambles while the contract draws a word. */
export const DRAWING_ROWS: BoardRow[] = Array.from({ length: MAX_GUESSES }, () => ({
  word: "",
  pending: true,
  label: "secret word being drawn",
}));

/** Runs a draw transaction with a seconds counter and a status line. */
export function useDraw() {
  const { mode, flash, refresh } = useSession();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!startedAt) return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => clearInterval(id);
  }, [startedAt]);

  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | null> => {
      setElapsed(0);
      setStartedAt(Date.now());
      try {
        return await fn();
      } catch (e) {
        flash(`Draw stopped: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        return null;
      } finally {
        setStartedAt(null);
        void refresh();
      }
    },
    [flash, refresh],
  );

  return {
    drawing: startedAt !== null,
    elapsed,
    status:
      mode === "metamask"
        ? "Confirm in MetaMask, then the contract draws a word nobody can read"
        : "The contract is drawing a word nobody can read",
    run,
  };
}
