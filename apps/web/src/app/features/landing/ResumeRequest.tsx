import { useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FilePenLine } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { setIntendedApp } from '../../../lib/intended-app';
import { listIntakeDrafts } from '../../../lib/seeker/request-intake-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';
import { readDraft } from '../guest-request/draft';
import { RequestEntryContext, useStartRequest } from './request-entry';
import { serviceLabel } from './service-examples';

// Fetch only for the active identity. Never render notes, location, photos, or
// draft identifiers, or let an authenticated visitor claim an anonymous draft.
export function ResumeRequest({
  ownerId,
  ar,
  services,
}: {
  ownerId?: string;
  ar: boolean;
  services: Service[];
}) {
  const channel = useContext(RequestEntryContext);
  const navigate = useNavigate();
  const start = useStartRequest(Boolean(ownerId));
  const local = useQuery({
    queryKey: ['landing-device-draft', ownerId ?? null],
    queryFn: async () => {
      const draft = await readDraft();
      return draft?.ownerId === (ownerId ?? null) && draft.form ? draft.id : null;
    },
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  });
  const account = useQuery({
    queryKey: [...seekerQueryKeys.intakes.drafts(), 'landing', ownerId],
    queryFn: async ({ signal }) => {
      const { items } = await listIntakeDrafts(signal);
      return items
        .filter(({ status }) => status === 'DRAFT' || status === 'REVIEWED')
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map(({ id, categoryId }) => ({ id, categoryId }));
    },
    enabled: Boolean(ownerId),
    gcTime: 0,
    retry: false,
  });
  if (!channel) return null;
  const draft =
    account.isSuccess && ownerId
      ? account.data.find((row) => services.some((s) => s.id === row.categoryId))
      : undefined;
  const service = draft && services.find((s) => s.id === draft.categoryId);
  const localId = local.isSuccess ? local.data : null;
  if (!localId && !service) return null;
  const resume = () => {
    if (localId) {
      const key = crypto.randomUUID();
      channel.prepareDevice(key, localId);
      setIntendedApp('seeker');
      navigate('/explore', { state: { resumeDevice: key } });
    } else if (draft && service && ownerId) {
      start(serviceLabel(service, ar), service.id, '', { id: draft.id, ownerId });
    }
  };
  return (
    <div className="bm-draft">
      <button
        type="button"
        className="bm-resume"
        onClick={resume}
        aria-describedby={localId ? undefined : 'bm-resume-scope'}
      >
        <FilePenLine size={17} aria-hidden />
        {ar ? 'متابعة طلبك غير المكتمل' : 'Resume unfinished request'}
      </button>
      {!localId && (
        <small id="bm-resume-scope">
          {ar
            ? 'عند النشر سيرى طلبك المهنيون المؤهلون. لطلب خاص، ابدأ من صفحة المهني.'
            : 'Publishing shares this request with eligible professionals. For a private job, start from the professional’s profile.'}
        </small>
      )}
    </div>
  );
}
