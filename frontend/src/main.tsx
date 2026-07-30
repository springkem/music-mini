import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'

// Global error handlers — catch errors that ErrorBoundary cannot
// (errors thrown in async callbacks, setTimeout, event listeners,
// unhandled promise rejections). Without these, such errors silently
// leave the page in a broken/black state with no console evidence.
window.addEventListener('error', (e) => {
  console.error('[GLOBAL ERROR]', e.error ?? e.message, e);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('[UNHANDLED PROMISE]', e.reason);
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
)
