import React from 'react';
import { createRoot } from 'react-dom/client';
import CommandCenter from './command-center.jsx';

const rootElement = document.getElementById('root');
const bootFallback = document.querySelector('.boot-fallback');

if (!rootElement) {
  throw new Error('Dashboard root element (#root) was not found');
}

function showBootError(message) {
  if (!bootFallback) return;
  bootFallback.textContent = `Command Center failed: ${message}`;
  bootFallback.style.color = '#f87171';
  bootFallback.style.whiteSpace = 'pre-wrap';
  bootFallback.style.padding = '20px';
  bootFallback.style.maxWidth = '900px';
  bootFallback.style.textTransform = 'none';
  bootFallback.style.letterSpacing = '0';
  bootFallback.style.pointerEvents = 'auto';
}

window.addEventListener('error', (event) => {
  const message = event?.error?.message || event?.message || 'Unknown error';
  showBootError(message);
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason;
  const message =
    typeof reason === 'string'
      ? reason
      : reason?.message || 'Unhandled promise rejection';
  showBootError(message);
});

try {
  createRoot(rootElement).render(
    <React.StrictMode>
      <CommandCenter />
    </React.StrictMode>
  );
} catch (err) {
  showBootError(err?.message || 'Render bootstrap failed');
  throw err;
}
