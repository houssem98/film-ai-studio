import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

// Ignore third-party browser extension injection errors (e.g. multiple Web3 wallets redefining window.ethereum)
window.addEventListener('error', (event) => {
  if (
    typeof event.filename === 'string' &&
    event.filename.startsWith('chrome-extension://')
  ) {
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
