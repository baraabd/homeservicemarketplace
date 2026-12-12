import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ProviderOnboardingDraftView } from '@homeservicemarketplace/contracts';
import { LockKeyhole, ShieldCheck } from 'lucide-react';

import { isPlausibleE164, normalisePhoneNumber } from '../../../../lib/provider/phone-format';
import { phoneCountryDisplay, toE164Phone } from '../../../../lib/phone-identity';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { PhoneIdentityField } from '../../../components/auth/PhoneIdentityField';
import { CountryFlag } from '../../../components/auth/CountryFlag';
import { useOnboardingDraft } from '../../../hooks/provider/useProviderOnboarding';
import { useVerifiedLoginPhone } from '../../../hooks/provider/useVerifiedLoginPhone';
import {
  useOnboardingAutosave,
  useOnboardingStepAutosave,
} from '../autosave/ProviderOnboardingAutosaveProvider';
import { AvatarUploader } from '../avatar/AvatarUploader';
import { BASICS_COPY, type Lang } from '../copy/basics-copy';
import { ProviderErrorState, ProviderSkeleton, ProviderTextInput } from '../../provider-ui';

// Sprint 9B.17 — V2 Task 1: the basics, and the photo.
// Sprint 09B.29 Phase 5 — migrated to Provider UI against the approved
// prototype screen `basics` ("Basic details", task 1 of 6).
//
// THE APPROVED SCREEN IS THREE THINGS, IN THIS ORDER
//
//   the photo     an upload surface — camera or gallery — FIRST
//   the name      the name customers see
//   the phone     the verified login number, read-only when one exists
//
// WHAT WAS REMOVED, AND ON WHOSE AUTHORITY
//
// The provider-type chooser (individual/business), its confirmation dialog and
// the legal-business-name field are gone. Ruling C1 makes `providerType` a
// SERVER-side default — INDIVIDUAL, written only when absent while creating a
// new V2 draft — and puts the business path on a later approved surface. The
// ruling says in terms: do not add provider-type, legal-business-name or
// duplicate professional-title controls to the approved onboarding screens.
//
// That is a behaviour change, not a tidy-up, so it is worth being explicit
// about what it does NOT do: nothing is deleted server-side. A provider whose
// profile already says BUSINESS keeps it, keeps their legal name, and keeps
// every document they have sent. The screen stops asking a question the
// approved design does not ask, and the server stops needing it answered here.
//
// WHAT IS DELIBERATELY STILL NOT HERE
//
//   the address     Where a provider works is the WORK_AREA task, and it is a
//                   city and a radius, not a street.
//   an image URL    Replaced by a real presigned upload in Phase 4.
//   phone proof     Supplied by the authenticated account, never by the form.
//
// BEHAVIOUR IS UNCHANGED BY THE MIGRATION: same step ownership, same version
// handshake through the shared coordinator, same keystroke-commit contract,
// same exit tracking for the photo, same stable test ids.

interface BasicsTaskScreenProps {
  view: ProviderOnboardingDraftView;
  lang: Lang;
  /** False while the application is locked (submitted and not withdrawn). */
  editable: boolean;
}

