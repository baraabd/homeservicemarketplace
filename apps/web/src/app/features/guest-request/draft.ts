import type { CreateServiceRequestRequest } from '@homeservicemarketplace/contracts';
import type { DirectRequestTarget } from '../../Root';
import type { RequestAttachment } from '../../components/wizard/JobMediaStep';
import type { WizardStage } from '../../components/wizard/JobWizardHeader';
import type { GuestIntakeDraft } from '../request-intake/guest-intake';

export interface DraftForm {
  step: Exclude<WizardStage, 'success'>;
  notes: string;
  chosenCategoryId: string;
  intake: GuestIntakeDraft | null;
  intakeReviewMode: boolean;
  address: string;
  capturedCoords: { lat: number; lng: number } | null;
  geocoded: { city: string; country: string } | null;
  uploads: RequestAttachment[];
  schedule: 'asap' | 'later';
  scheduleDate: string;
  scheduleTime: string;
}
export interface GuestDraft {
  id: string;
  ownerId: string | null;
  service: string;
  initialNotes?: string;
  categoryId: string | null;
  target?: DirectRequestTarget;
  form?: DraftForm;
  // Only for an authenticated attempt whose server response is still unknown.
  pending?: CreateServiceRequestRequest;
}
export interface GuestWizard {
  draft: GuestDraft;
  save: (form: DraftForm) => void;
  flush: () => Promise<void>;
  saveForReload: () => Promise<boolean>;
  rememberAttempt: (payload?: CreateServiceRequestRequest) => Promise<void>;
  discard: () => void;
  verification: (pending: boolean, ownerId?: string) => void;
  storageFailed: boolean;
}

const storeName = 'requests';
const ttl = 24 * 60 * 60 * 1000;
type Stored = GuestDraft & { expiresAt: number };
let database: Promise<IDBDatabase> | undefined;
function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('hsm-guest-request', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  return database;
}

// A single serial read/write transaction also guards against a late close or
// network response deleting a different draft opened in a second tab.
async function update(
  apply: (current: Stored | undefined, store: IDBObjectStore) => GuestDraft | null,
) {
  const db = await open();
  return new Promise<GuestDraft | null>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const get = store.get('current');
    let result: GuestDraft | null = null;
    get.onsuccess = () => {
      const current = get.result as Stored | undefined;
      if (current && !(current.expiresAt > Date.now())) store.delete('current');
      result = apply(current && current.expiresAt > Date.now() ? current : undefined, store);
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
export function readDraft() {
  return update((current) => current ?? null);
}
export function writeDraft(draft: GuestDraft) {
  return update((current, store) => {
    // Never let an obsolete anonymous tab demote a verified draft.
    if (
      current &&
      (current.id !== draft.id || (current.ownerId && current.ownerId !== draft.ownerId))
    ) {
      return null;
    }
    store.put({ ...draft, expiresAt: Date.now() + ttl }, 'current');
    return draft;
  });
}
export function deleteDraft(id?: string) {
  return update((current, store) => {
    if (current && (!id || id === current.id)) store.delete('current');
    return null;
  });
}
