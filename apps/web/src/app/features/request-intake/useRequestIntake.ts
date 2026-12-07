import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  IntakeAiResult,
  IntakeAnswerValue,
  IntakeAnswers,
  IntakeDraftUpdate,
  IntakeSessionView,
  IntakeWorkType,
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

type PendingPatch = Omit<IntakeDraftUpdate, 'expectedRevision' | 'categoryId'>;
export type IntakeSaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
export type IntakeError = 'save' | 'conflict' | 'auth' | 'missing' | null;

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

/** Transport and editing only: server projections own questions, safety and readiness. */
export function useRequestIntake({
  categoryId,
  categorySlug,
  initialDescription,
  enabled,
}: {
  categoryId: string | null;
  categorySlug?: string;
  initialDescription: string;
  enabled: boolean;
}) {
  const queryClient = useQueryClient();
  const catalog = useQuery({
    queryKey: seekerQueryKeys.intakes.templates(),
    queryFn: ({ signal }) => getIntakeCatalog(signal),
    enabled: enabled && Boolean(categoryId),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const template = catalog.data?.templates.find((item) => item.specialty === categorySlug);
  const drafts = useQuery({
    queryKey: seekerQueryKeys.intakes.drafts(),
    queryFn: ({ signal }) => listIntakeDrafts(signal),
    enabled: enabled && Boolean(template),
    staleTime: 0,
    retry: false,
  });
  const [session, setSession] = useState<IntakeSessionView | null>(null);
  const [description, setDescription] = useState(initialDescription);
  const [workType, setWorkType] = useState<IntakeWorkType | ''>('');
  const [answers, setAnswers] = useState<IntakeAnswers>({});
  const [saveState, setSaveState] = useState<IntakeSaveState>('idle');
  const [error, setError] = useState<IntakeError>(null);
  const [busy, setBusy] = useState<'create' | 'resume' | 'discard' | 'review' | 'assist' | null>(
    null,
  );
  const [aiResult, setAiResult] = useState<IntakeAiResult | null>(null);
  const [changeNumber, setChangeNumber] = useState(0);
  const sessionRef = useRef<IntakeSessionView | null>(null);
  const pendingRef = useRef<PendingPatch>({});
  const flightRef = useRef<Promise<boolean> | null>(null);
  const busyRef = useRef(false);
  const errorRef = useRef<IntakeError>(null);
  const generationRef = useRef(0);
  const initialDescriptionRef = useRef(initialDescription);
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
      setDescription(pending.description ?? next.description);
      setWorkType(pending.workType ?? next.workType);
      setAnswers({ ...next.answers, ...pending.answers });
      queryClient.setQueryData(seekerQueryKeys.intakes.detail(next.id), next);
    },
    [queryClient],
  );
  const reset = useCallback(() => {
    generationRef.current += 1;
    sessionRef.current = null;
    pendingRef.current = {};
    flightRef.current = null;
    busyRef.current = false;
    setSession(null);
    setDescription(initialDescriptionRef.current);
    setWorkType('');
    setAnswers({});
    setSaveState('idle');
    setFailure(null);
    setBusy(null);
    setAiResult(null);
  }, [setFailure]);

  useEffect(() => {
    reset();
    return () => {
      generationRef.current += 1;
    };
  }, [categoryId, enabled, reset]);
  useEffect(() => {
    if (!sessionRef.current && initialDescription)
      setDescription((current) => current || initialDescription);
  }, [initialDescription]);

  const flush = useCallback(async (): Promise<boolean> => {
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
        setSaveState('saving');
        try {
          const next = await updateIntakeDraft(current.id, {
            expectedRevision: current.revision,
            ...patch,
          });
          if (generation !== generationRef.current) return false;
          install(next);
        } catch (failure) {
          if (generation !== generationRef.current) return false;
          pendingRef.current = mergePatches(patch, pendingRef.current);
          setFailure(errorKind(failure));
          return false;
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
  }, [install, setFailure]);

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
    if (value) queue({ workType: value });
  };
  const answer = (id: string, value: IntakeAnswerValue) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    queue({ answers: { [id]: value } });
  };
  const run = async <T>(
    kind: NonNullable<typeof busy>,
    action: () => Promise<T>,
  ): Promise<T | null> => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(kind);
    const generation = generationRef.current;
    try {
      return await action();
    } catch (failure) {
      if (generation === generationRef.current) {
        const failureType = errorKind(failure);
        if (kind === 'assist' && failureType === 'save') {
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
      if (!categoryId || !workType) return null;
      const generation = generationRef.current;
      const next = await createIntakeDraft({ categoryId, workType, description, answers: {} });
      if (generation !== generationRef.current) return null;
      pendingRef.current = {};
      install(next);
      setFailure(null);
      setSaveState('saved');
      void queryClient.invalidateQueries({ queryKey: seekerQueryKeys.intakes.drafts() });
      return next;
    });
  const resume = (id: string) =>
    run('resume', async () => {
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
      await discardIntakeDraft(draft.id, draft.revision);
      await queryClient.invalidateQueries({ queryKey: seekerQueryKeys.intakes.drafts() });
    });
  const review = () =>
    run('review', async () => {
      if (!(await flush())) return null;
      const current = sessionRef.current;
      if (!current?.evaluation.canPublish) return null;
      const generation = generationRef.current;
      const next = await reviewIntakeDraft(current.id, current.revision);
      if (generation !== generationRef.current) return null;
      install(next);
      setFailure(null);
      setSaveState('saved');
      return next;
    });
  const assist = (locale: 'en' | 'ar') =>
    run('assist', async () => {
      if (!(await flush())) return null;
      const current = sessionRef.current;
      if (!current) return null;
      const generation = generationRef.current;
      const response = await assistIntakeDraft(current.id, current.revision, locale);
      if (
        generation === generationRef.current &&
        response.revision === sessionRef.current?.revision &&
        !Object.keys(pendingRef.current).length
      )
        setAiResult(response.result);
      return response;
    });
  const saved = saveState === 'saved' && !error;
  return {
    catalog,
    drafts,
    template,
    session,
    description,
    workType,
    answers,
    saveState,
    error,
    busy,
    aiResult,
    saved,
    ownDrafts: (drafts.data?.items ?? []).filter((item) => item.categoryId === categoryId),
    supported: Boolean(template),
    resolved: catalog.isSuccess && Boolean(categorySlug),
    changeDescription,
    changeWorkType,
    answer,
    start,
    resume,
    discard,
    flush,
    review,
    assist,
    reset,
    canReview: Boolean(saved && !busy && session?.evaluation.canPublish),
    reviewed: Boolean(saved && session?.reviewedRevision === session?.revision),
  };
}
export type RequestIntakeController = ReturnType<typeof useRequestIntake>;
