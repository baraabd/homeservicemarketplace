import { useLayoutEffect } from 'react';
import { OfflineScreen } from '../runtime/OfflineScreen';
// The DOM export wires ReactDOM.flushSync for synchronous keyboard navigation.
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../lib/auth-provider';
import { router } from './routes';

export default function App({ onReady }: { onReady?: () => void }) {
  useLayoutEffect(() => onReady?.(), [onReady]);
  return (
    <AuthProvider>
      <OfflineScreen />
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
