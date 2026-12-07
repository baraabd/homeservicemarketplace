import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type {
  ProviderProfileCorrection,
  ProviderProfileCorrectionValues,
  SubmitProviderProfileCorrection,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import {
  getProviderProfileCorrections,
  providerProfileCorrectionsKey,
  submitProviderProfileCorrection,
} from '../../../lib/provider/provider-profile-corrections-api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import {
  CORRECTION_COPY,
  CORRECTION_FIELDS,
  CORRECTION_STATUS,
  correctionError,
  type CorrectionLanguage,
} from './copy';

const cardClass =
  'rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800';
const buttonClass =
  'min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50';
const inputClass =
  'w-full min-h-12 rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white disabled:opacity-60';

export function ProviderProfileCorrections() {
  const { lang } = useLang();
  const client = useQueryClient();
  const copy = CORRECTION_COPY[lang];
  const query = useQuery({
    queryKey: providerProfileCorrectionsKey,
    queryFn: ({ signal }) => getProviderProfileCorrections(signal),
    staleTime: 0,
    retry: false,
  });
  const observedApproval = useRef<string | null>(null);
  const approvedRevision =
    !query.isError && query.data?.requests.some((request) => request.status === 'APPROVED')
      ? JSON.stringify([
          query.data.providerProfileId,
          ...query.data.requests
            .filter((request) => request.status === 'APPROVED')
            .map((request) => [request.id, request.revision]),
        ])
      : null;
  useEffect(() => {
    if (!approvedRevision || observedApproval.current === approvedRevision) return;
    observedApproval.current = approvedRevision;
    void client.invalidateQueries({ queryKey: providerQueryKeys.profile.root });
    void client.invalidateQueries({ queryKey: providerQueryKeys.onboarding.root });
  }, [approvedRevision, client]);
  return (
    <section
      className="absolute inset-0 overflow-y-auto bg-slate-50 p-4 text-slate-900 dark:bg-slate-900 dark:text-white"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      aria-labelledby="profile-corrections-heading"
    >
      <div className="mx-auto grid max-w-3xl gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <Link className={buttonClass} to="/provider/profile">
            {copy.back}
          </Link>
          <button
            type="button"
            className={buttonClass}
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {copy.refresh}
          </button>
        </header>
        <h1 id="profile-corrections-heading" className="text-xl font-bold">
          {copy.title}
        </h1>
        <p className="text-sm leading-7">{copy.hint}</p>
        {query.isPending ? <p role="status">{copy.loading}</p> : null}
        {query.isError ? (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
            {correctionError(query.error, lang, copy.failed)}
          </p>
        ) : null}
        {query.data && !query.isError ? (
          <>
            <section className={cardClass} aria-label={copy.current}>
              <h2 className="mb-3 font-bold">{copy.current}</h2>
              <CorrectionValues values={query.data.current} lang={lang} />
            </section>
            {query.data.requests.length === 0 ? <p className={cardClass}>{copy.empty}</p> : null}
            {query.data.requests.map((row) => (
              <section
                key={row.id}
                className={cardClass}
                data-testid={`provider-correction-${row.id}`}
                aria-label={CORRECTION_STATUS[row.status][lang]}
              >
                <h2 className="font-bold" aria-live="polite">
                  {CORRECTION_STATUS[row.status][lang]}
                </h2>
                <p className="mt-3 text-sm font-semibold">{copy.reason}</p>
                <p className="mb-3 whitespace-pre-wrap break-words leading-7">
                  {row.providerMessage}
                </p>
                {row.proposedValues ? (
                  <div className="my-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <h3 className="mb-2 font-semibold">{copy.proposal}</h3>
                    <CorrectionValues values={row.proposedValues} lang={lang} />
                  </div>
                ) : null}
                {row.responseMessage ? (
                  <p className="my-3 whitespace-pre-wrap break-words">{row.responseMessage}</p>
                ) : null}
                {row.status === 'SUBMITTED' ? (
                  <p role="status" className="my-3 text-sm">
                    {copy.pending}
                  </p>
                ) : null}
                {row.status === 'REJECTED' ? <p className="my-3 text-sm">{copy.rejected}</p> : null}
                {row.decisionMessage ? (
                  <p className="my-3 whitespace-pre-wrap break-words">
                    <strong>{copy.decision}: </strong>
                    {row.decisionMessage}
                  </p>
                ) : null}
                {row.availableActions.includes('submit') ? (
                  <CorrectionForm
                    key={row.revision}
                    request={row}
                    current={query.data.current}
                    lang={lang}
                    readOnly={query.isFetching}
                    readVersion={query.dataUpdatedAt}
                  />
                ) : null}
              </section>
            ))}
            {query.data.historyTruncated ? <p className="text-sm">{copy.history}</p> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

function CorrectionValues({
  values,
  lang,
}: {
  values: Partial<ProviderProfileCorrectionValues>;
  lang: CorrectionLanguage;
}) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {Object.entries(CORRECTION_FIELDS)
        .filter(([field]) => field in values)
        .map(([field, label]) => (
          <div key={field} className="min-w-0">
            <dt className="text-sm text-slate-600 dark:text-slate-300">{label[lang]}</dt>
            <dd className="whitespace-pre-wrap break-words">
              {values[field as keyof ProviderProfileCorrectionValues] ??
                CORRECTION_COPY[lang].missing}
            </dd>
          </div>
        ))}
    </dl>
  );
}

function CorrectionForm({
  request,
  current,
  lang,
  readOnly,
  readVersion,
}: {
  request: ProviderProfileCorrection;
  current: ProviderProfileCorrectionValues;
  lang: CorrectionLanguage;
  readOnly: boolean;
  readVersion: number;
}) {
  const id = useId();
  const copy = CORRECTION_COPY[lang];
  const client = useQueryClient();
  const [values, setValues] = useState(() =>
    Object.fromEntries(request.fields.map((field) => [field, String(current[field] ?? '')])),
  );
  const [message, setMessage] = useState('');
  const [validation, setValidation] = useState('');
  // Retrying an uncertain network response repeats the same command; editing
  // its payload creates a new key. The server verifies both key and revision.
  const command = useRef<{ signature: string; key: string } | null>(null);
  const [attemptedReadVersion, setAttemptedReadVersion] = useState<number | null>(null);
  const mutation = useMutation({
    mutationFn: (body: SubmitProviderProfileCorrection) =>
      submitProviderProfileCorrection(request.id, body),
    onSuccess: ({ view }) => client.setQueryData(providerProfileCorrectionsKey, view),
  });
  const failureStatus = (mutation.error as { response?: { status?: number } } | null)?.response
    ?.status;
  const terminalFailure = mutation.isError && [401, 403, 409].includes(failureStatus ?? 0);
  const needsFreshRead = terminalFailure && attemptedReadVersion === readVersion;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      readOnly ||
      mutation.isPending ||
      needsFreshRead ||
      !request.availableActions.includes('submit')
    )
      return;
    const proposed: Partial<ProviderProfileCorrectionValues> = {};
    for (const field of request.fields) {
      const text = values[field]?.trim() ?? '';
      if (field === 'yearsOfExperience') proposed[field] = text === '' ? null : Number(text);
      else if (field === 'displayName') proposed[field] = text;
      else proposed[field] = text || null;
    }
    if (
      request.fields.includes('yearsOfExperience') &&
      proposed.yearsOfExperience === null &&
      proposed.professionSince === null
    ) {
      setValidation(copy.experienceRequired);
      return;
    }
    setValidation('');
    const payload = {
      expectedRevision: request.revision,
      values: proposed,
      ...(message.trim() ? { responseMessage: message.trim() } : {}),
    };
    const signature = JSON.stringify(payload);
    if (command.current?.signature !== signature)
      command.current = { signature, key: crypto.randomUUID() };
    setAttemptedReadVersion(readVersion);
    mutation.mutate({ ...payload, idempotencyKey: command.current.key });
  };
  return (
    <form className="mt-4 grid gap-4" onSubmit={submit}>
      <fieldset
        disabled={readOnly || mutation.isPending || needsFreshRead}
        className="grid min-w-0 gap-4"
      >
        {request.fields.map((field) => (
          <div key={field}>
            <label htmlFor={`${id}-${field}`} className="mb-2 block text-sm font-semibold">
              {CORRECTION_FIELDS[field][lang]}
            </label>
            {field === 'bio' ? (
              <textarea
                id={`${id}-${field}`}
                className={inputClass}
                value={values[field]}
                maxLength={500}
                rows={4}
                onChange={(event) => setValues({ ...values, [field]: event.target.value })}
              />
            ) : (
              <input
                id={`${id}-${field}`}
                className={inputClass}
                value={values[field]}
                type={
                  field === 'yearsOfExperience'
                    ? 'number'
                    : field === 'professionSince'
                      ? 'date'
                      : 'text'
                }
                min={field === 'yearsOfExperience' ? 0 : undefined}
                max={
                  field === 'yearsOfExperience'
                    ? 80
                    : field === 'professionSince'
                      ? new Date().toISOString().slice(0, 10)
                      : undefined
                }
                step={field === 'yearsOfExperience' ? 1 : undefined}
                maxLength={field === 'displayName' ? 80 : field === 'headline' ? 120 : undefined}
                required={field === 'displayName'}
                onChange={(event) => setValues({ ...values, [field]: event.target.value })}
              />
            )}
          </div>
        ))}
        {request.fields.includes('yearsOfExperience') ? (
          <p className="text-sm">{copy.experienceHint}</p>
        ) : null}
        <div>
          <label htmlFor={`${id}-response`} className="mb-2 block text-sm font-semibold">
            {copy.response}
          </label>
          <textarea
            id={`${id}-response`}
            className={inputClass}
            value={message}
            maxLength={2000}
            rows={3}
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
        <button type="submit" className={`${buttonClass} bg-blue-700 text-white`}>
          {mutation.isPending ? copy.submitting : copy.submit}
        </button>
      </fieldset>
      {validation ? (
        <p role="alert" className="text-sm text-red-700">
          {validation}
        </p>
      ) : null}
      {mutation.isError && (!terminalFailure || needsFreshRead) ? (
        <p role="alert" className="text-sm text-red-700">
          {correctionError(mutation.error, lang, copy.saveFailed)}
        </p>
      ) : null}
    </form>
  );
}
