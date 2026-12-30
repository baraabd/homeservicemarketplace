import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  INTAKE_SHARED_QUESTION_IDS,
  type IntakeAnswers,
  type IntakeAnswerValue,
  type IntakeQuestion,
} from '@homeservicemarketplace/contracts';
import type { RequestIntakeController } from './useRequestIntake';

export function unanswered(question: IntakeQuestion, answers: IntakeAnswers) {
  const value = answers[question.id];
  return (
    value == null ||
    (typeof value === 'string' && !value.trim()) ||
    (Array.isArray(value) && !value.length)
  );
}

function visibleQuestions(questions: IntakeQuestion[], first: boolean) {
  return questions.filter(
    (question) =>
      first ||
      question.group === 'safety' ||
      !(INTAKE_SHARED_QUESTION_IDS as readonly string[]).includes(question.id),
  );
}

function nextInSequence(
  questions: IntakeQuestion[],
  answers: IntakeAnswers,
  currentId: string,
  suggestion?: string | null,
) {
  const current = questions.findIndex((q) => q.id === currentId);
  const remaining = questions.filter((q) => q.id !== currentId && unanswered(q, answers));
  return (
    remaining.find((q) => q.group === 'safety') ??
    remaining.find((q) => q.id === suggestion) ??
    questions[current + 1] ??
    remaining.find((q) => q.required)
  );
}

