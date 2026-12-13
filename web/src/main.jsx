import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import './styles/index.css';
import './styles/public.css';

const container = document.getElementById('root');

function showFatal(message) {
  if (!container) return;
  container.innerHTML = `
    <div class="crash">
      <div class="crash__panel">
        <h1>LearnSphere AI did not start</h1>
        <p>${String(message ?? 'Unknown error').slice(0, 600)}</p>
        <p class="muted-xs">Check the browser console and the server log.</p>
      </div>
    </div>`;
}

// The service worker caches only public shell files. Private API responses stay
// in learner-scoped storage managed by the app, never in Cache Storage.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.warn('LearnSphere AI: offline shell is unavailable', error);
    });
  });
}

if (!container) {
  console.error('LearnSphere AI: #root is missing from index.html');
} else {
  try {
    createRoot(container).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (error) {
    console.error('LearnSphere AI failed to mount', error);
    showFatal(error?.message ?? error);
    throw error;
  }
}
