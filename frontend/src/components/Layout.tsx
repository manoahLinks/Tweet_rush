import { CalendarDays, CircleHelp, House, Map, Trophy, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { formatEther } from "viem";
import { totalPoints, useSession } from "../lib/session";
import { setSoundEnabled, useSoundEnabled } from "../lib/sound";
import { HowToPlay } from "./HowToPlay";
import { WalletSheet } from "./WalletSheet";

const NAV = [
  { to: "/", label: "Home", Icon: House },
  { to: "/daily", label: "Daily", Icon: CalendarDays },
  { to: "/classic", label: "Classic", Icon: Map },
  { to: "/leaderboard", label: "Leaderboard", Icon: Trophy },
];

export function Layout() {
  const { status, balance, stats, name, pending, toast } = useSession();
  const [walletOpen, setWalletOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const soundOn = useSoundEnabled();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar__inner">
          <Link to="/" className="brand" aria-label="TweetRush home">
            Tweet<span aria-hidden="true">/</span>Rush
          </Link>
          <nav className="nav nav--top" aria-label="Main">
            {NAV.map(({ to, label }) => (
              <NavLink key={to} to={to} end={to === "/"} className="nav__link">
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="topbar__meta">
            <button
              className="icon-btn"
              onClick={() => setSoundEnabled(!soundOn)}
              aria-label={soundOn ? "Mute sounds" : "Turn sounds on"}
              aria-pressed={!soundOn}
              title={soundOn ? "Mute sounds" : "Turn sounds on"}
            >
              {soundOn ? <Volume2 size={20} aria-hidden="true" /> : <VolumeX size={20} aria-hidden="true" />}
            </button>
            <button className="icon-btn" onClick={() => setHelpOpen(true)} aria-label="How to play">
              <CircleHelp size={20} aria-hidden="true" />
            </button>
            {status === "ready" && (
              <button className="chip" onClick={() => setWalletOpen(true)} aria-haspopup="dialog">
                {name && <span className="chip__name">{name}</span>}
                <span className="chip__pts">
                  {totalPoints(stats)} pts
                  {pending > 0 && (
                    <span className="chip__pending" title="This game's points, added to your total when it ends">
                      {" "}
                      +{pending}
                    </span>
                  )}
                </span>
                {balance !== null && (
                  <span className="chip__bal">{Number(formatEther(balance)).toFixed(3)} ETH</span>
                )}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="page">
        <Outlet />
      </main>

      <nav className="nav nav--bottom" aria-label="Main">
        {NAV.map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} className="nav__tab">
            <Icon size={20} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      {toast && (
        <div className="toast" role="alert">
          {toast}
        </div>
      )}
      <WalletSheet open={walletOpen} onClose={() => setWalletOpen(false)} />
      <HowToPlay open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
