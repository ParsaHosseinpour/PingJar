import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './pages/LandingPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaceholderPage } from './pages/PlaceholderPage';

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route
            path="/login"
            element={
              <PlaceholderPage
                title="Sign in"
                milestone="Milestone 3"
                description="Email/password, Google OAuth, and optional Cloudflare Turnstile authentication will land in M3 once the isolated Supabase project is linked."
              />
            }
          />
          <Route
            path="/dashboard"
            element={
              <PlaceholderPage
                title="Monitors dashboard"
                milestone="Milestone 3"
                description="Monitor CRUD, pause/resume controls, latency sparklines, and active incidents will be wired up in M3."
              />
            }
          />
          <Route
            path="/monitors/:id"
            element={
              <PlaceholderPage
                title="Monitor details"
                milestone="Milestone 3"
                description="Per-monitor check history (14-day raw + 365-day daily rollups) and incident timeline arrive in M3."
              />
            }
          />
          <Route
            path="/settings"
            element={
              <PlaceholderPage
                title="Settings & alerts"
                milestone="Milestone 3"
                description="Status page slug configuration, Discord/Slack/JSON webhook alerts, and account deletion arrive in M3."
              />
            }
          />
          <Route
            path="/status/:slug"
            element={
              <PlaceholderPage
                title="Public status page"
                milestone="Milestone 4"
                description="Shareable edge-cached status pages with 30-day uptime bars, current status, latency, and recent incidents arrive in M4."
              />
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
