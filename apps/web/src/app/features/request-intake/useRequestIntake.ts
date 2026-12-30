import { watchClientAction } from '../../../lib/technical/technical-handled';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  INTAKE_MAX_WORK_ITEMS,
  INTAKE_SHARED_QUESTION_IDS,
  type IntakeWorkItemInput,
  type IntakeWorkItemView,
  type IntakeAiResult,
  type IntakeAnswerValue,
  type IntakeAnswers,
  type IntakeDraftUpdate,
  type IntakeCatalogResponse,
  type IntakeSessionView,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import {
  assistIntakeDraft,
  createIntakeDraft,
  discardIntakeDraft,
  getIntakeCatalog,
  getIntakeDraft,
  listIntakeDrafts,
  reviewIntakeDraft,
  updateIntakeDraft,
} from '../../../lib/seeker/request-intake-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';

import type { GuestIntakeDraft, guestIntake } from './guest-intake';
export type { GuestIntakeDraft } from './guest-intake';

type IntakeCatalog = IntakeCatalogResponse & { local?: typeof guestIntake };
type PendingPatch = Omit<IntakeDraftUpdate, 'expectedRevision' | 'categoryId'>;
/** A single tab's unsaved edits; never serialize this into storage or diagnostics. */
export interface RequestIntakeRecovery {
  ownerId: string;
  categoryId: string;
  session: IntakeSessionView;
  pending: PendingPatch;
  activeWorkItemId: string | null;
}
export type IntakeSaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
export type IntakeError = 'save' | 'conflict' | 'auth' | 'missing' | null;

const intakeOperations = {
  create: 'request_intake_save',
  resume: 'query_load',
  discard: 'client_action',
  review: 'request_intake_review',
  assist: 'request_intake_assist',
} as const;

const isSharedQuestion = (id: string) =>
  (INTAKE_SHARED_QUESTION_IDS as readonly string[]).includes(id);

const sharedAnswers = (answers: IntakeAnswers) =>
  Object.fromEntries(Object.entries(answers).filter(([id]) => isSharedQuestion(id)));

function sessionItems(session: IntakeSessionView): IntakeWorkItemView[] {
  return session.workItems?.length
    ? session.workItems
    : [
        {
          id: 'primary',
          workType: session.workType,
          answers: session.answers,
          questions: session.questions,
          evaluation: session.evaluation,
          review: session.review,
        },
      ];
}

function itemInput(item: IntakeWorkItemInput): IntakeWorkItemInput {
  return {
    id: item.id,
    workType: item.workType,
    answers: Object.fromEntries(
      Object.entries(item.answers).filter(([id]) => !isSharedQuestion(id)),
    ),
  };
}

/** Preserve only edits made while a save was in flight, not stale dependent answers. */
function rebasePendingItems(
  acknowledged: IntakeWorkItemInput[],
  dispatched: IntakeWorkItemInput[],
  pending: IntakeWorkItemInput[],
): IntakeWorkItemInput[] {
  return pending.map((local) => {
    const sent = dispatched.find((item) => item.id === local.id);
    const saved = acknowledged.find((item) => item.id === local.id);
    if (!sent || !saved) return local;
    const answers = { ...saved.answers };
    for (const id of new Set([...Object.keys(sent.answers), ...Object.keys(local.answers)])) {
      if (JSON.stringify(sent.answers[id]) !== JSON.stringify(local.answers[id])) {
        if (local.answers[id] === undefined || local.answers[id] === null) delete answers[id];
        else answers[id] = local.answers[id];
      }
    }
    return {
      id: local.id,
      workType: local.workType !== sent.workType ? local.workType : saved.workType,
      answers,
    };
  });
}

function mergePatches(previous: PendingPatch, next: PendingPatch): PendingPatch {
  return {
    ...previous,
    ...next,
    ...(previous.answers || next.answers
      ? { answers: { ...previous.answers, ...next.answers } }
      : {}),
  };
}
function errorKind(error: unknown): IntakeError {
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 409) return 'conflict';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'missing';
  return 'save';
}

