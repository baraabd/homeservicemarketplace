import { StartupBoundary } from './app/StartupBoundary';
import { createRoot } from 'react-dom/client';
import App from './app/App.tsx';
import './styles/index.css';

export function mountApp(onFailure: () => void, onReady?: () => void) {
  createRoot(document.getElementById('root')!).render(
    <StartupBoundary onFailure={onFailure}>
      <App onReady={onReady} />
    </StartupBoundary>,
  );
}
