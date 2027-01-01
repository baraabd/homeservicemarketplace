import { EmailChange } from './EmailChange';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import {
  ChevronLeft,
  ChevronRight,
  User,
  Phone,
  Mail,
  MapPin,
  CheckCircle2,
  Wrench,
} from 'lucide-react';
import { isAnnualMarket, PROVIDER_BIO_MAX_LENGTH } from '@homeservicemarketplace/contracts';
import { SpecialtyManagerScreen } from '../../features/specialties/SpecialtyManagerScreen';
import { useSpecialtyApplications } from '../../features/specialties/useSpecialtyApplications';
import { ProviderAvatar, ProviderProfilePreview } from '../provider/ProviderProfilePreview';
import { useLang } from '../../i18n/LanguageContext';
import { TextField } from '../ds/TextField';
import { Button } from '../ds/Button';
import { useProfile, useUpdateProfile } from '../../hooks/seeker/useProfile';
import { useAuth } from '../../../lib/auth-provider';
import {
  useApplyForCategory,
  useProviderProfile,
  useUpdateProviderProfile,
} from '../../hooks/provider/useProviderProfile';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { countryName } from '../../features/provider-onboarding-v2/copy/market-copy';

// The page is shared between the Seeker app (`/home` → ProfileTab) and
// the Provider app (`/provider` → ProviderProfileScreen). Originally
// the page gated the skills picker + tone palette on
// `user.roles.includes('provider')` — but a single user can hold BOTH
// the customer + provider roles, so a dual-role user opening
// /home → Edit Profile would see the Provider blue theme + the Skills
// picker even though they're inside the Seeker app. The Seeker context
// must always render Seeker amber + hide skills. We solve this by
// taking the app context as an explicit prop from the caller — there's
// exactly one mount per app, so the caller knows the answer with
// certainty and the page never has to guess from URL or roles.
export type EditProfileAppContext = 'seeker' | 'provider';

interface EditProfilePageProps {
  onBack: () => void;
  /** Which app shell mounted this page. Drives tone palette + whether
   *  the provider-only Skills picker is rendered + which side of the
   *  city field is the source of truth. */
  appContext: EditProfileAppContext;
}

type ProfileAccount = { userId?: string; email: string | null };

// Email is a compatibility key only for older profile responses. New responses
// carry the immutable account ID, including accounts with no email address.
function sameAccount(left: ProfileAccount | null, right: ProfileAccount): boolean {
  if (!left) return false;
  if (left.userId && right.userId) return left.userId === right.userId;
  return left.email !== null && left.email === right.email;
}

// Splits a single Full Name string into firstName / lastName for the
// PATCH payload. The backend stores them separately on the User row;
// the UI shows a single field for ergonomics. The split is "first
// token = firstName, the rest = lastName" — same heuristic the
// /v1/auth/me display path uses, so the round-trip is stable.
function splitName(name: string): { firstName: string; lastName: string } {
  const trimmed = name.trim();
  if (!trimmed) return { firstName: '', lastName: '' };
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0]!, lastName: '' };
  return { firstName: parts[0]!, lastName: parts.slice(1).join(' ') };
}