/** Guests preview the same rules locally. Publication always uses a server revision. */
export function useRequestIntake({
  categoryId,
  categorySlug,
  initialDescription,
  enabled,
  ownerId,
  guest = false,
  guestDraft: initialGuestDraft,
  recovery,
  onSessionExpired,
  onRecoveryConsumed,
}: {
  categoryId: string | null;
  categorySlug?: string;
  initialDescription: string;
  enabled: boolean;
  ownerId?: string;
  /** Stays true until this guest-started wizard closes, including the OTP handoff. */
  guest?: boolean;
  guestDraft?: GuestIntakeDraft | null;
  recovery?: RequestIntakeRecovery | null;
  onSessionExpired?: (recovery: RequestIntakeRecovery) => void;
  onRecoveryConsumed?: () => void;
}) {
  const queryClient = useQueryClient();
  const catalog = useQuery<IntakeCatalog>({
    queryKey: guest ? ['guest-intake-policy'] : seekerQueryKeys.intakes.templates(),
    queryFn: async ({ signal }) => {
      if (!guest) return getIntakeCatalog(signal);
      // The question bank is lazy and static. No guest description reaches an API.
      const { guestIntake: local } = await import('./guest-intake');
      return { ...local.catalog, local };
    },
    enabled: enabled && Boolean(categoryId),
    networkMode: guest ? 'always' : 'online',
    staleTime: guest ? Infinity : 5 * 60_000,
    retry: false,
  });
  const local = guest ? catalog.data?.local : undefined;
  const [seed] = useState(initialGuestDraft);
  const [restoredCategory, setRestoredCategory] = useState<string | null>(null);
  const guestReady = !guest || !categoryId || (Boolean(local) && categoryId === restoredCategory);
  const template = catalog.data?.templates.find((item) => item.specialty === categorySlug);
  const drafts = useQuery({
    queryKey: guest ? ['guest-intake-empty'] : seekerQueryKeys.intakes.drafts(),
    queryFn: ({ signal }) => (guest ? { items: [] } : listIntakeDrafts(signal)),
    enabled: enabled && Boolean(template) && !guest,
    initialData: guest ? { items: [] } : undefined,
    staleTime: 0,
    retry: false,
  });
  const [session, setSession] = useState<IntakeSessionView | null>(null);
  const [description, setDescription] = useState(initialDescription);
  const [workType, setWorkType] = useState<IntakeWorkType | ''>('');
  const [answers, setAnswers] = useState<IntakeAnswers>({});
  const [workItems, setWorkItems] = useState<IntakeWorkItemInput[]>([]);
  const [activeWorkItemId, setActiveWorkItemId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<IntakeSaveState>('idle');
  const [error, setError] = useState<IntakeError>(null);
  const [busy, setBusy] = useState<keyof typeof intakeOperations | null>(null);
  const [aiResult, setAiResult] = useState<IntakeAiResult | null>(null);
  const [changeNumber, setChangeNumber] = useState(0);
  const sessionRef = useRef<IntakeSessionView | null>(null);
  const pendingRef = useRef<PendingPatch>({});
  const dispatchedRef = useRef<PendingPatch>({});
  const flightRef = useRef<Promise<boolean> | null>(null);
  const busyRef = useRef(false);
  const assistanceFlightRef = useRef<{
    key: string;
    promise: Promise<Awaited<ReturnType<typeof assistIntakeDraft>> | null>;
  } | null>(null);
  const errorRef = useRef<IntakeError>(null);
  const generationRef = useRef(0);
  const activeRef = useRef(enabled);
  const initialDescriptionRef = useRef(initialDescription);
  const workItemsRef = useRef<IntakeWorkItemInput[]>([]);
  const activeWorkItemIdRef = useRef<string | null>(null);
  initialDescriptionRef.current = initialDescription;

  const setFailure = useCallback((failure: IntakeError) => {
    errorRef.current = failure;
    setError(failure);
    if (failure) setSaveState(failure === 'conflict' ? 'conflict' : 'error');
  }, []);
  const install = useCallback(
    (next: IntakeSessionView) => {
      sessionRef.current = next;
      setSession(next);
      const pending = pendingRef.current;
      const items = (pending.workItems ?? sessionItems(next)).map(itemInput);
      workItemsRef.current = items;
      setWorkItems(items);
      const activeId = items.some((item) => item.id === activeWorkItemIdRef.current)
        ? activeWorkItemIdRef.current
        : (items[0]?.id ?? null);
      activeWorkItemIdRef.current = activeId;
      setActiveWorkItemId(activeId);
      const active = items.find((item) => item.id === activeId);
      setDescription(pending.description ?? next.description);
      setWorkType(pending.workType ?? active?.workType ?? next.workType);
      setAnswers({
        ...sharedAnswers(next.answers),
        ...(active?.answers ?? next.answers),
        ...pending.answers,
      });
      if (!guest) queryClient.setQueryData(seekerQueryKeys.intakes.detail(next.id), next);
    },
    [guest, queryClient],
  );
  const reset = useCallback(() => {
    generationRef.current += 1;
    sessionRef.current = null;
    pendingRef.current = {};
    dispatchedRef.current = {};
    flightRef.current = null;
    busyRef.current = false;
    assistanceFlightRef.current = null;
    setSession(null);
    setDescription(initialDescriptionRef.current);
    setWorkType('');
    setAnswers({});
    workItemsRef.current = [];
    activeWorkItemIdRef.current = null;
    setWorkItems([]);
    setActiveWorkItemId(null);
    setSaveState('idle');
    setFailure(null);
    setBusy(null);
    setAiResult(null);
  }, [setFailure]);

  // Signing in does not change the local editor or turn it into a server draft.
  const editorOwner = guest ? undefined : ownerId;
  useEffect(() => {
    activeRef.current = enabled;
    reset();
    setRestoredCategory(null);
    return () => {
      activeRef.current = false;
      generationRef.current += 1;
    };
  }, [categoryId, editorOwner, enabled, reset]);
  useEffect(() => {
    if (!enabled || !local || !categoryId || !categorySlug || guestReady) return;
    if (template && seed?.categoryId === categoryId) {
      const current = local.restore(seed, template.specialty);
      if (current) {
        activeWorkItemIdRef.current = seed.activeWorkItemId;
        install(current);
        setSaveState('saved');
      } else {
        if (typeof seed.description === 'string') setDescription(seed.description.slice(0, 2000));
        if (seed.workType && template.allowedWorkTypes.includes(seed.workType)) {
          setWorkType(seed.workType);
        }
      }
    }
    setRestoredCategory(categoryId);
  }, [categoryId, categorySlug, enabled, guestReady, install, local, seed, template]);
  useEffect(() => {
    if (
      !enabled ||
      guest ||
      !ownerId ||
      !recovery ||
      sessionRef.current === recovery.session ||
      recovery.ownerId !== ownerId ||
      recovery.categoryId !== categoryId
    )
      return;
    pendingRef.current = recovery.pending;
    activeWorkItemIdRef.current = recovery.activeWorkItemId;
    install(recovery.session);
    // Reopening never replays a mutation. The explicit recovery action must
    // first recheck ownership and the acknowledged revision on the server.
    setFailure('auth');
    onRecoveryConsumed?.();
  }, [categoryId, enabled, guest, install, onRecoveryConsumed, ownerId, recovery, setFailure]);
  useEffect(() => {
    if (guest) return;
    const preserveExpiredDraft = () => {
      const current = sessionRef.current;
      if (!activeRef.current || !ownerId || !categoryId || !current || !onSessionExpired) return;
      onSessionExpired({
        ownerId,
        categoryId,
        session: current,
        // The interceptor emits expiry before the PATCH catch runs. Its
        // dispatched edits are no longer in pendingRef at that point.
        pending: mergePatches(dispatchedRef.current, pendingRef.current),
        activeWorkItemId: activeWorkItemIdRef.current,
      });
      activeRef.current = false;
      generationRef.current += 1;
      setFailure('auth');
    };
    window.addEventListener('auth:session-expired', preserveExpiredDraft);
    return () => window.removeEventListener('auth:session-expired', preserveExpiredDraft);
  }, [categoryId, guest, onSessionExpired, ownerId, setFailure]);
  useEffect(() => {
    if (!sessionRef.current && initialDescription)
      setDescription((current) => current || initialDescription);
  }, [initialDescription]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current || (guest && !local)) return false;
    if (flightRef.current) return flightRef.current;
    if (
      errorRef.current === 'conflict' ||
      errorRef.current === 'auth' ||
      errorRef.current === 'missing'
    )
      return false;
    if (!sessionRef.current || Object.keys(pendingRef.current).length === 0) {
      if (sessionRef.current && errorRef.current === 'save') {
        setFailure(null);
        setSaveState('saved');
      }
      return true;
    }
    const generation = generationRef.current;
    const flight = (async () => {
      setFailure(null);
      while (sessionRef.current && Object.keys(pendingRef.current).length > 0) {
        const current = sessionRef.current;
        const patch = pendingRef.current;
        pendingRef.current = {};
        dispatchedRef.current = patch;
        setSaveState('saving');
        const report = watchClientAction('request_intake_save');
        try {
          const next = local
            ? local.update(current, patch)
            : await updateIntakeDraft(current.id, {
                expectedRevision: current.revision,
                ...patch,
              });
          if (generation !== generationRef.current) return false;
          if (pendingRef.current.workItems) {
            pendingRef.current.workItems = rebasePendingItems(
              sessionItems(next).map(itemInput),
              patch.workItems ?? sessionItems(current).map(itemInput),
              pendingRef.current.workItems,
            );
          }
          install(next);
        } catch (failure) {
          if (generation !== generationRef.current) return false;
          report(failure);
          pendingRef.current = mergePatches(patch, pendingRef.current);
          setFailure(errorKind(failure));
          return false;
        } finally {
          if (generation === generationRef.current) dispatchedRef.current = {};
        }
      }
      if (generation === generationRef.current) setSaveState('saved');
      return true;
    })();
    flightRef.current = flight;
    try {
      return await flight;
    } finally {
      if (generation === generationRef.current) flightRef.current = null;
    }
  }, [guest, install, local, setFailure]);

  useEffect(() => {
    if (!session || changeNumber === 0 || error) return;
    const timeout = window.setTimeout(() => {
      void flush();
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [changeNumber, session, flush, error]);
  useEffect(() => {
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (Object.keys(pendingRef.current).length || flightRef.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warnUnsaved);
    return () => window.removeEventListener('beforeunload', warnUnsaved);
  }, []);

  const queue = useCallback((patch: PendingPatch) => {
    setAiResult(null);
    if (!sessionRef.current) return;
    pendingRef.current = mergePatches(pendingRef.current, patch);
    if (!errorRef.current) setSaveState('dirty');
    setChangeNumber((value) => value + 1);
  }, []);
  const changeDescription = (value: string) => {
    setDescription(value);
    queue({ description: value });
  };
  const changeWorkType = (value: IntakeWorkType | '') => {
    setWorkType(value);
    if (!value) return;
    if (sessionRef.current?.workItems?.length) {
      const items = workItemsRef.current.map((item) =>
        item.id === activeWorkItemIdRef.current ? { ...item, workType: value } : item,
      );
      workItemsRef.current = items;
      setWorkItems(items);
      queue({ workItems: items });
    } else queue({ workType: value });
  };
  const answer = (id: string, value: IntakeAnswerValue) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    if (!isSharedQuestion(id) && sessionRef.current?.workItems?.length) {
      const items = workItemsRef.current.map((item) =>
        item.id === activeWorkItemIdRef.current
          ? { ...item, answers: { ...item.answers, [id]: value } }
          : item,
      );
      workItemsRef.current = items;
      setWorkItems(items);
      queue({ workItems: items });
    } else queue({ answers: { [id]: value } });
  };
  const selectWorkItem = (id: string) => {
    const item = workItemsRef.current.find((entry) => entry.id === id);
    if (!item) return;
    activeWorkItemIdRef.current = id;
    setActiveWorkItemId(id);
    setWorkType(item.workType);
    setAnswers((current) => ({
      ...sharedAnswers(current),
      ...item.answers,
    }));
    setAiResult(null);
  };
  const addWorkItem = () => {
    if (!sessionRef.current || workItemsRef.current.length >= INTAKE_MAX_WORK_ITEMS) return;
    const id = `item_${crypto.randomUUID().replace(/-/g, '')}`;
    const item: IntakeWorkItemInput = {
      id,
      workType: workType || template?.allowedWorkTypes[0] || 'inspect',
      answers: {},
    };
    const items = [...workItemsRef.current, item];
    workItemsRef.current = items;
    setWorkItems(items);
    queue({ workItems: items });
    selectWorkItem(id);
  };
  const removeWorkItem = (id: string) => {
    if (workItemsRef.current.length <= 1) return;
    const items = workItemsRef.current.filter((item) => item.id !== id);
    workItemsRef.current = items;
    setWorkItems(items);
    queue({ workItems: items });
    if (activeWorkItemIdRef.current === id) selectWorkItem(items[0]!.id);
  };
  const run = async <T>(
    kind: NonNullable<typeof busy>,
    action: () => Promise<T>,
  ): Promise<T | null> => {
    if (!activeRef.current || busyRef.current) return null;
    busyRef.current = true;
    setBusy(kind);
    const generation = generationRef.current;
    const report = watchClientAction(intakeOperations[kind]);
    try {
      const result = await action();
      return activeRef.current && generation === generationRef.current ? result : null;
    } catch (failure) {
      if (generation === generationRef.current) {
        report(failure);
        const failureType = errorKind(failure);
        if (kind === 'assist' && failureType !== 'auth' && failureType !== 'conflict') {
          setAiResult({
            mode: 'guided',
            suggestions: [],
            questionId: null,
            questionText: null,
            message: {
              en: 'The AI assistant could not be reached. Continue with the guided questions or try again.',
              ar: 'تعذر الاتصال بمساعد الذكاء الاصطناعي. تابع بالأسئلة الموجهة أو أعد المحاولة.',
            },
            reason: 'unavailable',
          });
        } else setFailure(failureType);
      }
      return null;
    } finally {
      if (generation === generationRef.current) {
        busyRef.current = false;
        setBusy(null);
      }
    }
  };
  const start = () =>
    run('create', async () => {
      if (!categoryId || !workType || (guest && (!local || !template))) return null;
      const generation = generationRef.current;
      const input = { categoryId, workType, description, answers: {} };
      const next =
        local && template
          ? local.preview(input, template.specialty)
          : await createIntakeDraft(input);
      if (generation !== generationRef.current) return null;
      pendingRef.current = {};
      install(next);
      setFailure(null);
      setSaveState('saved');
      if (!guest)
        void queryClient.invalidateQueries({ queryKey: seekerQueryKeys.intakes.drafts() });
      return next;
    });
  const resume = (id: string) =>
    run('resume', async () => {
      if (guest) return null;
      const generation = generationRef.current;
      const next = await getIntakeDraft(id);
      if (generation !== generationRef.current) return null;
      if (next.categoryId !== categoryId || !['DRAFT', 'REVIEWED'].includes(next.status)) {
        setFailure('missing');
        return null;
      }
      pendingRef.current = {};
      install(next);
      setAiResult(null);
      setFailure(null);
      setSaveState('saved');
      return next;
    });
  const discard = (draft: IntakeSessionView) =>
    run('discard', async () => {
      if (guest) return;
      await discardIntakeDraft(draft.id, draft.revision);
      await queryClient.invalidateQueries({ queryKey: seekerQueryKeys.intakes.drafts() });
    });
  // The save can add or remove follow-ups. Read the acknowledged item here,
  // before React necessarily renders it, and never navigate on a rejected save.
  const flushForNavigation = async () => {
    if (!(await flush()) || !activeRef.current || errorRef.current) return null;
    const saved = sessionRef.current;
    if (!saved || saved.evaluation.readiness === 'safety_hold') return null;
    const item = sessionItems(saved).find((entry) => entry.id === activeWorkItemId);
    if (!item || item.id !== activeWorkItemIdRef.current) return null;
    return {
      revision: saved.revision,
      questions: item.questions,
      answers: { ...item.answers, ...sharedAnswers(saved.answers) },
      invalid: item.evaluation.invalidAnswerIds,
      canReview: saved.evaluation.canPublish,
    };
  };
  const review = () =>
    run('review', async () => {
      const generation = generationRef.current;
      if (!(await flush()) || !activeRef.current || generation !== generationRef.current)
        return null;
      const current = sessionRef.current;
      if (!current?.evaluation.canPublish) return null;
      const next = local
        ? local.review(current)
        : await reviewIntakeDraft(current.id, current.revision);
      if (generation !== generationRef.current) return null;
      install(next);
      setFailure(null);
      setSaveState('saved');
      return next;
    });
  const assist = (locale: 'en' | 'ar') => {
    if (guest || !activeRef.current) return Promise.resolve(null);
    const key = `${sessionRef.current?.id}:${sessionRef.current?.revision}:${activeWorkItemIdRef.current}:${locale}`;
    if (assistanceFlightRef.current?.key === key && !Object.keys(pendingRef.current).length)
      return assistanceFlightRef.current.promise;
    if (busyRef.current) return Promise.resolve(null);
    const promise = run('assist', async () => {
      const generation = generationRef.current;
      if (!(await flush()) || !activeRef.current || generation !== generationRef.current)
        return null;
      const current = sessionRef.current;
      if (!current) return null;
      const targetId = activeWorkItemIdRef.current;
      // Saving queued answers may have advanced the revision before this
      // provider call starts. Join later callers against that saved revision.
      if (assistanceFlightRef.current?.key === key)
        assistanceFlightRef.current.key = `${current.id}:${current.revision}:${targetId}:${locale}`;
      const isCurrent = () =>
        activeRef.current &&
        generation === generationRef.current &&
        current.revision === sessionRef.current?.revision &&
        !Object.keys(dispatchedRef.current).length &&
        !Object.keys(pendingRef.current).length &&
        targetId === activeWorkItemIdRef.current;
      try {
        const response = await assistIntakeDraft(
          current.id,
          current.revision,
          locale,
          current.workItems?.length ? (targetId ?? undefined) : undefined,
        );
        // A slow suggestion must not navigate the UI after the customer edits
        // an answer or switches tasks. Read conflicts from our own newer save
        // are obsolete suggestions, not a conflict in that saved draft.
        if (!isCurrent() || response.revision !== current.revision) return null;
        setAiResult(response.result);
        return response;
      } catch (failure) {
        if (!isCurrent()) return null;
        throw failure;
      }
    });
    assistanceFlightRef.current = { key, promise };
    void promise.finally(() => {
      if (assistanceFlightRef.current?.promise === promise) assistanceFlightRef.current = null;
    });
    return promise;
  };
  const retrySession = () =>
    run('resume', async () => {
      const current = sessionRef.current;
      if (guest || !current || errorRef.current !== 'auth') return null;
      const generation = generationRef.current;
      // Recheck server ownership after sign-in before replaying local edits.
      // A new account never receives or writes the previous account's draft.
      const latest = await getIntakeDraft(current.id);
      if (generation !== generationRef.current) return null;
      if (latest.categoryId !== categoryId || !['DRAFT', 'REVIEWED'].includes(latest.status)) {
        setFailure('missing');
        return null;
      }
      if (latest.revision !== current.revision) {
        setFailure('conflict');
        return null;
      }
      setFailure(null);
      const saved = await flush();
      if (saved && generation === generationRef.current) setSaveState('saved');
      return saved;
    });
  const saved = saveState === 'saved' && !error;
  const reviewed = Boolean(saved && session && session.reviewedRevision === session.revision);
  const guestDraft = useMemo<GuestIntakeDraft | null>(() => {
    if (!local || !guestReady || !template || !categoryId) return null;
    // Include edits still within the debounce window. Resolve them against the
    // old branch first so a dependent answer cannot survive a reload by mistake.
    let input = null;
    if (session?.id === 'guest' && session.categoryId === categoryId) {
      input = local.snapshot(session, saved ? undefined : { description, workItems, answers });
    }
    return {
      categoryId,
      description,
      workType,
      activeWorkItemId,
      input,
      reviewed,
      templateVersion: session?.templateVersion,
    };
  }, [
    activeWorkItemId,
    answers,
    categoryId,
    description,
    guestReady,
    local,
    reviewed,
    saved,
    session,
    template,
    workItems,
    workType,
  ]);

  const promote = useMemo(
    () => (local && session && ownerId && reviewed ? local.promotion(session) : null),
    [local, ownerId, reviewed, session],
  );
  const preparePublication = async () => {
    if (!reviewed || !session) return null;
    if (!guest) return session;
    if (!promote || !ownerId) return null;
    const generation = generationRef.current;
    return promote(
      () =>
        activeRef.current &&
        generation === generationRef.current &&
        sessionRef.current === session &&
        !Object.keys(pendingRef.current).length,
    );
  };

  const activeWorkItem = session
    ? sessionItems(session).find((item) => item.id === activeWorkItemId)
    : undefined;
  const activeQuestions = activeWorkItem?.questions ?? [];
  // Do not unmount the checkbox group on each tap. Only later questions
  // depend on the new server projection. Arrays arrive as fresh JSON values.
  const activeProjectionCurrent = activeWorkItem?.workType === workType;
  const branch = ['asset', 'assetType', 'symptom', 'symptomFrequency', 'installationSite'];
  const pendingIndex = branch.findIndex(
    (id) => JSON.stringify(activeWorkItem?.answers[id]) !== JSON.stringify(answers[id]),
  );
  const dependentQuestionsPending = !activeProjectionCurrent || pendingIndex !== -1;
  const isPendingFollowup = (id: string) => {
    const index = branch.indexOf(id);
    return pendingIndex !== -1 && (index === -1 || index > pendingIndex);
  };
  return {
    guest,
    guestDraft,
    guestReady,
    preparePublication,
    catalog,
    drafts,
    template,
    session,
    description,
    workType,
    answers,
    workItems,
    activeWorkItemId,
    activeWorkItem,
    questions: activeQuestions,
    activeProjectionCurrent,
    dependentQuestionsPending,
    isPendingFollowup,
    saveState,
    error,
    busy,
    aiResult,
    saved,
    ownDrafts: (drafts.data?.items ?? []).filter((item) => item.categoryId === categoryId),
    supported: Boolean(template),
    resolved: guestReady && catalog.isSuccess && Boolean(categorySlug),
    changeDescription,
    changeWorkType,
    answer,
    selectWorkItem,
    addWorkItem,
    removeWorkItem,
    start,
    resume,
    discard,
    flush,
    flushForNavigation,
    review,
    assist,
    retrySession,
    reset,
    canReview: Boolean(saved && !busy && session?.evaluation.canPublish),
    reviewed,
  };
}
export type RequestIntakeController = ReturnType<typeof useRequestIntake>;
