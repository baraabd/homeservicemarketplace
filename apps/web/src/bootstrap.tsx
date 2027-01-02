import { createRoot } from 'react-dom/client';
import App from './app/App.tsx';
import './styles/index.css';

export function mountApp(onReady?: () => void) {
  createRoot(document.getElementById('root')!).render(<App onReady={onReady} />);
}