export function EditProfilePage({ onBack, appContext }: EditProfilePageProps) {
  const { lang, dir } = useLang();
  const profileQuery = useProfile();
  const updateMut = useUpdateProfile();
  // Who is signed in. An edit is recorded against this account, so the first
  // profile answer can tell "this person's own profile, still loading" from
  // "someone else's profile" (R05 recovery; see the seeding effect).
  const { user: sessionUser, isDegraded, isLoading } = useAuth();
  const sessionAccount: ProfileAccount | null = sessionUser
    ? { userId: sessionUser.id, email: sessionUser.email }
    : null;

  // Provider-only fields are gated on APP CONTEXT, not on role. A
  // dual-role user opening /home → Edit Profile is in the Seeker
  // experience and must see the Seeker-only form. The provider hooks
  // are still called unconditionally (rules of hooks) but their data
  // is only read + their mutation is only fired when the page was
  // mounted from inside the Provider app.
  const isProviderContext = appContext === 'provider';
  const providerProfileQuery = useProviderProfile({ enabled: isProviderContext });
  const updateProviderMut = useUpdateProviderProfile();
  // Sprint 2 — adding a skill is an application, not a profile edit.
  const applyCategoryMut = useApplyForCategory();
  const categoriesQuery = useServiceCategories();

  // Tone palette. Seeker context keeps the historical amber identity;
  // Provider context uses the blue/indigo brand that matches the rest
  // of the Provider shell + the DS Button's `provider` tone.
  const accent = isProviderContext
    ? {
        fabBg: 'bg-blue-600',
        textLink: 'text-blue-600',
        pillActive: 'border-blue-600 bg-blue-600 text-white',
        pillIdleHover:
          'border-slate-200 bg-white text-slate-600 hover:border-blue-400 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-300',
        bioFocus: 'focus:border-blue-500',
        buttonTone: 'provider' as const,
      }
    : {
        fabBg: 'bg-amber-500',
        textLink: 'text-amber-600',
        pillActive: 'border-amber-500 bg-amber-500 text-white',
        pillIdleHover:
          'border-slate-200 bg-white text-slate-600 hover:border-amber-300 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-300',
        bioFocus: 'focus:border-amber-400',
        buttonTone: 'seeker' as const,
      };

  // Form state. We initialise empty so the form never renders the
  // legacy "Ahmed Al-Khalid / +966 / Riyadh / AK" hardcodes; the
  // useEffect below seeds from the server response once.
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [bio, setBio] = useState('');
  // Which fields the person has changed since the form last followed the
  // server. See the seeding effect below.
  const edited = useRef({ name: false, phone: false, city: false, bio: false });
  // The values on screen right now, readable from a save that started earlier.
  const current = useRef({ name, phone, city, bio });
  current.current = { name, phone, city, bio };
  // The `updatedAt` of the newest save this form has had acknowledged.
  const acknowledgedAt = useRef(0);
  // Whose profile the form was last seeded for.
  const seededFor = useRef<ProfileAccount | null>(null);
  // The signed-in account that made the edits in `edited`; null when an edit
  // was made before the session was known.
  const editedBy = useRef<ProfileAccount | null>(null);
  // Bumped after a successful save so the form follows the server again.
  const [seedGeneration, setSeedGeneration] = useState(0);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const profile = profileQuery.data?.profile ?? null;
  // In Seeker context the provider profile data is irrelevant — even
  // if the dual-role user has one, the Seeker form must not seed from
  // it (city should track User.city, not ProviderProfile.serviceAreaCity).
  const providerProfile = isProviderContext ? (providerProfileQuery.data?.profile ?? null) : null;
  const annualSkills = !!providerProfile && isAnnualMarket(providerProfile);
  const history = useSpecialtyApplications(annualSkills ? providerProfile?.id : undefined);
  const maximum = history.data?.rules?.maxSpecialties;
  const workAreaNeedsReview = providerProfile?.serviceAreaValidation === 'REVIEW_REQUIRED';
  const email = profile?.email ?? '';
  const initials = profile?.initials ?? '';
  const avatarUrl = profile?.avatarUrl;
  const bioLimit = isProviderContext ? PROVIDER_BIO_MAX_LENGTH : 500;
  const sourceBio = isProviderContext ? providerProfile?.bio : profile?.bio;
  const firstService = providerProfile?.serviceCategories[0];
  const profession =
    providerProfile?.headline?.trim() ||
    (lang === 'ar' ? firstService?.labelAr : firstService?.labelEn);

  const categories = useMemo(
    () => (categoriesQuery.data ?? []).filter((category) => category.isLeaf),
    [categoriesQuery.data],
  );

  // Seed the form once the API responds. We DON'T overwrite on every
  // re-render of profileQuery.data — the user is mid-edit and we'd
  // clobber their typing. Re-seeding only fires on profile id /
  // updatedAt changes (i.e. after a save success when the cache
  // invalidates).
  //
  // Personal city belongs to the seeker profile. Approved work area is shown
  // separately and can change only through the administrator review route.
  //
  // A FIELD THE PERSON HAS EDITED IS NOT RE-SEEDED.
  //
  // `updatedAt` also changes without a save from this form: a background
  // refetch can land after the fields were typed, carrying a newer stamp
  // (registration and email verification both touch the row). Re-seeding
  // every field then replaced the typed name, phone and city with the stored
  // ones, and Save sent the OLD values back and reported success. Only fields
  // still showing what the server sent follow the server; an edited field
  // keeps its edit until a save succeeds, after which the server is followed
  // again.
  //
  // THREE ORDERINGS THIS HAS TO SURVIVE, each pinned by a test:
  //
  //   refetch lands after typing   the edited fields are skipped below.
  //   save acknowledged            only fields still holding the value that
  //                                was SUBMITTED stop being edits (see
  //                                handleSave); something typed while the save
  //                                was in flight is still an edit.
  //   an older answer lands late   a profile older than the newest save this
  //                                form has had acknowledged is ignored, so it
  //                                cannot put the previous values back.
  useEffect(() => {
    if (!profile) return;
    // Another account's edits are not this account's edits.
    //
    // The FIRST answer is not a switch of account. The form is editable while
    // it is still loading, and treating the first answer as a switch cleared
    // what the person had already typed, then overwrote it with the stored
    // value (R05 recovery: a typed name was saved back as the registration
    // name). Edits survive the first answer only when the account that made
    // them, the account signed in now and the profile's own account are the
    // same. An edit made before the session was known, or by someone else,
    // is still cleared.
    if (!sameAccount(seededFor.current, profile)) {
      const firstAnswer = seededFor.current === null;
      const ownEditsStillLoading =
        firstAnswer &&
        sameAccount(editedBy.current, profile) &&
        sameAccount(sessionAccount, profile);
      if (!ownEditsStillLoading) {
        edited.current = { name: false, phone: false, city: false, bio: false };
        editedBy.current = null;
        acknowledgedAt.current = 0;
      }
    }
    seededFor.current = { userId: profile.userId, email: profile.email };
    const stamp = Date.parse(profile.updatedAt);
    if (Number.isFinite(stamp) && stamp < acknowledgedAt.current) return;

    const touched = edited.current;
    if (!touched.name) setName(profile.displayName);
    if (!touched.phone) setPhone(profile.phoneNumber ?? '');
    if (!touched.bio) setBio(sourceBio ?? '');
    if (!touched.city) setCity(profile.city ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    profile?.userId,
    profile?.email,
    profile?.updatedAt,
    providerProfile?.updatedAt,
    sourceBio,
    seedGeneration,
  ]);

  // Seed the skills selection from the provider profile when it lands.
  //
  // Only APPROVED categories seed the selection. A pending one is not a
  // selected skill — it is a request awaiting a decision — and seeding it here
  // would make the pill look like something the provider already has.
  useEffect(() => {
    if (!providerProfile) return;
    setSelectedCategoryIds(providerProfile.serviceCategories.map((c) => c.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    providerProfile?.id,
    providerProfile?.updatedAt,
    providerProfile?.serviceCategories,
    providerProfile?.pendingCategories,
  ]);

  // Categories with an admin decision outstanding. Rendered as their own,
  // non-interactive state: there is nothing useful for the provider to do with
  // one until an admin acts.
  const pendingCategoryIds = useMemo(
    () => new Set((providerProfile?.pendingCategories ?? []).map((c) => c.id)),
    [providerProfile?.pendingCategories],
  );

  // What the provider currently holds, as opposed to what they have ticked.
  const approvedCategoryIds = useMemo(
    () => new Set((providerProfile?.serviceCategories ?? []).map((c) => c.id)),
    [providerProfile?.serviceCategories],
  );

  const replacing = new Set(
    (history.data?.items ?? []).flatMap((item) =>
      item.status === 'PENDING' && !item.supersededAt && item.specialty?.replacesCategoryId
        ? [item.specialty.replacesCategoryId]
        : [],
    ),
  );
  const pendingSlots = Math.max(0, pendingCategoryIds.size - replacing.size);
  const count = selectedCategoryIds.length + pendingSlots;
  const atLimit = maximum != null && count >= maximum;

  const toggleCategory = (id: string): void => {
    // A category already awaiting review is not togglable — there is no
    // withdraw endpoint, and letting the pill flip would imply one exists.
    if (pendingCategoryIds.has(id)) return;
    setSelectedCategoryIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  };

  const handleCityChange = (next: string): void => {
    edited.current.city = true;
    editedBy.current = sessionAccount;
    setCity(next);
  };

  // Real PATCH flow. The legacy 1.4s setTimeout animation has been
  // replaced with the actual mutations:
  //   - PATCH /v1/me/profile — account name + phone, with personal city and bio in seeker mode
  //   - PATCH /v1/me/provider/profile — provider bio and held categoryIds in provider mode
  // For provider users both endpoints are hit IN PARALLEL via
  // Promise.all so the user only waits for the slower of the two.
  // Success only flips to "Saved" after BOTH resolve. Empty strings
  // become null on the seeker endpoint so the user can clear a field.
  const handleSave = async (): Promise<void> => {
    if (updateMut.isPending || updateProviderMut.isPending || applyCategoryMut.isPending) return;
    if (isProviderContext && !providerProfile) return;
    setSubmitError(null);
    const { firstName, lastName } = splitName(name);
    const trimmedPhone = phone.trim();
    const trimmedCity = city.trim();
    const trimmedBio = bio.trim();
    // Exactly what was on screen when this save began.
    const submitted = { name, phone, city, bio };

    try {
      const seekerSave = updateMut.mutateAsync({
        firstName,
        lastName,
        phoneNumber: trimmedPhone === '' ? null : trimmedPhone,
        ...(!isProviderContext ? { city: trimmedCity || null, bio: trimmedBio || null } : {}),
      });

      // Provider-only write — only fire when we're in the Provider
      // app context AND the user actually has a provider profile. The
      // Seeker app must NEVER trigger this PATCH even for a dual-role
      // user, otherwise editing seeker fields would silently overwrite
      // the provider's service categories.
      //
      // Work country, city and coordinates never travel with this mutation.
      // They belong to the separate request-and-review workflow, including
      // when an older API would still accept a direct area write.
      //
      // Sprint 2 — the two halves of a skill change go to different places.
      //
      // Removals are the provider's to make, so they ride along in the PATCH
      // as the narrowed category list. Additions are an admin decision, and
      // the PATCH now answers 403 to any id the provider does not already
      // hold — so a newly ticked pill becomes an APPLICATION instead.
      //
      // Sending only the intersection of "ticked" and "already approved" is
      // what keeps the PATCH within what the provider is allowed to do.
      const keptCategoryIds = selectedCategoryIds.filter((id) => approvedCategoryIds.has(id));
      const requestedCategoryIds = selectedCategoryIds.filter(
        (id) => !approvedCategoryIds.has(id) && !pendingCategoryIds.has(id),
      );

      // Pair additions with explicitly deselected skills. The server swaps
      // the pair in one transaction on approval. A decline keeps the old skill.
      const replacements = annualSkills
        ? [...approvedCategoryIds]
            .filter((id) => !selectedCategoryIds.includes(id))
            .slice(0, requestedCategoryIds.length)
        : [];
      const providerSave =
        isProviderContext && providerProfile
          ? updateProviderMut.mutateAsync({
              categoryIds: [...keptCategoryIds, ...replacements],
              ...(edited.current.bio ? { bio: trimmedBio || null } : {}),
            })
          : Promise.resolve(null);

      const [seekerAck] = await Promise.all([seekerSave, providerSave]);

      // Applications go out after the profile save resolves, and one at a
      // time. Firing them in parallel with the PATCH would mean a rejected
      // profile edit still left applications queued, which is confusing to
      // undo; sequential also keeps the error attributable to a category.
      for (const [index, categoryId] of requestedCategoryIds.entries()) {
        const replacesCategoryId = replacements[index];
        await applyCategoryMut.mutateAsync({
          categoryId,
          ...(replacesCategoryId ? { replacesCategoryId } : {}),
        });
      }

      // Saved. A field still holding the value that was submitted is no
      // longer an edit, so it follows the server again, including anything
      // the server normalised. A field changed WHILE the save was in flight
      // was not part of this save and stays an edit.
      const acknowledged = Date.parse(seekerAck.profile.updatedAt);
      if (Number.isFinite(acknowledged)) {
        acknowledgedAt.current = Math.max(acknowledgedAt.current, acknowledged);
      }
      for (const field of ['name', 'phone', 'city', 'bio'] as const) {
        if (current.current[field] === submitted[field]) edited.current[field] = false;
      }
      setSeedGeneration((generation) => generation + 1);
      setSaved(true);
      // Brief visual confirmation, then return to the default state
      // so the user can continue editing if they want.
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      const response = isAxiosError<{ error?: { details?: { reason?: string } } }>(err)
        ? err.response
        : undefined;
      const status = response?.status;
      if (
        status === 409 &&
        response?.data?.error?.details?.reason === 'PROFILE_CORRECTION_REQUIRES_APPROVAL'
      ) {
        setSubmitError(
          lang === 'ar'
            ? 'هناك طلب تصحيح قيد المراجعة. راجع طلبات تصحيح بياناتك قبل تعديل النبذة.'
            : 'A profile correction is pending. Check your correction requests before changing your bio.',
        );
      } else if (status === 409 && annualSkills) {
        setSubmitError(
          lang === 'ar'
            ? 'تغيّرت حالة التخصصات أو بلغت حد الباقة. راجع الطلبات المعلّقة وحدّث الصفحة.'
            : 'Your specialties changed or the plan limit was reached. Check pending applications and refresh.',
        );
        void history.refetch();
        void providerProfileQuery.refetch();
      } else if (status === 400) {
        setSubmitError(
          lang === 'ar'
            ? 'تعذر حفظ التغييرات. تحقق من البيانات وحاول مرة أخرى.'
            : "We couldn't save those changes. Check your input and try again.",
        );
      } else if (status === 401) {
        setSubmitError(
          lang === 'ar'
            ? 'انتهت الجلسة. حاول تسجيل الدخول مرة أخرى.'
            : 'Your session has expired. Please log in again.',
        );
      } else {
        setSubmitError(
          lang === 'ar'
            ? 'تعذر حفظ التغييرات. حاول مرة أخرى.'
            : "We couldn't save those changes. Please try again.",
        );
      }
    }
  };

  const L = {
    title: lang === 'ar' ? 'تعديل الملف' : 'Edit Profile',
    name: lang === 'ar' ? 'الاسم الكامل' : 'Full Name',
    phone: lang === 'ar' ? 'رقم الجوال' : 'Phone Number',
    email: lang === 'ar' ? 'البريد الإلكتروني' : 'Email Address',
    city: lang === 'ar' ? 'المدينة' : 'City',
    workArea: lang === 'ar' ? 'منطقة العمل المعتمدة' : 'Approved work area',
    workAreaReview:
      lang === 'ar' ? 'منطقة العمل المحفوظة تحتاج مراجعة' : 'Saved work area needs review',
    workAreaReviewHint:
      lang === 'ar'
        ? 'دولة العمل أو المدينة المحفوظة غير متوافقة. اطلب تصحيح منطقة العمل لمراجعتها من الأدمن.'
        : 'Your saved work country or city could not be verified together. Request a work area correction for administrator review.',
    areaUnset: lang === 'ar' ? 'لم تُحدَّد منطقة العمل' : 'No work area set',
    areaLoading: lang === 'ar' ? 'جارٍ تحميل منطقة العمل…' : 'Loading your work area…',
    areaFailed: lang === 'ar' ? 'تعذر تحميل منطقة العمل.' : 'Could not load your work area.',
    areaHint:
      lang === 'ar'
        ? 'تغيير دولة العمل أو مدينته يحتاج موافقة الأدمن. تبقى منطقتك الحالية فعالة إلى حين الموافقة.'
        : 'Changing your work country or city needs administrator approval. Your current area stays active until approval.',
    areaChange: lang === 'ar' ? 'طلب تغيير منطقة العمل' : 'Request a work area change',
    bio: lang === 'ar' ? 'نبذة عنك' : 'Bio',
    bioHint: lang === 'ar' ? 'اكتب نبذة قصيرة…' : 'Write a short bio…',
    skills: lang === 'ar' ? 'مهاراتي' : 'My Skills',
    skillsHint:
      lang === 'ar'
        ? 'اختر التخصصات التي تقدمها. ستحدد الطلبات التي تتلقاها.'
        : 'Pick the categories you serve — drives which jobs reach you.',
    skillsLoading: lang === 'ar' ? 'جاري تحميل التخصصات…' : 'Loading categories…',
    skillPending: lang === 'ar' ? 'قيد المراجعة' : 'Pending review',
    skillsApprovalHint:
      lang === 'ar'
        ? 'تتم إضافة تخصص جديد بعد موافقة الإدارة. يمكنك إزالة تخصصاتك في أي وقت.'
        : 'New categories need admin approval. You can remove your own at any time.',
    saveBtn: lang === 'ar' ? 'حفظ التغييرات' : 'Save Changes',
    saved: lang === 'ar' ? 'تم الحفظ بنجاح ✓' : 'Saved successfully ✓',
    emailNote:
      lang === 'ar'
        ? 'لن يتغيّر بريدك إلا بعد تأكيد العنوان الجديد برمز تحقق.'
        : 'Your email changes only after you verify the new address with a code.',
  };

  const profileUnavailable = !profile || (isProviderContext && !providerProfile);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col bg-slate-50 dark:bg-slate-900"
      initial={{ x: dir === 'rtl' ? '-100%' : '100%' }}
      animate={{ x: 0 }}
      exit={{ x: dir === 'rtl' ? '-100%' : '100%' }}
      transition={{ type: 'spring', stiffness: 320, damping: 32 }}
    >
      {/* Header */}
      <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-100 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <button
            onClick={onBack}
            className="w-9 h-9 rounded-xl bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center active:scale-90 transition-all"
          >
            {dir === 'rtl' ? (
              <ChevronRight size={20} className="text-slate-700 dark:text-slate-300" />
            ) : (
              <ChevronLeft size={20} className="text-slate-700 dark:text-slate-300" />
            )}
          </button>
          <p
            className="text-slate-900 dark:text-white"
            style={{ fontSize: '16px', fontWeight: 800 }}
          >
            {L.title}
          </p>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-5" style={{ scrollbarWidth: 'none' }}>
        {/* Avatar authority: render what the server persisted. There is no
            seeker avatar mutation contract in R05, so no fake editor is exposed. */}
        <div className="flex flex-col items-center mb-8">
          {isProviderContext ? (
            <div
              aria-hidden="true"
              className="grid size-24 place-items-center overflow-hidden rounded-3xl bg-linear-to-br from-pv-hero-from to-pv-hero-to text-pv-hero font-bold text-pv-hero-fg shadow-lg"
            >
              <ProviderAvatar
                avatarUrl={providerProfile?.avatarUrl ?? null}
                displayName={providerProfile?.displayName ?? null}
              />
            </div>
          ) : avatarUrl ? (
            <img
              src={avatarUrl}
              alt=""
              data-testid="profile-avatar-image"
              className="w-24 h-24 rounded-3xl object-cover shadow-lg"
            />
          ) : (
            <div
              data-testid="profile-avatar-fallback"
              className="w-24 h-24 rounded-3xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shadow-lg"
            >
              <span className="text-white" style={{ fontSize: '28px', fontWeight: 800 }}>
                {initials}
              </span>
            </div>
          )}
        </div>

        {/* Form */}
        <div className="flex flex-col gap-4">
          <TextField
            label={L.name}
            value={name}
            onChange={(next) => {
              edited.current.name = true;
              editedBy.current = sessionAccount;
              setName(next);
            }}
            leadingIcon={<User size={16} />}
          />
          <TextField
            label={L.phone}
            type="tel"
            value={phone}
            onChange={(next) => {
              edited.current.phone = true;
              editedBy.current = sessionAccount;
              setPhone(next);
            }}
            leadingIcon={<Phone size={16} />}
          />
          <div className="relative">
            <TextField
              label={L.email}
              type="email"
              value={email}
              disabled
              leadingIcon={<Mail size={16} />}
            />
            <div className="mt-1 px-1">
              <p className="text-slate-400" style={{ fontSize: '11px' }}>
                {L.emailNote}
              </p>
              {sessionUser && profile && sameAccount(sessionAccount, profile) && (
                <EmailChange
                  key={sessionUser.id}
                  accountId={sessionUser.id}
                  hasEmail={!!email}
                  canRequest={!isLoading && !isDegraded && !updateMut.isPending}
                />
              )}
            </div>
          </div>
          {isProviderContext ? (
            <section
              className="grid gap-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-700"
              aria-label={workAreaNeedsReview ? L.workAreaReview : L.workArea}
            >
              <h2 className="font-semibold text-slate-700 dark:text-slate-200">
                {workAreaNeedsReview ? L.workAreaReview : L.workArea}
              </h2>
              {providerProfileQuery.isError ? (
                <p role="alert">{L.areaFailed}</p>
              ) : providerProfileQuery.isPending ? (
                <p role="status">{L.areaLoading}</p>
              ) : workAreaNeedsReview ? (
                <p role="status" data-testid="edit-profile-work-area-review">
                  {L.workAreaReviewHint}
                </p>
              ) : (
                <p data-testid="edit-profile-approved-work-area">
                  <bdi>
                    {[
                      providerProfile?.serviceAreaCity,
                      providerProfile?.serviceAreaCountryCode
                        ? countryName(providerProfile.serviceAreaCountryCode, lang)
                        : providerProfile?.serviceAreaCountry,
                    ]
                      .filter(Boolean)
                      .join(lang === 'ar' ? '، ' : ', ') || L.areaUnset}
                  </bdi>
                </p>
              )}
              <p className="text-sm text-slate-500 dark:text-slate-400">{L.areaHint}</p>
              <Link
                to="/provider/profile/work-area"
                className="inline-flex min-h-11 items-center rounded-xl font-semibold text-blue-700 underline dark:text-blue-300"
              >
                {L.areaChange}
              </Link>
            </section>
          ) : (
            <TextField
              label={L.city}
              value={city}
              onChange={handleCityChange}
              leadingIcon={<MapPin size={16} />}
            />
          )}

          {/* Phase 6 Step 2 — provider-only skills picker. Toggleable
              pills mirror the existing visual rhythm of the wizard's
              segment buttons + the financial-summary chips. Only the
              currently-selected skills are highlighted; tapping a pill
              toggles membership. The data flow:
                useServiceCategories() → catalog
                providerProfile.serviceCategories → seed selection
                selectedCategoryIds → handleSave → categoryIds payload
              In Seeker context this whole block is hidden — even if
              the user has the provider role, the Seeker app's Edit
              Profile must never expose Provider-only fields. */}
          {isProviderContext && (
            <div data-testid="edit-profile-skills">
              <p
                className="text-slate-600 dark:text-slate-300 mb-1"
                style={{ fontSize: '13px', fontWeight: 600 }}
              >
                {L.skills}
              </p>
              <p className="text-slate-400 dark:text-slate-500 mb-1" style={{ fontSize: '11px' }}>
                {L.skillsHint}
              </p>
              {annualSkills ? (
                <SpecialtyManagerScreen
                  lang={lang}
                  count={count}
                  history={history.data}
                  failed={history.isError}
                  retry={() => void history.refetch()}
                />
              ) : (
                <p
                  className="text-slate-400 dark:text-slate-500 mb-2.5"
                  style={{ fontSize: '11px' }}
                >
                  {L.skillsApprovalHint}
                </p>
              )}
              {categoriesQuery.isLoading && categories.length === 0 ? (
                <p className="text-slate-400" style={{ fontSize: '12px' }}>
                  {L.skillsLoading}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2" role="group" aria-label={L.skills}>
                  {categories.map((cat) => {
                    const pending = pendingCategoryIds.has(cat.id);
                    const active = pending || selectedCategoryIds.includes(cat.id);
                    const locked =
                      pending ||
                      replacing.has(cat.id) ||
                      applyCategoryMut.isPending ||
                      (annualSkills && (!history.data?.rules || (!active && atLimit)));
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => toggleCategory(cat.id)}
                        // A pending pill is inert: an application is already in
                        // the queue and there is nothing for the provider to
                        // toggle until an admin decides.
                        disabled={locked}
                        aria-pressed={active}
                        aria-disabled={locked || undefined}
                        data-testid={`skill-pill-${cat.slug}`}
                        data-pending={pending ? 'true' : undefined}
                        title={pending ? L.skillPending : undefined}
                        className={[
                          'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 border transition-all',
                          locked ? 'opacity-70 cursor-default border-dashed' : 'active:scale-95',
                          active ? accent.pillActive : accent.pillIdleHover,
                        ].join(' ')}
                        style={{ fontSize: '12px', fontWeight: 600 }}
                      >
                        <Wrench size={11} className={active ? 'text-white' : 'text-slate-400'} />
                        {lang === 'ar' ? cat.labelAr : cat.labelEn}
                        {/* The label carries the state for assistive tech too —
                            a dashed border alone is not an announcement. */}
                        {pending && (
                          <span style={{ fontSize: '10px', fontWeight: 500 }}>
                            · {L.skillPending}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Bio textarea */}
          <div>
            <p
              className="text-slate-600 dark:text-slate-300 mb-2"
              style={{ fontSize: '13px', fontWeight: 600 }}
            >
              {L.bio}
            </p>
            <textarea
              aria-label={L.bio}
              value={bio}
              onChange={(e) => {
                edited.current.bio = true;
                editedBy.current = sessionAccount;
                setBio(e.target.value);
              }}
              placeholder={L.bioHint}
              rows={3}
              maxLength={bioLimit}
              className={`w-full bg-white dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-600 rounded-2xl px-4 py-3 text-slate-700 dark:text-slate-200 placeholder-slate-400 outline-none ${accent.bioFocus} transition-colors resize-none`}
              style={{ fontSize: '14px' }}
            />
            <p className="text-end text-slate-400 mt-1" style={{ fontSize: '11px' }}>
              {bio.length}/{bioLimit}
            </p>
          </div>

          {providerProfile && (
            <ProviderProfilePreview
              lang={lang}
              displayName={providerProfile.displayName}
              avatarUrl={providerProfile.avatarUrl}
              headline={profession}
              city={workAreaNeedsReview ? null : providerProfile.serviceAreaCity}
              bio={bio}
            />
          )}

          {/* Inline error — set by handleSave on PATCH failure. The raw
              backend payload is never rendered. */}
          {submitError && (
            <div
              className="px-4 py-3 rounded-2xl bg-red-50 border border-red-100 text-red-700"
              style={{ fontSize: '13px', fontWeight: 600 }}
              role="alert"
            >
              {submitError}
            </div>
          )}
        </div>

        <div className="h-4" />
      </div>

      {/* Sticky footer */}
      <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-t border-slate-100 dark:border-slate-700 px-4 py-4 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
        {saved ? (
          <div className="flex items-center justify-center gap-2 py-3.5 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-700 rounded-2xl">
            <CheckCircle2 size={18} className="text-green-500" />
            <span
              className="text-green-700 dark:text-green-400"
              style={{ fontSize: '14px', fontWeight: 700 }}
            >
              {L.saved}
            </span>
          </div>
        ) : (
          <Button
            variant="primary"
            tone={accent.buttonTone}
            state={
              updateMut.isPending || updateProviderMut.isPending || applyCategoryMut.isPending
                ? 'loading'
                : profileUnavailable
                  ? 'disabled'
                  : 'default'
            }
            fullWidth
            onClick={handleSave}
          >
            {L.saveBtn}
          </Button>
        )}
      </div>
    </motion.div>
  );
}
