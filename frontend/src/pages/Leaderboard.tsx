import { useEffect, useState } from "react";
import { PageHead } from "../components/GameScreen";
import { useCountdown } from "../hooks/useCountdown";
import {
  readCurrentDay,
  readDay,
  readDayLength,
  readRevealedWord,
  readStandings,
  readWinners,
  revealWord,
  type DayState,
  type Standing,
  type Winner,
} from "../lib/game";
import { readNames } from "../lib/names";
import { shortAddress, useSession } from "../lib/session";

type Tab = "today" | "total" | "daily" | "classic";
const TABS: { id: Tab; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "total", label: "All time" },
  { id: "daily", label: "Daily" },
  { id: "classic", label: "Classic" },
];

const score = (s: Standing, tab: Tab) => (tab === "daily" ? s.dailyPoints : tab === "classic" ? s.classicPoints : s.total);
const played = (s: Standing, tab: Tab) =>
  tab === "daily" ? s.dailyPlayed : tab === "classic" ? s.classicPlayed : s.dailyPlayed + s.classicPlayed;
const detail = (s: Standing, tab: Tab) =>
  tab === "daily"
    ? `${s.dailyWins} of ${s.dailyPlayed} won`
    : tab === "classic"
      ? `${s.classicWins} of ${s.classicPlayed} won`
      : `${s.dailyPoints} daily, ${s.classicPoints} classic`;

export function LeaderboardPage() {
  const { status, address, name: myName } = useSession();
  const me = address.toLowerCase();
  const [tab, setTab] = useState<Tab>("today");
  const [day, setDay] = useState<bigint | null>(null);
  const [dayLength, setDayLength] = useState(86_400n);
  const [today, setToday] = useState<DayState | null>(null);
  const [winners, setWinners] = useState<Winner[] | null>(null);
  const [standings, setStandings] = useState<Standing[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [yesterday, setYesterday] = useState<{ state: DayState; word?: string } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const countdown = useCountdown(day, dayLength);

  useEffect(() => {
    void (async () => {
      const [d, len] = await Promise.all([readCurrentDay(), readDayLength()]);
      setDay(d);
      setDayLength(len);
      void readDay(d).then(setToday);
      // Everyone who has ever claimed a result is in the standings, so their names cover today's winners too.
      void readWinners(d).then(setWinners);
      void readStandings().then(async (all) => {
        setStandings(all);
        setNames(await readNames(all.map((s) => s.player)));
      });
      const state = await readDay(d - 1n);
      setYesterday({ state });
      if (state.revealed && status === "ready") {
        try {
          setYesterday({ state, word: await readRevealedWord(d - 1n) });
        } catch {
          /* leave it sealed in the UI */
        }
      }
    })();
  }, [status]);

  const doReveal = async () => {
    if (!yesterday || day === null) return;
    setRevealing(true);
    setRevealError(null);
    try {
      const word = await revealWord(day - 1n, yesterday.state.revealed);
      setYesterday({ state: { ...yesterday.state, revealed: true }, word });
    } catch (e) {
      setRevealError(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setRevealing(false);
    }
  };

  const ranked = (standings ?? []).filter((s) => played(s, tab) > 0).sort((a, b) => score(b, tab) - score(a, tab));
  const who = (p: string, detailText?: string) => {
    const mine = p.toLowerCase() === me;
    const named = (mine ? myName : null) || names[p.toLowerCase()];
    const label = named || shortAddress(p);
    return (
      <span className="who">
        <span className="avatar" style={{ background: avatarColor(p) }} aria-hidden="true">
          {(named || p.slice(2)).slice(0, 2).toUpperCase()}
        </span>
        <span className="who__text">
          <span className="who__name">
            {label}
            {mine && <em className="you-tag">you</em>}
          </span>
          {detailText && <small>{detailText}</small>}
        </span>
      </span>
    );
  };

  return (
    <>
      <PageHead back="/" title="Leaderboard" sub="Every result is verified on-chain" />
      <div className="board-page">
        <div className="tabs" role="tablist" aria-label="Leaderboard">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={`tabs__tab${tab === t.id ? " is-on" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "today" ? (
          winners === null ? (
            <p className="muted">Loading winners.</p>
          ) : winners.length === 0 ? (
            <p className="muted">
              {today?.ready ? "Nobody has solved today's word yet." : "Today's word hasn't been drawn yet."}
            </p>
          ) : (
            <ol className="leaderboard">
              {winners.map((w) => (
                <li key={w.player} className={w.player.toLowerCase() === me ? "you" : ""}>
                  {who(w.player)}
                  <span className="leaderboard__score">
                    {w.guesses}
                    <small>{w.guesses === 1 ? "guess" : "guesses"}</small>
                  </span>
                </li>
              ))}
            </ol>
          )
        ) : standings === null ? (
          <p className="muted">Loading the leaderboard.</p>
        ) : ranked.length === 0 ? (
          <p className="muted">No results recorded yet.</p>
        ) : (
          <ol className="leaderboard">
            {ranked.map((s) => (
              <li key={s.player} className={s.player.toLowerCase() === me ? "you" : ""}>
                {who(s.player, detail(s, tab))}
                <span className="leaderboard__score">
                  {score(s, tab)}
                  <small>pts</small>
                </span>
              </li>
            ))}
          </ol>
        )}
        <p className="muted small">
          {tab === "today"
            ? `Fewer guesses ranks higher. Next daily word in ${countdown}.`
            : "2 points per green and 1 per yellow on every guess, plus a solve bonus of 10 × (7 − n). Daily counts double."}
        </p>

        <section className="yesterday">
          <h2>Yesterday's word</h2>
          {!yesterday ? (
            <p className="muted">Loading.</p>
          ) : !yesterday.state.ready ? (
            <p className="muted">There was no puzzle yesterday.</p>
          ) : yesterday.word ? (
            <p className="revealed-word" aria-label={`Yesterday's word was ${yesterday.word}`}>
              {yesterday.word.split("").map((c, i) => (
                <span key={i}>{c}</span>
              ))}
            </p>
          ) : (
            <>
              <p className="muted">It's still sealed. Anyone can open it now that the day is over.</p>
              <button className="btn" onClick={doReveal} disabled={revealing || status !== "ready"}>
                {revealing ? "Opening the seal" : "Reveal yesterday's word"}
              </button>
              {revealError && <p className="error">{revealError}</p>}
            </>
          )}
        </section>
      </div>
    </>
  );
}

const AVATAR_COLORS = ["#2fa37a", "#c8794a", "#5b7fd1", "#b5578f", "#3d9bb0", "#8a6fd1", "#c4a23a"];

/** A stable colour per address, so a player looks the same everywhere. */
function avatarColor(address: string) {
  let h = 0;
  for (const c of address.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
