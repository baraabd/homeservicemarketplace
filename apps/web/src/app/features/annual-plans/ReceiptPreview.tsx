import { onActionFailure } from '../../../lib/technical/technical-handled';
import { useEffect, useState } from 'react';
import { ZoomIn } from 'lucide-react';
import { RequestPhotoViewer } from '../../components/ds/RequestPhotoViewer';
import { useLang } from '../../i18n/LanguageContext';
import type { Proof } from './annual-plans.api';
import './receipt-preview.css';

interface PreviewProps {
  proof: Proof;
  fetchImage: (id: string, signal: AbortSignal) => Promise<Blob>;
  onInspected?: (value: boolean) => void;
}

export function ReceiptPreview(props: PreviewProps) {
  // Avoid briefly rendering the previous image when navigating between receipts.
  return <PrivateImage key={props.proof.id} {...props} />;
}

function PrivateImage({ proof, fetchImage, onInspected }: PreviewProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [opener, setOpener] = useState<HTMLButtonElement>();
  const method = ar ? proof.methodNameAr : proof.methodNameEn;
  const title = ar
    ? `إيصال الدفع عبر ${method ?? 'شام كاش'}`
    : `${method ?? 'ShamCash'} transfer receipt`;

  // Never put this private blob into a public URL, query cache or browser storage.
  useEffect(() => {
    const request = new AbortController();
    let preview: string | undefined;
    fetchImage(proof.id, request.signal)
      .then((blob) => {
        if (request.signal.aborted) return;
        preview = URL.createObjectURL(blob);
        setUrl(preview);
      })
      .catch(
        onActionFailure(
          () => !request.signal.aborted,
          () => setFailed(true),
        ),
      );
    return () => {
      request.abort();
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [proof.id, fetchImage]);

  if (failed)
    return (
      <p role="alert" className="ap-notice ap-bad">
        {ar
          ? 'تعذّر فتح الإيصال. أغلقه وافتحه مجددًا.'
          : 'Could not load receipt. Close and reopen it.'}
      </p>
    );
  if (!url) return <p role="status">{ar ? 'جارٍ تحميل الإيصال…' : 'Loading receipt…'}</p>;
  return (
    <>
      <button
        type="button"
        className="ap-open-receipt"
        disabled={!loaded}
        aria-haspopup="dialog"
        aria-label={ar ? 'تكبير الإيصال' : 'Enlarge receipt'}
        onClick={(event) => setOpener(event.currentTarget)}
      >
        <img
          className="ap-receipt"
          src={url}
          alt={title}
          referrerPolicy="no-referrer"
          onLoad={() => {
            setLoaded(true);
            onInspected?.(true);
          }}
          onError={() => {
            setFailed(true);
            onInspected?.(false);
          }}
        />
        <span>
          <ZoomIn size={18} aria-hidden />
          {ar ? 'تكبير الإيصال' : 'Enlarge receipt'}
        </span>
      </button>
      {opener && (
        <RequestPhotoViewer
          title={title}
          lang={lang}
          photos={[url]}
          initialIndex={0}
          opener={opener}
          onClose={() => setOpener(undefined)}
        />
      )}
    </>
  );
}