/** Use the customer's path for Back even if an assistant or safety check changed the order. */
export function useQuestionNavigation(
  intake: RequestIntakeController,
  reviewMode: boolean,
  lang: 'ar' | 'en',
) {
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [backward, setBackward] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const questionFocus = useRef<HTMLDivElement>(null);
  const automaticRequest = useRef<string | null>(null);
  const version = useRef(0);
  const { session, activeWorkItemId, answers, saved, busy, dependentQuestionsPending } = intake;
  const isFirstItem = activeWorkItemId === intake.workItems[0]?.id;
  const questions = visibleQuestions(intake.questions, isFirstItem);
  const safetyQuestion = questions.find((q) => q.group === 'safety' && unanswered(q, answers));
  const selectedIndex = Math.max(
    0,
    questions.findIndex((q) => q.id === (safetyQuestion?.id ?? questionId)),
  );
  const currentQuestion = questions[selectedIndex];
  const trail = history.filter(
    (id) => id !== currentQuestion?.id && questions.some((q) => q.id === id),
  );
  const previousId = trail.at(-1) ?? questions[selectedIndex - 1]?.id;
  const safetyHold = session?.evaluation.readiness === 'safety_hold';
  const canAssist = !['disabled', 'not_configured'].includes(session?.ai.reason ?? '');
  const assistantKey = session
    ? `${session.id}:${session.revision}:${activeWorkItemId}:${lang}`
    : null;
  const safetyKey = safetyQuestion?.options?.map((option) => option.value).join(',');
  const hasNext = Boolean(
    currentQuestion && nextInSequence(questions, answers, currentQuestion.id),
  );
  const canAdvance = Boolean(
    hasNext &&
    !safetyQuestion &&
    !safetyHold &&
    !dependentQuestionsPending &&
    !(currentQuestion.required && unanswered(currentQuestion, answers)) &&
    !(saved && intake.activeWorkItem?.evaluation.invalidAnswerIds.includes(currentQuestion.id)),
  );

  useLayoutEffect(
    () => () => {
      version.current += 1;
    },
    [session?.id, activeWorkItemId, reviewMode, lang, safetyKey],
  );

  useEffect(() => {
    if (!reviewMode && session?.id) questionFocus.current?.focus();
  }, [reviewMode, session?.id]);

  useEffect(() => {
    if (!reviewMode && safetyKey) questionFocus.current?.focus();
  }, [reviewMode, safetyKey]);

  function focusQuestion() {
    const target = questionFocus.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({
      block: 'start',
      inline: 'nearest',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  const shouldFocus = useRef(false);
  useLayoutEffect(() => {
    if (!shouldFocus.current) return;
    shouldFocus.current = false;
    focusQuestion();
  });

  const resetQuestion = (id: string | null = null) => {
    version.current += 1;
    setHistory([]);
    setBackward(false);
    setQuestionId(id);
    if (id) setShowAll(false);
  };
  const move = (id: string, back = false) => {
    version.current += 1;
    setHistory(
      back ? trail.slice(0, -1) : [...trail.filter((entry) => entry !== id), currentQuestion.id],
    );
    setBackward(back);
    setQuestionId(id);
    shouldFocus.current = true;
  };
  const toggleAll = () => {
    version.current += 1;
    setShowAll(!showAll);
    setQuestionId(currentQuestion?.id ?? null);
    setHistory([]);
    if (showAll) shouldFocus.current = true;
  };
  const requestAssistance = async () => {
    automaticRequest.current = assistantKey;
    const ticket = ++version.current;
    const response = await intake.assist(lang);
    const id = response?.result.questionId;
    if (
      ticket === version.current &&
      !showAll &&
      id &&
      id !== currentQuestion?.id &&
      questions.some((q) => q.id === id)
    )
      move(id);
  };

  // Let the assistant choose the opening question only. A late reply cannot
  // change a question the customer is editing or move a multi-select forward.
  useEffect(() => {
    if (
      !assistantKey ||
      reviewMode ||
      !saved ||
      busy ||
      dependentQuestionsPending ||
      safetyHold ||
      safetyQuestion ||
      !canAssist ||
      automaticRequest.current === assistantKey ||
      !questions.some((q) => unanswered(q, answers))
    )
      return;
    const timeout = window.setTimeout(() => {
      automaticRequest.current = assistantKey;
      const ticket = version.current;
      void intake.assist(lang).then((response) => {
        const id = response?.result.questionId;
        if (ticket === version.current && !showAll && id && questions.some((q) => q.id === id)) {
          setQuestionId((current) => current ?? id);
        }
      });
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [
    assistantKey,
    reviewMode,
    saved,
    busy,
    dependentQuestionsPending,
    safetyHold,
    safetyQuestion,
    canAssist,
    questions,
    answers,
    intake,
    lang,
    showAll,
  ]);

  const advance = async (automatic = false) => {
    if (!currentQuestion || showAll) return;
    const ticket = ++version.current;
    // Start saving immediately. Leave the selected card visible briefly, without
    // adding a second wait on slow connections or moving after a newer action.
    const giveFeedback =
      automatic && hasNext && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const [projection] = await Promise.all([
      intake.flushForNavigation(),
      giveFeedback ? new Promise<void>((resolve) => window.setTimeout(resolve, 200)) : undefined,
    ]);
    if (!projection || ticket !== version.current || (automatic && projection.canReview)) return;
    const { id } = currentQuestion;
    const updated = visibleQuestions(projection.questions, isFirstItem);
    const source = updated.find((q) => q.id === id);
    if (
      projection.invalid.includes(id) ||
      (source?.required && unanswered(source, projection.answers))
    )
      return;
    const suggestion =
      projection.revision === session?.revision ? intake.aiResult?.questionId : null;
    const next = nextInSequence(updated, projection.answers, id, suggestion);
    if (!next || (next.group === 'safety' && unanswered(next, projection.answers))) return;
    // Don't wait for a network suggestion to advance a valid answer. Reuse an
    // existing result or let the next revision's normal debounce handle it.
    if (
      !automatic &&
      canAssist &&
      projection.revision === session?.revision &&
      automaticRequest.current !== assistantKey
    ) {
      automaticRequest.current = assistantKey;
      void intake.assist(lang);
    }
    move(next.id);
  };

  const editAnswer = (id: string, value: IntakeAnswerValue) => {
    version.current += 1;
    if (value !== answers[id]) intake.answer(id, value);
  };
  const changeAnswer = (question: IntakeQuestion, value: IntakeAnswerValue, commit = true) => {
    setQuestionId(question.id);
    editAnswer(question.id, value);
    if (!showAll && commit && question.kind === 'single_choice' && value !== null) {
      void advance(true);
    }
  };

  return {
    questions,
    currentQuestion,
    selectedIndex,
    isFirstItem,
    safetyQuestion,
    questionFocus,
    showAll,
    backward,
    toggleAll,
    resetQuestion,
    focusQuestion,
    changeAnswer,
    editAnswer,
    changeDescription: (text: string) => {
      version.current += 1;
      intake.changeDescription(text);
    },
    requestAssistance,
    canAdvance,
    hasNext,
    advance,
    hasPrevious: Boolean(previousId && !safetyQuestion),
    goBack: () => {
      if (previousId) move(previousId, true);
    },
  };
}
