import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// The static host may serve the explicit directory index on a deep link.
const { pathname, search, hash } = window.location;
if (pathname.endsWith('/index.html')) {
  window.history.replaceState(window.history.state, '', pathname.slice(0, -'index.html'.length) + search + hash);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
