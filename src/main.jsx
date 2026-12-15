import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Home from './pages/Home.jsx';
import Tutorial from './pages/Tutorial.jsx';
import Host from './pages/Host.jsx';
import Join from './pages/Join.jsx';
import Play from './pages/Play.jsx';
import './styles.css';
import { installUiSounds } from './lib/audio.js';

installUiSounds();

// Admin pulls in the Excel parser; load it only when needed so phones stay fast.
const Admin = lazy(() => import('./pages/Admin.jsx'));
const Report = lazy(() => import('./pages/Report.jsx'));

// No StrictMode: its double-run effects would double-fire sounds and voice-over in dev.
createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/tutorial/:code" element={<Tutorial />} />
      <Route path="/host/:code" element={<Host />} />
      <Route path="/join" element={<Join />} />
      <Route path="/JOIN" element={<Join />} />
      <Route path="/play/:code" element={<Play />} />
      <Route
        path="/admin"
        element={
          <Suspense fallback={<main className="center-screen">Loading…</main>}>
            <Admin />
          </Suspense>
        }
      />
      <Route
        path="/admin/report/:code"
        element={
          <Suspense fallback={<main className="center-screen">Loading…</main>}>
            <Report />
          </Suspense>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </BrowserRouter>,
);
