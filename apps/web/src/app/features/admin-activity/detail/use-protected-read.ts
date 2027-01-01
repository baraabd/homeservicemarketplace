import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActivityAccessOpen,
  ActivityChatRead,
  ActivityDraftRead,
  ActivityChatPageRequest,
} from '@homeservicemarketplace/contracts';
import { api } from '@/lib/api';
import { requestStatus } from '../../admin-provider-review/api';
import { accessPath } from './detail-data';

type Opened =
  | { kind: 'chats'; data: ActivityChatRead; query: string; caseId?: string }
  | { kind: 'drafts'; data: ActivityDraftRead };
type Problem = 'expired' | 'denied' | 'invalid' | 'unavailable';

function release(grantId: string) {
  // Closing the tab may interrupt this request. The server independently expires the grant.
  void api.post(accessPath + '/close', { grantId }).catch(() => undefined);
}

/**
 * Private text, search terms and grants are component-local. Nothing enters
 * the URL, browser storage, the query cache, or mutation retry queues.
 * The parent keys this hook by reviewer, record kind and record ID.
 */
export function useProtectedRead(kind: 'chats' | 'drafts', id: string) {
  const [opened, setOpened] = useState<Opened>();
  const [problem, setProblem] = useState<Problem>();
  const [busy, setBusy] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const active = useRef<{ id: string; until: number } | null>(null);
  const path = accessPath + '/' + kind + '/' + encodeURIComponent(id);
  const cancel = useCallback(() => {
    flight.current?.abort();
    flight.current = null;
    if (active.current && active.current.until > Date.now()) release(active.current.id);
    active.current = null;
  }, []);
  const lock = useCallback(
    (issue?: Problem) => {
      cancel();
      setOpened(undefined);
      setBusy(false);
      setProblem(issue);
    },
    [cancel],
  );

  useEffect(() => {
    function leave() {
      lock();
    }
    window.addEventListener('auth:session-expired', leave);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('auth:session-expired', leave);
      window.removeEventListener('pagehide', leave);
      cancel();
    };
  }, [cancel, lock]);
  const expiresAt = opened?.data.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const until = Date.parse(expiresAt);
    const timer = window.setTimeout(() => lock('expired'), Math.max(0, until - Date.now()));
    function check() {
      if (Date.now() >= until) lock('expired');
    }
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [expiresAt, lock]);

  async function read(body: ActivityAccessOpen | ActivityChatPageRequest, disputeId?: string) {
    if (flight.current) return;
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    setProblem(undefined);
    try {
      const { data } = await api.post<ActivityChatRead | ActivityDraftRead>(path, body, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (
        ('grantId' in body && data.grantId !== body.grantId) ||
        !data.grantId ||
        !(Date.parse(data.expiresAt) > Date.now())
      ) {
        lock('expired');
        return;
      }
      active.current = { id: data.grantId, until: Date.parse(data.expiresAt) };
      if (kind === 'chats' && 'items' in data) {
        const previous = opened?.kind === 'chats' ? opened : undefined;
        const query = 'reason' in body ? '' : (body.query ?? '');
        const expectedCase = 'reason' in body ? disputeId : previous?.caseId;
        if (data.disputeId && data.disputeId !== expectedCase) {
          lock('denied');
          return;
        }
        const caseId =
          'reason' in body
            ? body.reason === 'DISPUTE'
              ? (data.disputeId ?? expectedCase ?? body.reference)
              : undefined
            : expectedCase;
        const items =
          'cursor' in body && body.cursor && previous
            ? [...data.items, ...previous.data.items]
            : data.items;
        setOpened({ kind: 'chats', data: { ...data, items }, query, caseId });
      } else if (kind === 'drafts' && 'description' in data) {
        setOpened({ kind: 'drafts', data });
      } else lock('unavailable');
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = requestStatus(error);
      if (status === 401 || status === 403 || status === 404 || status === 410)
        lock(opened ? 'expired' : 'denied');
      else setProblem(status === 400 ? 'invalid' : 'unavailable');
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        setBusy(false);
      }
    }
  }
  function search(query: string, older = false) {
    if (opened?.kind !== 'chats') return;
    const { grantId, expiresAt, nextCursor } = opened.data;
    if (Date.parse(expiresAt) <= Date.now()) return lock('expired');
    void read({
      grantId,
      ...(query ? { query } : {}),
      ...(older && nextCursor ? { cursor: nextCursor } : {}),
    });
  }
  return {
    opened,
    problem,
    busy,
    lock,
    search,
    unlock: (request: ActivityAccessOpen, disputeId?: string) => void read(request, disputeId),
  };
}
