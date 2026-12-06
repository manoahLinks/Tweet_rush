import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { ClassicLevelPage } from "./pages/ClassicLevel";
import { ClassicMapPage } from "./pages/ClassicMap";
import { DailyPage } from "./pages/Daily";
import { HomePage } from "./pages/Home";
import { LeaderboardPage } from "./pages/Leaderboard";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="daily" element={<DailyPage />} />
        <Route path="classic" element={<ClassicMapPage />} />
        <Route path="classic/:level" element={<ClassicLevelPage />} />
        <Route path="leaderboard" element={<LeaderboardPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
