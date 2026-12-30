import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteDraft, readDraft, writeDraft, type GuestDraft, type GuestWizard } from './draft';

/** Snapshot only the request form. Login state, verification codes and passwords
 * never reach this hook. Keep the mounted form usable when storage is denied. */
export function useGuestDraft(enabled: boolean) {
  const [seed, setSeed] = useState<GuestDraft | null>();
  const [storageFailed, setFailed] = useState(false);
  const latest = useRef<GuestDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const dirty = useRef(false);

  const persist = useCallback(async (current: GuestDraft) => {
    try {
      const saved = await writeDraft(current);
      setFailed(!saved);
      return Boolean(saved) && latest.current === current;
    } catch {
      setFailed(true);
      return false;
    }
  }, []);
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const current = latest.current;
    if (!current || !dirty.current) return;
    dirty.current = false;
    await persist(current);
  }, [persist]);

  // A background flush can still be in flight. Require a completed transaction
  // for this exact snapshot before leaving the document on explicit recovery.
  const saveForReload = useCallback(async () => {
    const current = latest.current;
    if (!current?.form || current.ownerId) return false;
    clearTimeout(timer.current);
    dirty.current = false;
    return persist(current);
  }, [persist]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    readDraft()
      .then((draft) => {
        if (live) {
          latest.current = draft;
          setSeed(draft);
        }
      })
      .catch(() => {
        if (live) {
          setFailed(true);
          setSeed(null);
        }
      });
    const background = () => {
      if (document.hidden) void flush();
    };
    document.addEventListener('visibilitychange', background);
    window.addEventListener('pagehide', flush);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', background);
      window.removeEventListener('pagehide', flush);
      void flush();
    };
  }, [enabled, flush]);
  const save = useCallback<GuestWizard['save']>(
    (form) => {
      if (!latest.current) return;
      latest.current = { ...latest.current, form };
      dirty.current = true;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 200);
    },
    [flush],
  );
  const discard = useCallback(() => {
    clearTimeout(timer.current);
    const id = latest.current?.id;
    dirty.current = false;
    latest.current = null;
    setSeed(null);
    if (id) void deleteDraft(id).catch(() => setFailed(true));
  }, []);
  const start = (draft: GuestDraft) => {
    if (latest.current?.id !== draft.id) discard();
    latest.current = draft;
    setSeed(draft);
  };
  const bind = (draftId: string, ownerId: string) => {
    if (latest.current?.id !== draftId) return;
    latest.current = { ...latest.current, ownerId };
    setSeed(latest.current);
    dirty.current = true;
    void flush();
  };
  const rememberAttempt = useCallback<GuestWizard['rememberAttempt']>(
    async (pending) => {
      if (!latest.current?.ownerId) return;
      latest.current = { ...latest.current, pending };
      dirty.current = true;
      await flush();
    },
    [flush],
  );
  const pause = () => {
    setSeed(latest.current);
    void flush();
  };
  return {
    seed,
    storageFailed,
    save,
    flush,
    saveForReload,
    discard,
    start,
    pause,
    bind,
    rememberAttempt,
  };
}
