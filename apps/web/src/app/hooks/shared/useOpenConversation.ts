import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { watchClientAction } from '../../../lib/technical/technical-handled';
import type {
  ConversationSummary,
  CreateConversationResponse,
} from '@homeservicemarketplace/contracts';

// A screen can open a booking, a request or one of its bids. The active
// resource, session and most recent press must still match when the server
// responds. Never build a contact from data embedded in a card.

export type OpenConversationError =
  /** Nothing reached the server, or no answer came back. */
  | 'NETWORK'
  | 'CALL_UNAVAILABLE'
  | 'PAID_PLAN_REQUIRED'
  | 'CUSTOMER_MESSAGE_REQUIRED'
  | 'SESSION'
  /** The server does not know this resource for this person. */
  | 'NOT_FOUND'
  | 'UNKNOWN';

export type OpenConversationState =
  | { kind: 'idle' }
  | { kind: 'opening'; targetId: string; calling: boolean }
  | { kind: 'failed'; targetId: string; error: OpenConversationError };

function classify(error: unknown): OpenConversationError {
  const response = (
    error as
      | {
          response?: { status?: number; data?: { error?: { details?: { reason?: unknown } } } };
        }
      | undefined
  )?.response;
  const status = response?.status;
  const reason = response?.data?.error?.details?.reason;
  if (status === 403 && (reason === 'PAID_PLAN_REQUIRED' || reason === 'CUSTOMER_MESSAGE_REQUIRED'))
    return reason;
  if (status === undefined) return 'NETWORK';
  if (status === 401 || status === 403) return 'SESSION';
  if (status === 404) return 'NOT_FOUND';
  return 'UNKNOWN';
}

const signedInUserId = (qc: ReturnType<typeof useQueryClient>): string | null =>
  (qc.getQueryData(['auth', 'me']) as { id?: string } | null | undefined)?.id ?? null;

export function useOpenConversation(
  scopeId: string | null,
  request: (targetId: string) => Promise<CreateConversationResponse>,
  onOpened: (conversation: ConversationSummary, targetId: string) => void,
) {
  const qc = useQueryClient();
  const [scoped, setScoped] = useState<{ scopeId: string; state: OpenConversationState } | null>(
    null,
  );
  const current = useRef(scopeId);
  const mounted = useRef(true);
  const attempt = useRef(0);
  const inFlight = useRef<string | null>(null);

  useEffect(() => {
    current.current = scopeId;
  }, [scopeId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const state: OpenConversationState =
    scoped && scoped.scopeId === scopeId ? scoped.state : { kind: 'idle' };

  const open = useCallback(
    async (target = scopeId, dial?: (room: ConversationSummary) => void) => {
      if (!scopeId || !target || inFlight.current === target) return;
      const mine = (attempt.current += 1);
      const madeBy = signedInUserId(qc);
      inFlight.current = target;
      setScoped({ scopeId, state: { kind: 'opening', targetId: target, calling: !!dial } });
      const stillWanted = () =>
        mounted.current &&
        attempt.current === mine &&
        current.current === scopeId &&
        signedInUserId(qc) === madeBy;
      // An answer nobody wants any more opens nothing, but the button it
      // belonged to stops saying "opening".
      const settle = () => {
        if (mounted.current && attempt.current === mine) {
          setScoped({ scopeId, state: { kind: 'idle' } });
        }
      };
      const report = watchClientAction();
      try {
        const { conversation } = await request(target);
        if (!stillWanted()) return settle();
        // Recheck the room returned for this specific bid or booking before
        // asking for the microphone. The card may have become stale.
        if (
          dial &&
          (!conversation?.id ||
            (conversation.bookingId !== scopeId && conversation.requestId !== scopeId) ||
            conversation.canCall !== true ||
            conversation.canReply !== true)
        ) {
          setScoped({
            scopeId,
            state: { kind: 'failed', targetId: target, error: 'CALL_UNAVAILABLE' },
          });
          return;
        }
        setScoped({ scopeId, state: { kind: 'idle' } });
        if (dial) dial(conversation);
        else onOpened(conversation, target);
      } catch (error) {
        if (!stillWanted()) return settle();
        report(error);
        setScoped({ scopeId, state: { kind: 'failed', targetId: target, error: classify(error) } });
      } finally {
        if (attempt.current === mine) inFlight.current = null;
      }
    },
    [scopeId, onOpened, qc, request],
  );

  return { state, open };
}
