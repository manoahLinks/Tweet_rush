import { useEffect, useId, useState } from "react";
import { claimName, nameOwner, NAME_HINT, NAME_RULE, normalizeName } from "../lib/names";
import { useSession } from "../lib/session";

type Check = "empty" | "invalid" | "checking" | "taken" | "yours" | "free";

const MESSAGE: Record<Check, string> = {
  empty: NAME_HINT,
  invalid: NAME_HINT,
  checking: "Checking…",
  taken: "Someone already has this name.",
  yours: "That's already your name.",
  free: "Available.",
};

/** Pick or change a username. `onDone` runs after the name is saved on-chain. */
export function NameForm({ onDone, submitLabel = "Save username" }: { onDone?: () => void; submitLabel?: string }) {
  const { address, name: current, mode, refresh, flash } = useSession();
  const id = useId();
  const [raw, setRaw] = useState(current ?? "");
  const [checkFor, setCheckFor] = useState<{ name: string; result: Check } | null>(null);
  const [saving, setSaving] = useState(false);
  const name = normalizeName(raw);

  const check: Check = !name
    ? "empty"
    : !NAME_RULE.test(name)
      ? "invalid"
      : name === current
        ? "yours"
        : checkFor?.name === name
          ? checkFor.result
          : "checking";

  // Ask the contract whether the name is free, once typing pauses.
  useEffect(() => {
    if (!NAME_RULE.test(name) || name === current) return;
    const t = setTimeout(async () => {
      try {
        const owner = await nameOwner(name);
        setCheckFor({
          name,
          result: !owner ? "free" : owner.toLowerCase() === address.toLowerCase() ? "yours" : "taken",
        });
      } catch {
        /* leave it "checking"; the contract checks again on save */
      }
    }, 350);
    return () => clearTimeout(t);
  }, [name, current, address]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (check !== "free") return;
    setSaving(true);
    try {
      if (mode === "metamask") flash("Confirm the username in MetaMask");
      await claimName(name);
      await refresh();
      flash(`You're ${name} now`);
      onDone?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      flash(/NameTaken/.test(msg) ? "Someone just took that name" : `Not saved: ${msg.split("\n")[0]}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="nameform" onSubmit={save}>
      <label htmlFor={id}>Username</label>
      <div className="nameform__row">
        <input
          id={id}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          maxLength={16}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="e.g. word_hunter"
          aria-describedby={`${id}-hint`}
          aria-invalid={check === "invalid" || check === "taken"}
          disabled={saving}
        />
        <button className="btn btn--primary" type="submit" disabled={check !== "free" || saving}>
          {saving ? "Saving" : submitLabel}
        </button>
      </div>
      <p id={`${id}-hint`} className={`nameform__hint nameform__hint--${check}`} aria-live="polite">
        {saving ? "Writing your name on-chain. This takes a few seconds." : MESSAGE[check]}
      </p>
    </form>
  );
}
