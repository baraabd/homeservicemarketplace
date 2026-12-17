import { lazy, useState, type ReactNode } from 'react';
import { AsyncBoundary } from '../../AsyncBoundary';
import { VoiceCallContext, idleControls } from './useVoiceCall';

const VoiceSession = lazy(() => import('./VoiceSession'));

/** Voice loads only for a signed-in participant. A slow or unavailable
 * media chunk cannot suspend a chat, a draft or the sign-in flow. */
export function VoiceCallProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const [controls, setControls] = useState(idleControls);
  return (
    <VoiceCallContext.Provider value={enabled ? controls : idleControls}>
      {children}
      {enabled && (
        <AsyncBoundary loading={null} error={null}>
          <VoiceSession publish={setControls} />
        </AsyncBoundary>
      )}
    </VoiceCallContext.Provider>
  );
}
