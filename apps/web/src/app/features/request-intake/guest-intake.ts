import {
  INTAKE_SHARED_QUESTION_IDS,
  INTAKE_WORK_TYPE_LABELS,
  type IntakeAnswers,
  type IntakeDraftInput,
  type IntakeDraftUpdate,
  type IntakeSessionView,
  type IntakeSpecialty,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import { evaluateIntake, listIntakeTemplates } from '@homeservicemarketplace/contracts/intake';
import { createIntakeDraft, reviewIntakeDraft } from '../../../lib/seeker/request-intake-api';
import { authRequestScope } from '../../../lib/auth-session-boundary';

/** Only the visitor's inputs cross the local storage boundary. Never persist a
 * server draft, identity, projection, safety decision, or permission to post. */
export interface GuestIntakeDraft {
  categoryId: string;
  description: string;
  workType: IntakeWorkType | '';
  activeWorkItemId: string | null;
  input: IntakeDraftInput | null;
  reviewed: boolean;
  templateVersion?: string;
}

function shared(answers: IntakeAnswers): IntakeAnswers {
  return Object.fromEntries(
    INTAKE_SHARED_QUESTION_IDS.filter((id) => answers[id] !== undefined).map((id) => [
      id,
      answers[id],
    ]),
  );
}

function inputs(session: IntakeSessionView): IntakeDraftInput {
  return {
    categoryId: session.categoryId,
    description: session.description,
    workType: session.workType,
    answers: shared(session.answers),
    workItems: session.workItems?.map(({ id, workType, answers }) => ({ id, workType, answers })),
  };
}

/** A local projection has no server identity. Only the authenticated API can
 * issue the intake reference accepted by the create-request endpoint. */
function preview(
  input: IntakeDraftInput,
  specialty: IntakeSpecialty,
  previous?: IntakeSessionView,
): IntakeSessionView {
  const projection = evaluateIntake(
    { ...input, specialty },
    previous ? { ...inputs(previous), specialty } : undefined,
  );
  const now = new Date().toISOString();
  return {
    ...projection,
    id: 'guest',
    categoryId: input.categoryId,
    status: 'DRAFT',
    revision: (previous?.revision ?? 0) + 1,
    reviewedRevision: null,
    reviewedAt: null,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    ai: {
      mode: 'guided',
      reason: 'disabled',
      suggestions: [],
      questionId: null,
      questionText: null,
      message: { ar: 'أسئلة موجهة', en: 'Guided questions' },
    },
  };
}

function update(session: IntakeSessionView, edits: Partial<IntakeDraftUpdate>) {
  const seed = inputs(session);
  return preview(
    {
      ...seed,
      description: edits.description ?? seed.description,
      answers: { ...seed.answers, ...edits.answers },
      workItems: edits.workItems ?? seed.workItems,
    },
    session.specialty,
    session,
  );
}

// Project pending keystrokes as well as committed answers. A partial input
// can exceed a policy limit while typing. The editor must remain usable, and
// the last valid answers must survive until the user corrects the value.
function snapshot(session: IntakeSessionView, edits?: Partial<IntakeDraftUpdate>) {
  if (!edits) return inputs(session);
  try {
    return inputs(update(session, { ...edits, answers: shared(edits.answers ?? {}) }));
  } catch {
    return inputs(session);
  }
}

function review(session: IntakeSessionView): IntakeSessionView {
  if (!session.evaluation.canPublish) return session;
  return { ...session, status: 'REVIEWED', reviewedRevision: session.revision };
}

function restore(draft: GuestIntakeDraft, specialty: IntakeSpecialty): IntakeSessionView | null {
  if (!draft.input || draft.categoryId !== draft.input.categoryId) return null;
  try {
    const next = preview(draft.input, specialty);
    return draft.reviewed === true && draft.templateVersion === next.templateVersion
      ? review(next)
      : next;
  } catch {
    // Removed choices or malformed local data must never bypass a new review.
    return null;
  }
}

function sameScope(local: IntakeSessionView, server: IntakeSessionView) {
  return (
    server.categoryId === local.categoryId &&
    server.specialty === local.specialty &&
    server.templateVersion === local.templateVersion &&
    server.evaluation.canPublish &&
    server.review.summary.ar === local.review.summary.ar &&
    server.review.summary.en === local.review.summary.en
  );
}

/** Scoped to one confirmed local revision and one authenticated account. A
 * media failure or repeated click must not manufacture another reviewed draft. */
function promotion(local: IntakeSessionView) {
  const scope = authRequestScope();
  let created: IntakeSessionView | undefined;
  let flight: Promise<IntakeSessionView | null> | undefined;
  return async (current: () => boolean) => {
    const valid = () => current() && scope === authRequestScope();
    if (!valid() || local.id !== 'guest' || local.reviewedRevision !== local.revision) return null;
    if (flight) return flight;
    flight = (async () => {
      created ??= await createIntakeDraft(inputs(local));
      if (!valid() || !sameScope(local, created)) return null;
      if (created.status === 'DRAFT') {
        created = await reviewIntakeDraft(created.id, created.revision);
      }
      return valid() &&
        sameScope(local, created) &&
        created.status === 'REVIEWED' &&
        created.reviewedRevision === created.revision
        ? created
        : null;
    })();
    try {
      return await flight;
    } finally {
      flight = undefined;
    }
  };
}

export const guestIntake = {
  catalog: { templates: listIntakeTemplates(), workTypeLabels: INTAKE_WORK_TYPE_LABELS },
  preview,
  update,
  review,
  restore,
  snapshot,
  promotion,
};
