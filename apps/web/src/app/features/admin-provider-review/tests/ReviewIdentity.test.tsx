import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type {
  AdminProviderReview,
  AdminVerificationDocument,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { ReviewIdentity } from '../components/ReviewIdentity';
import { identityScanRefreshInterval, IDENTITY_SCAN_REFRESH_MS } from '../identity-review-guidance';
import { IDENTITY_PREVIEW_LIFETIME_MS } from '../evidence/useIdentityPreview';
import { EVIDENCE_REVIEW_COPY } from '../evidence/evidence-review-copy';
import { reviewFixture, STAMP } from './fixtures';
import { REVIEW_COPY } from '../copy';

vi.mock('../evidence/IdentityPdfCanvas', () => ({
  IdentityPdfCanvas: () => <canvas data-testid="identity-evidence-pdf" />,
}));
const PATH = '/v1/verification/documents/document-1/content';
const evidence: AdminVerificationDocument = {
  id: 'document-1',
  kind: 'INDIVIDUAL_IDENTITY',
  serviceCategoryId: null,
  serviceCategoryLabelEn: null,
  serviceCategoryLabelAr: null,
  detectedMimeType: 'image/png',
  sizeBytes: 20,
  displayFilename: 'identity.png',
  scanState: 'CLEAN',
  viewable: true,
  uploadedAt: STAMP,
  evidenceDeletedAt: null,
  supersededAt: null,
};
function fixture() {
  const review = reviewFixture();
  review.verification = {
    id: 'case-1',
    providerProfileId: 'provider-1',
    state: 'SUBMITTED',
    policyVersion: 'v1',
    country: 'SY',
    providerType: 'INDIVIDUAL',
    submittedAt: STAMP,
    assignedToUserId: null,
    assignedAt: null,
    decidedAt: null,
    requirements: [],
    documents: [evidence],
    decisions: [],
    availableActions: [],
    blockedReason: null,
    workAccess: null,
  };
  return review;
}
let mock: MockAdapter;
let qc: QueryClient;
function setup(
  review: AdminProviderReview = fixture(),
  lang: 'en' | 'ar' = 'en',
  onChanged: () => Promise<unknown> = async () => undefined,
) {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (next: AdminProviderReview) => (
    <QueryClientProvider client={qc}>
      <LanguageProvider>
        <ReviewIdentity review={next} lang={lang} onChanged={onChanged} />
      </LanguageProvider>
    </QueryClientProvider>
  );
  const result = render(tree(review));
  return { ...result, update: (next: AdminProviderReview) => result.rerender(tree(next)) };
}
async function open() {
  const button = screen.getByTestId('review-evidence-document-1');
  button.focus();
  fireEvent.click(button);
  await screen.findByTestId('identity-evidence-image');
  return button;
}
function close() {
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Close', exact: true }),
  );
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mock = new MockAdapter(api);
  mock.onGet(PATH).reply(200, new Blob(['PNG fixture'], { type: 'image/png' }));
  const NativeURL = URL;
  vi.stubGlobal(
    'URL',
    class extends NativeURL {
      static createObjectURL = vi.fn(() => 'blob:restricted-identity');
      static revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => {
  mock.restore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('restricted identity preview', () => {
  it.each(['en', 'ar'] as const)(
    'allows server-authorized approval without inventing a document inspection for a no-document policy in %s',
    async (lang) => {
      const review = fixture();
      review.verification!.documents = [];
      review.verification!.availableActions = ['approve'];
      mock.onPost('/v1/admin/verification/cases/case-1/approve').reply(200, {
        caseId: 'case-1',
        state: 'VERIFIED',
        changed: true,
        availableActions: [],
      });
      setup(review, lang);
      expect(screen.getByTestId('review-case-approve')).toBeEnabled();
      expect(screen.getByTestId('review-identity-next-step')).toHaveTextContent(
        lang === 'ar'
          ? 'لا تتطلب السياسة المثبتة عند الإرسال وثائق هوية'
          : 'does not require identity documents',
      );
      expect(
        screen.queryByText(EVIDENCE_REVIEW_COPY[lang].noCurrentDocuments),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('review-case-approve'));
      expect(screen.queryByTestId('review-identity-inspection-confirm')).not.toBeInTheDocument();
      expect(
        within(screen.getByRole('combobox')).queryByRole('option', {
          name: lang === 'ar' ? 'الوثائق كاملة وواضحة' : 'Documents complete and legible',
        }),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('review-case-confirm'));
      expect(mock.history.post).toHaveLength(0);
      expect(await screen.findByRole('alert')).toHaveTextContent(REVIEW_COPY[lang].requiresReason);
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'OTHER' } });
      fireEvent.click(screen.getByTestId('review-case-confirm'));
      await waitFor(() => expect(mock.history.post).toHaveLength(1));
      expect(mock.history.post[0].url).toBe('/v1/admin/verification/cases/case-1/approve');
      expect(JSON.parse(mock.history.post[0].data)).toEqual({
        expectedState: 'SUBMITTED',
        reasonCode: 'OTHER',
      });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mock.history.get).toHaveLength(0);
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    },
  );

  it('does not approve when required evidence is missing even if the response still lists approval', () => {
    const review = fixture();
    review.verification!.documents = [];
    review.verification!.requirements = [
      {
        kind: 'INDIVIDUAL_IDENTITY',
        serviceCategoryId: null,
        serviceCategoryLabelEn: null,
        serviceCategoryLabelAr: null,
        satisfied: false,
      },
    ];
    review.verification!.availableActions = ['approve'];
    setup(review);
    expect(screen.getByTestId('review-case-approve')).toBeDisabled();
    fireEvent.click(screen.getByTestId('review-case-approve'));
    expect(screen.queryByTestId('review-case-confirm')).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('does not offer an empty-document approval unless the server authorizes it', () => {
    const review = fixture();
    review.verification!.documents = [];
    setup(review);
    expect(screen.queryByTestId('review-case-approve')).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('requires a decoded preview and explicit inspection before identity approval, and resets on changed evidence', async () => {
    const review = fixture();
    review.verification!.requirements = [
      {
        kind: 'INDIVIDUAL_IDENTITY',
        serviceCategoryId: null,
        serviceCategoryLabelEn: null,
        serviceCategoryLabelAr: null,
        satisfied: true,
      },
    ];
    review.verification!.availableActions = ['approve'];
    const result = setup(review);
    expect(screen.getByTestId('review-case-approve')).toBeDisabled();
    await open();
    expect(screen.getByTestId('review-case-approve')).toBeDisabled();
    fireEvent.load(screen.getByTestId('identity-evidence-image'));
    close();
    expect(screen.getByTestId('review-case-approve')).toBeEnabled();
    fireEvent.click(screen.getByTestId('review-case-approve'));
    expect(screen.getByTestId('review-case-confirm')).toBeDisabled();
    fireEvent.click(screen.getByTestId('review-identity-inspection-confirm'));
    expect(screen.getByTestId('review-case-confirm')).toBeEnabled();
    const changed = structuredClone(review);
    changed.verification!.documents[0].uploadedAt = '2026-12-06T09:00:00.000Z';
    result.update(changed);
    expect(screen.getByTestId('review-case-confirm')).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('never counts a failed image decode as an inspected identity document', async () => {
    const review = fixture();
    review.verification!.availableActions = ['approve'];
    setup(review);
    await open();
    fireEvent.error(screen.getByTestId('identity-evidence-image'));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot be previewed');
    close();
    expect(screen.getByTestId('review-case-approve')).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it.each([
    ['en', 'EVIDENCE_OBJECT_UNAVAILABLE', 'request replacement identity evidence'],
    ['ar', 'EVIDENCE_OBJECT_UNAVAILABLE', 'وثيقة هوية بديلة'],
    ['en', 'EVIDENCE_PREFLIGHT_STALE', 'The identity evidence changed during the evidence check'],
    ['ar', 'EVIDENCE_PREFLIGHT_STALE', 'تغيّرت وثائق الهوية أثناء التحقق من الأدلة'],
    ['en', 'EVIDENCE_NOT_READY', 'Check the current documents and their safety checks'],
    ['ar', 'EVIDENCE_NOT_READY', 'راجع الوثائق الحالية ونتائج فحص الأمان'],
  ] as const)(
    'explains %s identity conflict %s while preserving the case note',
    async (lang, reason, hint) => {
      const review = fixture();
      review.verification!.availableActions = ['approve'];
      mock.onPost('/v1/admin/verification/cases/case-1/approve').reply(409, {
        error: {
          code: 'CONFLICT',
          message: 'private-storage-key-must-not-render',
          details: { reason },
        },
      });
      setup(review, lang);
      await open();
      fireEvent.load(screen.getByTestId('identity-evidence-image'));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      fireEvent.click(screen.getByTestId('review-case-approve'));
      fireEvent.click(screen.getByTestId('review-identity-inspection-confirm'));
      fireEvent.change(screen.getByRole('combobox'), {
        target: { value: 'DOCUMENTS_COMPLETE_AND_LEGIBLE' },
      });
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Preserved case note' } });
      fireEvent.click(screen.getByTestId('review-case-confirm'));
      expect(await screen.findByRole('alert')).toHaveTextContent(hint);
      expect(screen.getByRole('textbox')).toHaveValue('Preserved case note');
      expect(screen.queryByTestId('review-case-confirm')).not.toBeInTheDocument();
      expect(screen.queryByText('private-storage-key-must-not-render')).not.toBeInTheDocument();
      expect(mock.history.post).toHaveLength(1);
    },
  );
  it('keeps an unknown identity conflict on the safe existing message', async () => {
    const review = fixture();
    review.verification!.availableActions = ['assign'];
    mock.onPost('/v1/admin/verification/cases/case-1/assign').reply(409, {
      error: {
        message: 'private-storage-key-must-not-render',
        details: { reason: 'UNKNOWN_PRIVATE_REASON' },
      },
    });
    setup(review);
    fireEvent.click(screen.getByTestId('review-case-assign'));
    fireEvent.click(screen.getByTestId('review-case-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent(REVIEW_COPY.en.conflict);
    expect(screen.queryByText('private-storage-key-must-not-render')).not.toBeInTheDocument();
  });
  it('normalizes a safe response MIME with parameters without rejecting a valid image', async () => {
    mock.onGet(PATH).reply(200, new Blob(['PNG fixture'], { type: 'image/png; charset=binary' }));
    setup();
    await open();
    expect(mock.history.get[0].timeout).toBe(30000);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('reads only after an explicit click, preserves the audited endpoint and releases bytes on close', async () => {
    setup();
    expect(mock.history.get).toHaveLength(0);
    const opener = await open();
    expect(mock.history.get).toHaveLength(1);
    expect(mock.history.get[0]).toMatchObject({
      url: PATH,
      responseType: 'blob',
      withCredentials: true,
    });
    expect(mock.history.get[0].signal).toBeInstanceOf(AbortSignal);
    expect(screen.getByTestId('identity-evidence-image')).toHaveAttribute(
      'src',
      'blob:restricted-identity',
    );
    expect(qc.getQueryCache().getAll()).toEqual([]);
    expect(JSON.stringify(localStorage)).not.toContain('blob:restricted-identity');
    expect(JSON.stringify(sessionStorage)).not.toContain('blob:restricted-identity');
    close();
    await waitFor(() =>
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:restricted-identity'),
    );
    expect(mock.history.get[0].signal?.aborted).toBe(true);
    await waitFor(() => expect(opener).toHaveFocus());
  });
  it('fetches again on reopening and cannot redisplay old bytes when fresh authorization is denied', async () => {
    setup();
    await open();
    close();
    mock.onGet(PATH).reply(404);
    fireEvent.click(screen.getByTestId('review-evidence-document-1'));
    expect(screen.queryByTestId('identity-evidence-image')).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Access or availability may have changed',
    );
    expect(mock.history.get).toHaveLength(2);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });
  it.each(['text/html', 'image/svg+xml', 'application/octet-stream'])(
    'never renders active or unknown content (%s)',
    async (type) => {
      mock.onGet(PATH).reply(200, new Blob(['<script>unsafe</script>'], { type }));
      setup();
      fireEvent.click(screen.getByTestId('review-evidence-document-1'));
      expect(await screen.findByRole('alert')).toHaveTextContent('cannot be previewed');
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(document.querySelector('iframe, object, embed')).toBeNull();
      expect(screen.queryByTestId('identity-evidence-image')).not.toBeInTheDocument();
    },
  );
  it('clears the preview immediately when refreshed permissions revoke evidence access', async () => {
    const result = setup();
    await open();
    const revoked = fixture();
    revoked.permissions.canViewEvidence = false;
    result.update(revoked);
    expect(screen.queryByTestId('identity-evidence-image')).not.toBeInTheDocument();
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalled());
    expect(mock.history.get).toHaveLength(1);
    expect(
      within(screen.getByRole('dialog')).queryByRole('button', { name: 'Reopen document' }),
    ).not.toBeInTheDocument();
    mock.onGet(PATH).reply(404);
    result.update(fixture());
    expect(screen.queryByTestId('identity-evidence-image')).not.toBeInTheDocument();
    await waitFor(() => expect(mock.history.get).toHaveLength(2));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });
  it('releases bytes on route unmount', async () => {
    const result = setup();
    await open();
    result.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:restricted-identity');
    expect(mock.history.get[0].signal?.aborted).toBe(true);
  });
  it('provides Arabic controls in a focus-contained RTL dialog', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    setup(fixture(), 'ar');
    await open();
    expect(screen.getByRole('dialog')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('button', { name: 'تكبير', exact: true })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'ملاءمة النافذة' })).toBeEnabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });
  it('ignores a late response after close instead of creating a leaked object URL', async () => {
    let resolve!: (response: [number, Blob]) => void;
    mock.onGet(PATH).reply(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    setup();
    fireEvent.click(screen.getByTestId('review-evidence-document-1'));
    await waitFor(() => expect(mock.history.get).toHaveLength(1));
    close();
    await act(async () => {
      resolve([200, new Blob(['image'], { type: 'image/png' })]);
    });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('releases loaded bytes on unmount and session expiry', async () => {
    const result = setup();
    await open();
    act(() => window.dispatchEvent(new Event('auth:session-expired')));
    expect(screen.queryByTestId('identity-evidence-image')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Your session has expired');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    result.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
  it('expires resident bytes and requires a fresh explicit read to reopen', async () => {
    setup();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByTestId('review-evidence-document-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByTestId('identity-evidence-image')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDENTITY_PREVIEW_LIFETIME_MS);
    });
    expect(screen.queryByTestId('identity-evidence-image')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('preview has expired');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(mock.history.get).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reopen document' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mock.history.get).toHaveLength(2);
  });
  it('uses a canvas renderer for PDFs without creating a navigable document URL', async () => {
    mock.onGet(PATH).reply(200, new Blob(['%PDF'], { type: 'application/pdf' }));
    setup();
    fireEvent.click(screen.getByTestId('review-evidence-document-1'));
    await screen.findByTestId('identity-evidence-pdf');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(document.querySelector('iframe, object, embed')).toBeNull();
  });
});

describe('current evidence and historical replacements', () => {
  it('preserves secure inspection of previous evidence when the server still authorizes the read', async () => {
    const review = fixture();
    review.verification!.documents = [{ ...evidence, supersededAt: STAMP, viewable: true }];
    setup(review);
    const previous = screen.getByRole('list', { name: 'Previous documents', hidden: true });
    expect(within(previous).getByTestId('review-evidence-document-1')).toBeEnabled();
    previous.closest('details')!.open = true;
    await open();
    expect(mock.history.get[0].url).toBe(PATH);
  });
  it.each(['en', 'ar'] as const)(
    'separates replaced records from actionable evidence in %s',
    (lang) => {
      const review = fixture();
      review.verification!.documents = [
        {
          ...evidence,
          id: 'previous-1',
          viewable: false,
          supersededAt: STAMP,
          displayFilename: null,
        },
        evidence,
      ];
      setup(review, lang);
      const current = screen.getByRole('list', {
        name: lang === 'ar' ? 'الوثائق الحالية' : 'Current documents',
      });
      expect(within(current).getByTestId('review-evidence-document-1')).toBeEnabled();
      expect(
        within(current).queryByText(
          lang === 'ar' ? 'لم يُحفظ اسم الملف' : 'Filename was not recorded',
        ),
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('review-evidence-previous-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('review-evidence-download-previous-1')).not.toBeInTheDocument();
      const summary = screen.getByText(lang === 'ar' ? /الوثائق السابقة/ : /Previous documents/);
      expect(summary.closest('details')).not.toHaveAttribute('open');
      expect(mock.history.get).toHaveLength(0);
    },
  );
  it.each(['en', 'ar'] as const)(
    'explains safety checks rather than a pending human decision in %s',
    (lang) => {
      const review = fixture();
      review.verification!.documents = [
        { ...evidence, scanState: 'PENDING', viewable: false, displayFilename: null },
      ];
      setup(review, lang);
      expect(
        screen.getByText(lang === 'ar' ? 'بانتظار فحص الأمان' : 'Awaiting safety check'),
      ).toBeInTheDocument();
      expect(
        screen.getByText(lang === 'ar' ? 'لم يُحفظ اسم الملف' : 'Filename was not recorded'),
      ).toBeInTheDocument();
      const preview = screen.getByTestId('review-evidence-document-1');
      expect(preview).toBeDisabled();
      expect(preview).toHaveAccessibleDescription(
        lang === 'ar'
          ? 'يتاح فتح الوثيقة بعد اكتمال الفحص الآلي لأمان الملف. تُحدّث حالته تلقائيًا.'
          : 'Opening becomes available after the automatic safety check completes. Its status updates automatically.',
      );
      expect(
        screen.queryByText(lang === 'ar' ? 'غير متاح للفتح' : 'Not available to open'),
      ).not.toBeInTheDocument();
      expect(mock.history.get).toHaveLength(0);
    },
  );
  it('offers a clear replacement path when all document records are historical', () => {
    const review = fixture();
    review.verification!.documents = [{ ...evidence, supersededAt: STAMP, viewable: false }];
    setup(review);
    expect(
      screen.getByText('No current documents. Ask the provider to upload the required evidence.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('review-evidence-document-1')).not.toBeInTheDocument();
  });
});

describe('server-authored retention availability', () => {
  it.each([
    ['en', 'EXPIRED', 'erasure has not been confirmed'],
    ['ar', 'EXPIRED', 'لم يتأكد المحو بعد'],
    ['en', 'ERASING', 'Erasure is in progress'],
    ['ar', 'ERASING', 'المحو قيد التنفيذ'],
    ['en', 'ERASED', 'The file has been removed from the evidence store'],
    ['ar', 'ERASED', 'حُذف الملف من مخزن الأدلة'],
  ] as const)(
    'explains %s %s without offering a read or claiming an early success',
    (lang, state, text) => {
      const review = fixture();
      review.verification!.documents = [{ ...evidence, retentionState: state, viewable: false }];
      setup(review, lang);
      expect(screen.getByTestId('evidence-retention-notice')).toHaveTextContent(text);
      expect(screen.getByTestId('review-evidence-document-1')).toBeDisabled();
      expect(screen.getByTestId('review-evidence-download-document-1')).toBeDisabled();
      expect(mock.history.get).toHaveLength(0);
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    },
  );
  it('keeps an older server response functional without inventing a retention verdict', () => {
    setup(fixture());
    expect(screen.queryByTestId('evidence-retention-notice')).not.toBeInTheDocument();
    expect(screen.getByTestId('review-evidence-document-1')).toBeEnabled();
  });
});

describe('manual identity image review', () => {
  const previewPath = '/v1/admin/verification/documents/document-1/manual-preview';
  const confirmPath = '/v1/admin/verification/documents/document-1/manual-confirm';

  function manualFixture() {
    const review = fixture();
    const kase = review.verification!;
    kase.scanMode = 'MANUAL';
    kase.scanWorkerEnabled = false;
    kase.state = 'DRAFT';
    kase.submittedAt = null;
    kase.blockedReason = 'NOT_SUBMITTED';
    kase.documents = [
      { ...evidence, scanState: 'PENDING', viewable: false, manualReview: 'AVAILABLE' },
    ];
    kase.requirements = [
      {
        kind: evidence.kind,
        serviceCategoryId: null,
        serviceCategoryLabelEn: null,
        serviceCategoryLabelAr: null,
        satisfied: true,
      },
    ];
    return review;
  }

  beforeEach(() => {
    mock.onGet(previewPath).reply(200, new Blob(['rendered'], { type: 'image/jpeg' }));
  });

  it.each(['en', 'ar'] as const)(
    'uses only a decoded derivative and keeps the final case decision explicit in %s',
    async (lang) => {
      mock.onPost(confirmPath).reply(200, { confirmed: true });
      const refresh = vi.fn(async () => undefined);
      const review = manualFixture();
      const result = setup(review, lang, refresh);
      expect(screen.getByTestId('review-identity-next-step')).toHaveAttribute(
        'data-step',
        'manual',
      );
      expect(screen.queryByTestId('review-evidence-download-document-1')).toBeNull();
      expect(mock.history.get).toHaveLength(0);
      await open();
      expect(mock.history.get).toHaveLength(1);
      expect(mock.history.get[0]).toMatchObject({
        url: previewPath,
        responseType: 'blob',
        withCredentials: true,
      });
      const confirm = screen.getByTestId('identity-manual-confirm');
      expect(confirm).toHaveTextContent(lang === 'ar' ? 'وضوح الصورة' : 'legible');
      expect(confirm).toBeDisabled();
      expect(
        within(screen.getByRole('dialog')).queryByRole('button', { name: /Download|تنزيل/ }),
      ).toBeNull();
      fireEvent.load(screen.getByTestId('identity-evidence-image'));
      expect(confirm).toBeEnabled();
      fireEvent.click(confirm);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.post[0].url).toBe(confirmPath);
      expect(refresh).toHaveBeenCalledOnce();
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);

      // Without an active joining intent, a reviewed image still needs provider submission.
      const inspected = structuredClone(review);
      inspected.verification!.documents[0].manualReview = 'CONFIRMED';
      inspected.verification!.submissionRequest = { canRequest: true, requestedAt: null };
      result.update(inspected);
      expect(screen.getByTestId('review-identity-next-step')).toHaveAttribute(
        'data-step',
        'submit',
      );
      expect(screen.getByTestId('review-identity-request-submission')).toBeEnabled();
      expect(screen.queryByTestId('review-case-approve')).toBeNull();

      const submitted = structuredClone(inspected);
      Object.assign(submitted.verification!, {
        state: 'SUBMITTED',
        submittedAt: STAMP,
        blockedReason: null,
        availableActions: ['approve'],
      });
      result.update(submitted);
      expect(screen.getByTestId('review-case-approve')).toBeEnabled();
      fireEvent.click(screen.getByTestId('review-case-approve'));
      expect(screen.getByTestId('review-case-confirm')).toBeDisabled();
      fireEvent.click(screen.getByTestId('review-identity-inspection-confirm'));
      expect(screen.getByTestId('review-case-confirm')).toBeEnabled();
      expect(mock.history.get).toHaveLength(1);
      expect(mock.history.post).toHaveLength(1);

      const replaced = structuredClone(submitted);
      replaced.verification!.documents[0].id = 'replacement';
      result.update(replaced);
      expect(screen.getByTestId('review-case-confirm')).toBeDisabled();
    },
  );

  it.each(['application/pdf', 'image/svg+xml', 'image/png', 'text/html'])(
    'refuses %s returned by the JPEG-only manual preview route',
    async (type) => {
      mock.onGet(previewPath).reply(200, new Blob(['unexpected'], { type }));
      setup(manualFixture());
      fireEvent.click(screen.getByTestId('review-evidence-document-1'));
      expect(await screen.findByRole('alert')).toHaveTextContent('could not be displayed');
      expect(screen.getByTestId('identity-manual-confirm')).toBeDisabled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each([
    { scanState: 'QUARANTINED' },
    { scanState: 'REJECTED' },
    { retentionState: 'ERASING' },
    { detectedMimeType: 'application/pdf' },
    { viewable: true },
    { manualReview: undefined },
  ] as const)('does not trust inconsistent metadata %o', (patch) => {
    const review = manualFixture();
    Object.assign(review.verification!.documents[0], patch);
    setup(review);
    expect(screen.getByTestId('review-evidence-document-1')).toBeDisabled();
    expect(mock.history.get).toHaveLength(0);
  });

  it.each([
    ['BUSINESS_REGISTRATION', 'image/jpeg'],
    ['INDIVIDUAL_IDENTITY', 'application/pdf'],
  ] as const)(
    'keeps refreshing %s %s alongside a manual review when ClamAV is enabled',
    (kind, detectedMimeType) => {
      const review = manualFixture();
      const kase = review.verification!;
      kase.scanWorkerEnabled = true;
      kase.documents[0].manualReview = 'CONFIRMED';
      kase.documents[0].kind = 'AUTHORIZED_REPRESENTATIVE_IDENTITY';
      kase.requirements[0].kind = kase.documents[0].kind;
      kase.documents.push({
        ...evidence,
        id: 'automatic',
        scanState: 'PENDING',
        viewable: false,
        kind,
        detectedMimeType,
      });
      kase.requirements.push({ ...kase.requirements[0], kind });
      setup(review);
      expect(screen.getByTestId('review-identity-next-step')).toHaveAttribute(
        'data-step',
        'scanning',
      );
      expect(screen.getByTestId('review-evidence-automatic')).toBeDisabled();
      expect(identityScanRefreshInterval(kase)).toBe(IDENTITY_SCAN_REFRESH_MS);
      expect(mock.history.get).toHaveLength(0);
    },
  );

  it('discards the manual preview when permission is revoked, without fetching the original', async () => {
    const review = manualFixture();
    const result = setup(review);
    await open();
    fireEvent.load(screen.getByTestId('identity-evidence-image'));
    const revoked = structuredClone(review);
    revoked.permissions.canDecide = false;
    result.update(revoked);
    expect(screen.getByTestId('identity-manual-confirm')).toBeDisabled();
    expect(screen.queryByTestId('identity-evidence-image')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    expect(mock.history.get).toHaveLength(1);
    expect(mock.history.post).toHaveLength(0);
    result.update(review);
    await screen.findByTestId('identity-evidence-image');
    expect(screen.getByTestId('identity-manual-confirm')).toBeDisabled();
    expect(mock.history.get.map(({ url }) => url)).toEqual([previewPath, previewPath]);
  });

  it('requires a new inspection on reopening and cannot confirm after a failed manual review', async () => {
    const review = manualFixture();
    review.verification!.documents[0].scanState = 'SCAN_FAILED';
    mock.onPost(confirmPath).reply(409, {});
    setup(review);
    await open();
    fireEvent.load(screen.getByTestId('identity-evidence-image'));
    close();
    await open();
    expect(screen.getByTestId('identity-manual-confirm')).toBeDisabled();
    fireEvent.load(screen.getByTestId('identity-evidence-image'));
    fireEvent.click(screen.getByTestId('identity-manual-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent('refresh the case');
    expect(screen.getByTestId('identity-manual-confirm')).toBeDisabled();
    expect(mock.history.post).toHaveLength(1);
  });
});
