import { createContext, useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { setIntendedApp } from '../../../lib/intended-app';
import type { RootContext } from '../../Root';

export type AccountDraft = { ownerId: string; id: string };

interface RequestEntry {
  resume?: AccountDraft;
  key: string;
  label: string;
  categoryId: string | null;
  notes: string;
}

// Keep descriptions out of URLs, history and storage. The existing editor
// owns draft persistence once it accepts this single-use handoff.
export function createRequestEntryChannel() {
  let pending: RequestEntry | null = null;
  let device: { key: string; id: string } | null = null;
  return {
    prepareDevice(key: string, id: string) {
      pending = null;
      device = { key, id };
    },
    takeDevice(key: unknown) {
      if (!device || key !== device.key) return null;
      const id = device.id;
      device = null;
      return id;
    },
    prepare(entry: RequestEntry) {
      device = null;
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
  return (label: string, categoryId: string | null, notes: string, resume?: AccountDraft) => {
    setIntendedApp('seeker');
    const key = crypto.randomUUID();
    entry?.prepare({ key, label, categoryId, notes, resume });
    navigate(signedIn ? '/home' : '/explore', { state: { requestEntry: key } });
  };
}

export function useRequestEntry(open: RootContext['openWizard'], canPost: boolean) {
  const entry = useContext(RequestEntryContext);
  const { state } = useLocation();
  useEffect(() => {
    const next = entry?.consume(state?.requestEntry);
    if (next && canPost)
      open(next.label, next.categoryId, undefined, next.notes || undefined, next.resume);
  }, [entry, state, open, canPost]);
}