export function BasicsTaskScreen({ view, lang, editable }: BasicsTaskScreenProps) {
  const copy = BASICS_COPY[lang];
  const qc = useQueryClient();

  // Sprint 09B.29 Phase 4 — the photo upload joins the exit contract, and
  // this screen is where the two meet: it already holds the coordinator, and
  // AvatarUploader stays a component that does not care where it is mounted.
  const { trackExternalWork } = useOnboardingAutosave();
  const identityAutosave = useOnboardingStepAutosave('IDENTITY');
  const loginPhone = useVerifiedLoginPhone();

  const data = view.data;
  const [displayName, setDisplayName] = useState(data.displayName ?? '');
  const [phone, setPhone] = useState(data.phoneNumber ?? '');
  const [phoneCountry, setPhoneCountry] = useState(() => {
    const stored = data.phoneNumber ?? '';
    // Work location can suggest the country only for a new empty phone field.
    // Existing numbers, especially shared prefixes, keep their own identity.
    return (
      phoneCountryDisplay('', stored).country?.iso2 ??
      (stored.trim() ? '' : (data.serviceAreaCountryCode ?? ''))
    );
  });
  const [phoneTouched, setPhoneTouched] = useState(false);
  // /me is authoritative even while a cached draft still contains an older
  // profile contact. The draft fallback also supports a session restoring /me.
  const lockedPhone = loginPhone ?? (data.phoneVerified ? data.phoneNumber : null);
  const verifiedPhone = Boolean(lockedPhone);

  const seed = useCallback(
    (next: unknown) => {
      qc.setQueryData(providerQueryKeys.onboarding.draft(), next);
    },
    [qc],
  );

  // The photo is the only field with a save path of its own, because it is the
  // only one whose value the server has to go and look at before accepting.
  const onAvatarSaved = useCallback((next: unknown) => seed(next), [seed]);

  const phoneError = useMemo(() => {
    if (verifiedPhone || !phoneTouched || phone.trim() === '') return null;
    return isPlausibleE164(toE164Phone(phoneCountry, normalisePhoneNumber(phone)))
      ? null
      : copy.phoneInvalid;
  }, [copy.phoneInvalid, phone, phoneCountry, phoneTouched, verifiedPhone]);

  // One step owns every field on this screen now that provider type has moved
  // server-side, so there is one status rather than a merge of two — and since
  // Phase 5A it is reported by the approved sticky bar rather than by a line
  // inside the form, so this screen no longer renders it itself.

  /**
   * Never write an empty display name: the column is NOT NULL and the server
   * refuses it, so sending it would turn a blank field into an error banner
   * the provider cannot act on.
   */
  const commitDisplayName = (next: string) => {
    if (next.trim() !== '') identityAutosave.save({ displayName: next });
  };

  /**
   * A number the server would refuse is not sent. Clearing IS a real
   * intention, so an empty value still writes null — the provider is removing
   * something they already said. A half-typed number is therefore NOT queued,
   * which is why the phone field can still show "Saved" from an earlier write
   * while an invalid number is on screen; the inline error speaks for that.
   */
  const commitPhone = (next: string, country = phoneCountry) => {
    if (verifiedPhone) return;
    setPhoneTouched(true);
    const canonical = toE164Phone(country, normalisePhoneNumber(next));
    if (next.trim() === '' || isPlausibleE164(canonical)) {
      identityAutosave.save({ phoneNumber: next.trim() === '' ? null : canonical });
    }
  };

  return (
    <div className="flex flex-col gap-[18px]" data-testid="basics-task">
      {/* ── Photo, first, as the approved screen has it ─────────────────── */}
      <AvatarUploader
        imageUrl={data.profileImageUrl ?? null}
        version={view.version}
        lang={lang}
        onSaved={onAvatarSaved}
        trackWork={trackExternalWork}
        disabled={!editable}
      />

      {/* ── The name customers see ──────────────────────────────────────── */}
      <ProviderTextInput
        label={copy.displayName}
        data-testid="field-displayName"
        data-review-field="displayName"
        value={displayName}
        disabled={!editable}
        autoComplete="name"
        onChange={(event) => {
          setDisplayName(event.target.value);
          // Sprint 9B.28 — the coordinator hears about the keystroke NOW.
          //
          // It debounces, so typing a sentence is still one write. What this
          // changes is that the status goes `dirty` on the first character
          // instead of showing the PREVIOUS write's "Saved" until blur — and
          // that an exit taken without blurring still has the text to flush.
          commitDisplayName(event.target.value);
        }}
        // Still on blur as well: leaving a field commits it rather than waiting
        // out a timer the provider cannot see.
        onBlur={() => commitDisplayName(displayName)}
      />

      {/* ── Phone ───────────────────────────────────────────────────────── */}
      <section className="min-w-0 rounded-2xl border border-pv-border bg-pv-surface p-3">
        {verifiedPhone ? (
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center justify-between gap-2 text-pv-accent-hover">
              <span className="inline-flex items-center gap-2 text-pv-label font-bold">
                <ShieldCheck size={18} aria-hidden="true" />
                {copy.verifiedLoginPhone}
              </span>
              <CountryFlag iso2={phoneCountryDisplay('', lockedPhone ?? '').country?.iso2} />
            </div>
            <ProviderTextInput
              label={copy.phone}
              hint={copy.phoneVerified}
              data-testid="field-phoneNumber"
              data-review-field="phoneNumber"
              type="tel"
              inputMode="tel"
              value={lockedPhone ?? ''}
              disabled={!editable}
              readOnly
              dir="ltr"
              autoComplete="tel"
            />
            <p className="flex items-start gap-2 text-pv-help leading-pv-help text-pv-muted">
              <LockKeyhole size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              {copy.phoneCountryIndependent}
            </p>
          </div>
        ) : (
          <PhoneIdentityField
            experience="provider"
            numberLabel={copy.phone}
            numberHint={copy.phoneNotVerified}
            inputTestId="field-phoneNumber"
            reviewField="phoneNumber"
            countryCode={phoneCountry}
            onCountryChange={setPhoneCountry}
            localNumber={phone}
            onNumberChange={setPhone}
            onValueChange={({ countryCode, localNumber }) => commitPhone(localNumber, countryCode)}
            onNumberBlur={() => commitPhone(phone)}
            disabled={!editable}
            error={phoneError ?? undefined}
          />
        )}
      </section>
    </div>
  );
}

/**
 * The route-level wrapper: fetch, guard, then render.
 *
 * A separate component rather than a branch inside the task route, because the
 * draft query must only run for the task that needs it — hooks cannot be
 * conditional, and every other task screen has no business fetching the whole
 * application.
 *
 * The draft is the SAME resource the Sprint 8 wizard reads, which is what
 * makes the version contract here a real one rather than a second, parallel
 * notion of "current".
 */
export function BasicsTask({ lang }: { lang: Lang }) {
  const draft = useOnboardingDraft();
  const copy = BASICS_COPY[lang];

  if (!draft.isFetched) {
    return <ProviderSkeleton label={copy.saving} />;
  }

  // The SHAPE, not merely presence. A 200 carrying something that is not a
  // draft — a proxy's error envelope, an older API, a misrouted stub — would
  // otherwise reach the form, which reads `view.data.displayName` and throws,
  // taking the whole task screen down with it. A form that cannot load should
  // say so, not disappear.
  const view = draft.data;
  const usable = view && typeof view.version === 'number' && view.data !== undefined;

  if (!usable) {
    return <ProviderErrorState title={copy.saveFailed} testId="basics-load-failed" />;
  }

  // `editable` is the server's word, not a guess: a submitted application is
  // locked until it is withdrawn, and rendering live inputs over a locked
  // application would collect edits every save then rejects.
  return <BasicsTaskScreen view={view} lang={lang} editable={view.editable} />;
}
