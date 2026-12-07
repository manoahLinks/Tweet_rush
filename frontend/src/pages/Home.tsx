import { CalendarDays, Map, Trophy } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog } from "../components/Dialog";
import { HowToPlay } from "../components/HowToPlay";
import { NameForm } from "../components/NameForm";
import { WalletChoice } from "../components/WalletGate";
import { LAUNCH_DAY } from "../lib/config";
import {
  pointsFor,
  readClassicLevels,
  readCurrentDay,
  readDay,
  readGame,
  readStandings,
  type GameState,
  type LevelSummary,
} from "../lib/game";
import { shortAddress, totalPoints, useSession } from "../lib/session";
import { MAX_GUESSES } from "../lib/word";

const PREVIEW = [
  { ch: "p", mark: "green" },
  { ch: "e", mark: "miss" },
  { ch: "e", mark: "yellow" },
  { ch: "k", mark: "miss" },
  { ch: "s", mark: "green" },
] as const;

export function HomePage() {
  const { status, address, stats, name } = useSession();
  const [helpOpen, setHelpOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [day, setDay] = useState<bigint | null>(null);
  const [dayReady, setDayReady] = useState<boolean | null>(null);
  const [daily, setDaily] = useState<GameState | null>(null);
  const [levels, setLevels] = useState<LevelSummary[] | null>(null);
  const [rank, setRank] = useState<{ place: number; of: number } | null>(null);

  useEffect(() => {
    void (async () => {
      const d = await readCurrentDay();
      setDay(d);
      setDayReady((await readDay(d)).ready);
    })();
  }, []);

  useEffect(() => {
    if (status !== "ready" || day === null) return;
    void readGame({ mode: "daily", day }).then(setDaily);
    void readClassicLevels().then(setLevels);
    void readStandings().then((all) => {
      const sorted = all.filter((s) => s.dailyPlayed + s.classicPlayed > 0).sort((a, b) => b.total - a.total);
      const i = sorted.findIndex((s) => s.player.toLowerCase() === address.toLowerCase());
      setRank(i >= 0 ? { place: i + 1, of: sorted.length } : null);
    });
  }, [status, day, address]);

  const dailyLabel = day !== null ? `Daily ${(day - LAUNCH_DAY + 1n).toString()}` : "Daily";
  const dailyLine = !dayReady
    ? "Today's word is waiting to be drawn."
    : !daily || daily.guessCount === 0
      ? "Not played yet. Same word for everyone."
      : daily.claimed
        ? daily.won
          ? `Solved in ${daily.guessCount}, +${pointsFor("daily", daily.guessCount, true, daily.score).total} points.`
          : `Out of guesses, +${pointsFor("daily", daily.guessCount, false, daily.score).total} points.`
        : `In progress, ${daily.guessCount} of ${MAX_GUESSES} guesses.`;
  const dailyCta = daily?.claimed ? "See today's board" : daily && daily.guessCount > 0 ? "Continue" : "Play daily";

  const open = levels?.find((l) => !l.finished);
  const solved = levels?.filter((l) => l.won).length ?? 0;
  const classicCta = open ? `Continue level ${Number(open.id) + 1}` : levels?.length ? "Open the map" : "Start level 1";
  const classicTo = open ? `/classic/${Number(open.id) + 1}` : "/classic";

  return (
    <div className="home">
      <section className="hero">
        <h1 className="hero__title">
          Nobody can peek at the word<span aria-hidden="true">.</span>
        </h1>
        <p className="hero__line">Not other players, not block explorers, not even us.</p>
        <p className="hero__sub">
          Every secret word is drawn and checked under fully homomorphic encryption on Sepolia. Your guesses stay
          encrypted, and only you can read your colours.
        </p>
        <div className="panel__actions">
          <button className="btn" onClick={() => setHelpOpen(true)}>
            How to play
          </button>
        </div>

        {status === "none" && <WalletChoice />}
        {status === "ready" && (
          <div className="profile">
            <p className="profile__name">
              {name === null ? <span className="skeleton skeleton--text" /> : name || shortAddress(address)}
              {name !== null && (
                <button className="btn btn--quiet btn--small" onClick={() => setNameOpen(true)}>
                  {name ? "Change username" : "Pick a username"}
                </button>
              )}
            </p>
            <p className="profile__pts">
              {stats === null ? <span className="skeleton skeleton--num" /> : <strong>{totalPoints(stats)}</strong>} points
            </p>
            {rank && <p className="muted small">Ranked {rank.place} of {rank.of}.</p>}
          </div>
        )}
      </section>

      <section className="cards" aria-label="Game modes">
        <article className="card card--daily">
          <h2>
            <CalendarDays size={22} aria-hidden="true" /> {dailyLabel}
          </h2>
          <p className="card__note">Points count double</p>
          <div className="preview" aria-hidden="true">
            {PREVIEW.map((t, i) => (
              <span key={i} className={`tile tile--${t.mark} tile--flip`} style={{ animationDelay: `${300 + i * 140}ms` }}>
                {t.ch}
              </span>
            ))}
          </div>
          <p className="card__line">{status === "ready" ? dailyLine : "One word for everyone, new each day."}</p>
          <Link className="btn btn--primary btn--wide" to={daily?.claimed ? "/leaderboard" : "/daily"}>
            {status === "ready" ? dailyCta : "Play daily"}
          </Link>
        </article>

        <div className="cards__pair">
          <article className="card">
            <h2>
              <Map size={22} aria-hidden="true" /> Classic
            </h2>
            <p className="card__big">
              {levels ? levels.length : status === "ready" ? <span className="skeleton skeleton--num" /> : "–"}
            </p>
            <p className="card__line">
              {levels?.length ? `levels played, ${solved} solved` : "A run of levels, each with its own word."}
            </p>
            <Link className="btn btn--wide" to={classicTo}>
              {status === "ready" ? classicCta : "Open the map"}
            </Link>
          </article>
          <article className="card">
            <h2>
              <Trophy size={22} aria-hidden="true" /> Leaderboard
            </h2>
            <p className="card__big">{rank ? `#${rank.place}` : "–"}</p>
            <p className="card__line">{rank ? `your rank of ${rank.of} players` : "Points from every green and yellow."}</p>
            <Link className="btn btn--wide" to="/leaderboard">
              See rankings
            </Link>
          </article>
        </div>
      </section>

      <HowToPlay open={helpOpen} onClose={() => setHelpOpen(false)} />
      <Dialog open={nameOpen} onClose={() => setNameOpen(false)} title={name ? "Change username" : "Pick a username"}>
        <section>
          <p className="muted">Other players see this on the leaderboard instead of your wallet address.</p>
          {nameOpen && <NameForm onDone={() => setNameOpen(false)} />}
        </section>
      </Dialog>
    </div>
  );
}
