import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IntakeSessionView } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { invalidateAuthRequests } from '../../../lib/auth-session-boundary';
import { useRequestIntake, type GuestIntakeDraft } from './useRequestIntake';

const root = '/v1/me/request-intakes';
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient());
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

async function open(guestDraft?: GuestIntakeDraft, ownerId?: string) {
  const hook = renderHook(
    ({ ownerId }: { ownerId?: string }) =>
      useRequestIntake({
        guest: true,
        enabled: true,
        categoryId: 'plumbing-category',
        categorySlug: 'plumbing',
        initialDescription: 'Blocked sink',
        ownerId,
        guestDraft,
      }),
    { wrapper: Wrapper, initialProps: { ownerId } },
  );
  await waitFor(() => expect(hook.result.current.resolved).toBe(true));
  return hook;
}

async function start() {
  const hook = await open();
  act(() => hook.result.current.changeWorkType('repair'));
  await act(async () => {
    await hook.result.current.start();
  });
  return hook;
}

async function confirmed() {
  const hook = await start();
  const answers = {
    asset: ['sink'],
    quantity: 1,
    symptom: ['blocked'],
    symptomSince: 'days',
    symptomFrequency: 'constant',
    propertyType: 'apartment',
    workArea: ['room'],
    materialsProvider: 'provider',
    urgency: 'regular',
  };
  // A new branch invalidates previous dependent answers before asking for details.
  for (const [id, value] of Object.entries(answers)) {
    await act(async () => {
      hook.result.current.answer(id, value);
      await hook.result.current.flush();
    });
  }
  expect(hook.result.current.canReview).toBe(true);
  await act(async () => {
    await hook.result.current.review();
  });
  expect(hook.result.current.reviewed).toBe(true);
  return hook;
}

function serverDraft(preview: IntakeSessionView): IntakeSessionView {
  return { ...preview, id: 'real', revision: 1, status: 'DRAFT', reviewedRevision: null };
}

describe('local guest intake', () => {
  it('previews the guided questions, work items, and edits without account or AI traffic', async () => {
    const { result } = await start();
    expect(result.current.drafts.isSuccess).toBe(true);
    expect(result.current.questions[0].id).toBe('asset');
    act(() => result.current.answer('asset', ['sink']));
    await act(async () => {
      await result.current.flush();
    });
    act(() => result.current.addWorkItem());
    act(() => result.current.answer('asset', ['faucet']));
    const draft = structuredClone(result.current.guestDraft!);
    expect(draft.input?.workItems?.map((item) => item.answers.asset)).toEqual([
      ['sink'],
      ['faucet'],
    ]);
    // Restore while the final answer is still in the debounce window.
    const restored = await open(draft);
    expect(restored.result.current.activeWorkItemId).toBe(draft.activeWorkItemId);
    expect(restored.result.current.answers.asset).toEqual(['faucet']);
    expect(restored.result.current.workItems).toHaveLength(2);
    await act(async () => {
      await restored.result.current.assist('ar');
      await restored.result.current.resume('not-a-guest-id');
      await restored.result.current.discard(restored.result.current.session!);
    });
    expect(mock.history).toHaveLength(0);
  });

  it('keeps the editor usable during invalid pending input', async () => {
    const { result } = await confirmed();
    const previous = result.current.guestDraft?.input;
    act(() => result.current.changeDescription('x'.repeat(2001)));
    expect(result.current.reviewed).toBe(false);
    expect(result.current.guestDraft?.input).toEqual(previous);
    act(() => result.current.changeDescription('Blocked sink'));
    await act(async () => {
      await result.current.flush();
    });
    expect(result.current.canReview).toBe(true);
    expect(mock.history).toHaveLength(0);
  });

  it('recomputes safety and refuses publication from stale or malformed stored data', async () => {
    const { result } = await confirmed();
    const draft = result.current.guestDraft!;
    expect(draft.input).not.toHaveProperty('review');
    expect(draft.input).not.toHaveProperty('id');
    const interrupted = await open({ ...draft, templateVersion: 'retired' }, 'verified');
    expect(interrupted.result.current.reviewed).toBe(false);
    const danger = await open(
      { ...draft, input: { ...draft.input!, description: 'رائحة غاز' } },
      'verified',
    );
    expect(danger.result.current.session?.evaluation.readiness).toBe('safety_hold');
    expect(danger.result.current.canReview).toBe(false);
    expect(await danger.result.current.preparePublication()).toBeNull();
    const corrupt = await open({ ...draft, input: { ...draft.input!, workItems: [] } });
    expect(corrupt.result.current.session).toBeNull();
    expect(mock.history).toHaveLength(0);
  });

  it('waits for explicit authenticated submission and shares a single server draft across retries', async () => {
    const { result, rerender } = await confirmed();
    const local = result.current.session!;
    expect(await result.current.preparePublication()).toBeNull();
    rerender({ ownerId: 'verified' });
    expect(result.current.session).toBe(local);
    expect(mock.history).toHaveLength(0);
    const server = serverDraft(local);
    mock.onPost(root).reply(201, server);
    mock.onPost(root + '/real/review').replyOnce(503);
    mock
      .onPost(root + '/real/review')
      .reply(200, { ...server, status: 'REVIEWED', reviewedRevision: 1 });
    await expect(result.current.preparePublication()).rejects.toBeDefined();
    const pair = await Promise.all([
      result.current.preparePublication(),
      result.current.preparePublication(),
    ]);
    expect(pair[0]?.id).toBe('real');
    expect(pair[1]).toEqual(pair[0]);
    expect(await result.current.preparePublication()).toEqual(pair[0]);
    expect(mock.history.post.map((request) => request.url)).toEqual([
      root,
      root + '/real/review',
      root + '/real/review',
    ]);
    expect(JSON.parse(mock.history.post[0].data as string)).toEqual(
      result.current.guestDraft?.input,
    );
    expect(result.current.guestDraft).not.toHaveProperty('ownerId');
  });

  it('blocks a different server scope before confirmation', async () => {
    const { result, rerender } = await confirmed();
    rerender({ ownerId: 'verified' });
    mock
      .onPost(root)
      .reply(201, { ...serverDraft(result.current.session!), templateVersion: 'newer' });
    expect(await result.current.preparePublication()).toBeNull();
    expect(mock.history.post).toHaveLength(1);
  });

  it('never promotes an old preview into a new account during an in-flight create', async () => {
    const { result, rerender } = await confirmed();
    rerender({ ownerId: 'verified' });
    mock.onPost(root).reply(() => {
      invalidateAuthRequests();
      return [201, serverDraft(result.current.session!)];
    });
    await expect(result.current.preparePublication().catch(() => null)).resolves.toBeNull();
    expect(mock.history.post).toHaveLength(1);
  });
});
