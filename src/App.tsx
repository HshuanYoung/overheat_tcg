import { StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import './index.css';
import { TopBar } from './components/TopBar';
import { Home } from './components/Home';
import { prefetchCardCatalog } from './hooks/useCardCatalog';
import { PageFallback } from './components/PageFallback';
import { lazyPage, PageLoadFailure } from './components/lazyPage';

const DeckBuilder = lazyPage(() => import('./components/DeckBuilder').then(module => ({ default: module.DeckBuilder })));
const Rulebook = lazyPage(() => import('./components/Rulebook').then(module => ({ default: module.Rulebook })), PageLoadFailure);
const Profile = lazyPage(() => import('./components/Profile').then(module => ({ default: module.Profile })));
const Store = lazyPage(() => import('./components/Store').then(module => ({ default: module.Store })));
const Collection = lazyPage(() => import('./components/Collection').then(module => ({ default: module.Collection })));
const AiPair = lazyPage(() => import('./components/AiPair'));
const Issues = lazyPage(() => import('./components/Issues'));
const DeckSquare = lazyPage(() => import('./components/DeckSquare').then(module => ({ default: module.DeckSquare })));

export function mountManagement(root: HTMLElement) {
  createRoot(root).render(<StrictMode><App /></StrictMode>);
}

export default function App() {
  const [isRulebookOpen, setIsRulebookOpen] = useState(false);

  useEffect(() => {
    const preloadRoutes = () => {
      // A failed idle preload should not interrupt the current page.
      void Promise.allSettled([
        import('./components/DeckSquare'),
        prefetchCardCatalog({ includeEffects: false })
      ]);
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    if (idleWindow.requestIdleCallback) {
      const idleId = idleWindow.requestIdleCallback(preloadRoutes, { timeout: 1500 });
      return () => idleWindow.cancelIdleCallback?.(idleId);
    }

    const timer = window.setTimeout(preloadRoutes, 800);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <Router>
      <div className="min-h-screen bg-black text-white font-sans selection:bg-red-500 selection:text-white">
        <TopBar onOpenRulebook={() => setIsRulebookOpen(true)} />

        <main className="h-screen overflow-auto">
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/web" element={<Home />} />
              <Route path="/issues" element={<Issues />} />
              <Route path="/deck-builder" element={<DeckBuilder />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/store" element={<Store />} />
              <Route path="/collection" element={<Collection />} />
              <Route path="/deck-square" element={<DeckSquare />} />
              <Route path="/ai-pair" element={<AiPair />} />
            </Routes>
          </Suspense>
        </main>

        {isRulebookOpen && (
          <Suspense fallback={null}>
            <Rulebook isOpen={isRulebookOpen} onClose={() => setIsRulebookOpen(false)} />
          </Suspense>
        )}
      </div>
    </Router>
  );
}
