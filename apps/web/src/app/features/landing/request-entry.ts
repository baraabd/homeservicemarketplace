import { createContext, useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { setIntendedApp } from '../../../lib/intended-app';
import type { RootContext } from '../../Root';

interface RequestEntry {
  key: string;
  label: string;
  categoryId: string | null;
  notes: string;
}

// Keep descriptions out of URLs, history and storage. The existing editor
// owns draft persistence once it accepts this single-use handoff.
export function createRequestEntryChannel() {
  let pending: RequestEntry | null = null;
  return {
    prepare(entry: RequestEntry) {
      pending = entry;
    },
    consume(key: unknown) {
      if (!pending || pending.key !== key) return null;
      const entry = pending;
      pending = null;
      return entry;
    },
  };
}

export const RequestEntryContext = createContext<ReturnType<
  typeof createRequestEntryChannel
> | null>(null);

export function useStartRequest(signedIn: boolean) {
  const entry = useContext(RequestEntryContext);
  const navigate = useNavigate();
  return (label: string, categoryId: string | null, notes: string) => {
    setIntendedApp('seeker');
    const key = crypto.randomUUID();
    entry?.prepare({ key, label, categoryId, notes });
    navigate(signedIn ? '/home' : '/explore', { state: { requestEntry: key } });
  };
}

export function useRequestEntry(open: RootContext['openWizard'], canPost: boolean) {
  const entry = useContext(RequestEntryContext);
  const { state } = useLocation();
  useEffect(() => {
    const next = entry?.consume(state?.requestEntry);
    if (next && canPost) open(next.label, next.categoryId, undefined, next.notes || undefined);
  }, [entry, state, open, canPost]);
}
