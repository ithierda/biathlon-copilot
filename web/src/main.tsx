import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Home } from './pages/Home';
import { CalendarPage } from './pages/CalendarPage';
import { RacePage } from './pages/RacePage';
import { Soon } from './pages/Soon';
import { PronosticsPage } from './pages/PronosticsPage';
import { ForecastPage } from './pages/ForecastPage';
import { EtSiPage, EtSiRace } from './pages/EtSiPage';
import { AthletesPage } from './pages/AthletesPage';
import { AthletePage } from './pages/AthletePage';
import { SimilarPage } from './pages/SimilarPage';
import { GamePage } from './pages/GamePage';
import './styles.css';

// The map library is heavy: loaded only when the map page opens.
const MapPage = lazy(() => import('./pages/MapPage').then(m => ({ default: m.MapPage })));
// Same for the 3D stadium and its engine.
const StadiumPage = lazy(() => import('./pages/StadiumPage').then(m => ({ default: m.StadiumPage })));

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js');
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="calendrier" element={<CalendarPage />} />
          <Route path="carte" element={<Suspense fallback={<div className="skeleton" />}><MapPage /></Suspense>} />
          <Route path="stade" element={<Navigate to="/stade/le-grand-bornand" replace />} />
          <Route path="stade/:slug" element={<Suspense fallback={<div className="skeleton" />}><StadiumPage /></Suspense>} />
          <Route path="course/:id" element={<RacePage />} />
          <Route path="pronostics" element={<PronosticsPage />} />
          <Route path="pronostics/:id" element={<ForecastPage />} />
          <Route path="et-si" element={<EtSiPage />} />
          <Route path="et-si/:id" element={<EtSiRace />} />
          <Route path="athletes" element={<AthletesPage />} />
          <Route path="athletes/similaires" element={<SimilarPage />} />
          <Route path="athletes/:id" element={<AthletePage />} />
          <Route path="jeu" element={<GamePage />} />
          {['chat', 'sous-le-capot'].map(p => (
            <Route key={p} path={p} element={<Soon page={p} />} />
          ))}
          <Route path="*" element={<Soon page="sous-le-capot" />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
