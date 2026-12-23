import { StrictMode, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  IntakeAiResult,
  IntakeAnswers,
  IntakeSessionView,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { invalidateAuthRequests, recordVerifiedLogin } from '../../../lib/auth-session-boundary';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { RequestIntakePanel } from './RequestIntakePanel';
import { intakeTestView, INTAKE_TEST_CATALOG } from './testFixtures';
import { useRequestIntake } from './useRequestIntake';

const ROOT = '/v1/me/request-intakes';
const DRAFT = `${ROOT}/intake-owned`;
const ASSIST = `${DRAFT}/assist`;
const selected: IntakeAiResult = {
  mode: 'ai',
  suggestions: [],
  questionId: 'quantity',
  questionText: 'How many items?',
  message: { en: 'Choose what you know.', ar: 'أجب بما تعرفه.' },
};

function view(revision = 1, answers: IntakeAnswers = {}): IntakeSessionView {
  const base = intakeTestView({ description: '', workType: 'install', revision, answers });
  return {
    ...base,
    questions: [
      {
        id: 'workArea',
        kind: 'text',
        group: 'scope',
        required: true,
        allowUnknown: true,
        label: { en: 'Where will the items be installed?', ar: 'أين سيتم تركيب القطع؟' },
      },
      {
        id: 'quantity',
        kind: 'number',
        group: 'scope',
        required: true,
        allowUnknown: true,
        min: 1,
        max: 100,
        label: { en: 'How many items?', ar: 'كم عدد القطع؟' },
      },
    ],
    evaluation: {
      ...base.evaluation,
      missingRequiredIds: answers.quantity ? ['workArea'] : ['workArea', 'quantity'],
      unknownQuestionIds: answers.quantity === 'unknown' ? ['quantity'] : [],
      totalRequired: 2,
      answeredCount: answers.quantity ? 1 : 0,
    },
  };
}
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <LanguageProvider>{children}</LanguageProvider>
    </QueryClientProvider>
  );
}
function useFixture() {
  return useRequestIntake({
    categoryId: 'cat-plumbing',
    categorySlug: 'plumbing',
    initialDescription: '',
    enabled: true,
  });
}
function Harness() {
  const intake = useFixture();
  return (
    <>
      <RequestIntakePanel controller={intake} reviewMode={false} onEdit={() => undefined} />
      <output data-testid="answer">{String(intake.answers.quantity ?? '')}</output>
    </>
  );
}
let mock: MockAdapter;
beforeEach(() => {
  localStorage.clear();
  invalidateAuthRequests();
  document.cookie = 'hsm_csrf=intake-test';
  mock = new MockAdapter(api);
  mock.onGet(`${ROOT}/templates`).reply(200, INTAKE_TEST_CATALOG);
  mock.onGet(ROOT).reply(200, { items: [] });
  mock.onPost(ROOT).reply(201, view());
  mock.onPost(ASSIST).reply(200, { revision: 1, result: selected });
});
afterEach(() => mock.restore());

async function started() {
  const hook = renderHook(useFixture, { wrapper: Wrapper });
  await waitFor(() => expect(hook.result.current.template).toBeDefined());
  act(() => hook.result.current.changeWorkType('install'));
  await act(async () => {
    await hook.result.current.start();
  });
  return hook;
}
async function startPanel() {
  render(<Harness />, { wrapper: Wrapper });
  fireEvent.change(await screen.findByLabelText('What would you like done?'), {
    target: { value: 'install' },
  });
  const start = screen.getByRole('button', { name: 'Start guided questions' });
  await waitFor(() => expect(start).not.toBeDisabled());
  fireEvent.click(start);
  await screen.findByTestId('intake-work-items');
}

describe('Automatic assistant and revision handling', () => {
  it('does not dispatch assistance after unmounting before the flush continuation', async () => {
    const hook = await started();
    let flight!: ReturnType<typeof hook.result.current.assist>;
    act(() => {
      flight = hook.result.current.assist('en');
      hook.unmount();
    });
    const response = await flight;
    expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(0);
    expect(response).toBeNull();
  });

  it('does not dispatch review after unmounting before the flush continuation', async () => {
    const ready = view();
    mock.onPost(ROOT).reply(201, {
      ...ready,
      evaluation: { ...ready.evaluation, canPublish: true },
    });
    mock.onPost(`${DRAFT}/review`).reply(200, ready);
    const hook = await started();
    let flight!: ReturnType<typeof hook.result.current.review>;
    act(() => {
      flight = hook.result.current.review();
      hook.unmount();
    });
    const response = await flight;
    expect(mock.history.post.filter((request) => request.url === `${DRAFT}/review`)).toHaveLength(
      0,
    );
    expect(response).toBeNull();
  });

  it('blocks saving and operations invoked through a controller retained after unmount', async () => {
    const hook = await started();
    act(() => hook.result.current.answer('quantity', 'unknown'));
    const controller = hook.result.current;
    hook.unmount();
    const before = {
      get: mock.history.get.length,
      post: mock.history.post.length,
      patch: mock.history.patch.length,
    };
    expect(await controller.flush()).toBe(false);
    expect(await controller.assist('en')).toBeNull();
    expect(await controller.review()).toBeNull();
    expect(await controller.resume('intake-owned')).toBeNull();
    expect({
      get: mock.history.get.length,
      post: mock.history.post.length,
      patch: mock.history.patch.length,
    }).toEqual(before);
  });

  it('does not return successful assistance to navigation code after unmount', async () => {
    let release!: (response: [number, unknown]) => void;
    mock.onPost(ASSIST).reply(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const hook = await started();
    let flight!: ReturnType<typeof hook.result.current.assist>;
    act(() => {
      flight = hook.result.current.assist('en');
    });
    await waitFor(() =>
      expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(1),
    );
    hook.unmount();
    release([200, { revision: 1, result: selected }]);
    expect(await flight).toBeNull();
  });

  it('keeps the first enabled mount and reopening usable through Strict Mode cleanup', async () => {
    function StrictWrapper({ children }: { children: ReactNode }) {
      return (
        <StrictMode>
          <Wrapper>{children}</Wrapper>
        </StrictMode>
      );
    }
    const hook = renderHook(
      ({ enabled }) =>
        useRequestIntake({
          categoryId: 'cat-plumbing',
          categorySlug: 'plumbing',
          initialDescription: '',
          enabled,
        }),
      { wrapper: StrictWrapper, initialProps: { enabled: true } },
    );
    await waitFor(() => expect(hook.result.current.template).toBeDefined());
    for (let opening = 0; opening < 2; opening += 1) {
      act(() => hook.result.current.changeWorkType('install'));
      await act(async () => {
        expect(await hook.result.current.start()).not.toBeNull();
      });
      await act(async () => {
        expect((await hook.result.current.assist('en'))?.result.questionId).toBe('quantity');
      });
      if (opening === 0) {
        hook.rerender({ enabled: false });
        await act(async () => {
          expect(await hook.result.current.flush()).toBe(false);
          expect(await hook.result.current.assist('en')).toBeNull();
        });
        hook.rerender({ enabled: true });
      }
    }
    expect(mock.history.post.filter((request) => request.url === ROOT)).toHaveLength(2);
    expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(2);
  });

  it('starts automatically with an empty description and requests the next saved revision after an unknown answer', async () => {
    mock.onPost(ASSIST).reply((config) => {
      const { expectedRevision } = JSON.parse(config.data as string);
      return [
        200,
        {
          revision: expectedRevision,
          result: { ...selected, questionId: expectedRevision === 1 ? 'quantity' : 'workArea' },
        },
      ];
    });
    mock
      .onPatch(DRAFT)
      .reply((config) => [200, view(2, JSON.parse(config.data as string).answers)]);
    await startPanel();
    await screen.findByRole('spinbutton', { name: /How many items/ });
    expect(
      JSON.parse(mock.history.post.find((request) => request.url === ROOT)!.data as string)
        .description,
    ).toBe('');
    expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'I don’t know' }));
    await waitFor(() =>
      expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(2),
    );
    expect(
      mock.history.post
        .filter((request) => request.url === ASSIST)
        .map((request) => JSON.parse(request.data as string).expectedRevision),
    ).toEqual([1, 2]);
    expect(JSON.parse(mock.history.patch[0]!.data as string)).toEqual({
      expectedRevision: 1,
      answers: { quantity: 'unknown' },
    });
    expect(screen.getByTestId('answer')).toHaveTextContent('unknown');
  });

  it.each(['disabled', 'not_configured'] as const)(
    'does not automatically contact a known %s service',
    async (reason) => {
      const initial = view();
      mock.onPost(ROOT).reply(201, { ...initial, ai: { ...initial.ai, reason } });
      await startPanel();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 650));
      });
      expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(0);
      expect(screen.getByRole('textbox', { name: /Where will the items/ })).not.toBeDisabled();
    },
  );

  it('shares an in-flight assistant call for the same saved revision', async () => {
    let release!: (response: [number, unknown]) => void;
    mock.onPost(ASSIST).reply(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const hook = await started();
    let first!: ReturnType<typeof hook.result.current.assist>;
    let second!: ReturnType<typeof hook.result.current.assist>;
    act(() => {
      first = hook.result.current.assist('en');
      second = hook.result.current.assist('en');
    });
    expect(second).toBe(first);
    await waitFor(() =>
      expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(1),
    );
    await act(async () => {
      release([200, { revision: 1, result: selected }]);
      await first;
    });
    expect(hook.result.current.aiResult?.questionId).toBe('quantity');
  });

  it('shares the saved revision that an assistance call flushes before starting its provider request', async () => {
    let release!: (response: [number, unknown]) => void;
    mock.onPost(ASSIST).reply(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    mock.onPatch(DRAFT).reply(200, view(2, { quantity: 'unknown' }));
    const hook = await started();
    act(() => hook.result.current.answer('quantity', 'unknown'));
    let first!: ReturnType<typeof hook.result.current.assist>;
    act(() => {
      first = hook.result.current.assist('en');
    });
    await waitFor(() =>
      expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(1),
    );
    expect(hook.result.current.session?.revision).toBe(2);
    let second!: ReturnType<typeof hook.result.current.assist>;
    act(() => {
      second = hook.result.current.assist('en');
    });
    // Both calls must await the same provider response; returning null can make
    // Next navigate to a different question while the saved revision is ready.
    const shared = second === first;
    await act(async () => {
      release([200, { revision: 2, result: selected }]);
      await Promise.all([first, second]);
    });
    expect(shared).toBe(true);
    expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(1);
  });

  it.each([200, 409])(
    'ignores a stale assistant %s during the answer save, before the revision changes',
    async (status) => {
      let release!: (response: [number, unknown]) => void;
      let acknowledge!: (response: [number, IntakeSessionView]) => void;
      mock.onPost(ASSIST).reply(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      mock.onPatch(DRAFT).reply(
        () =>
          new Promise((resolve) => {
            acknowledge = resolve;
          }),
      );
      const hook = await started();
      let flight!: ReturnType<typeof hook.result.current.assist>;
      let save!: ReturnType<typeof hook.result.current.flushForNavigation>;
      act(() => {
        flight = hook.result.current.assist('en');
      });
      await waitFor(() => expect(release).toBeDefined());
      act(() => {
        hook.result.current.answer('quantity', 'unknown');
        save = hook.result.current.flushForNavigation();
      });
      await waitFor(() => expect(acknowledge).toBeDefined());
      await act(async () => {
        release([
          status,
          status === 200 ? { revision: 1, result: selected } : { error: { code: 'CONFLICT' } },
        ]);
        expect(await flight).toBeNull();
      });
      expect(hook.result.current.error).toBeNull();
      expect(hook.result.current.aiResult).toBeNull();
      await act(async () => {
        acknowledge([200, view(2, { quantity: 'unknown' })]);
        expect(await save).toMatchObject({ revision: 2, answers: { quantity: 'unknown' } });
      });
      expect(hook.result.current.saved).toBe(true);
    },
  );

  it.each([200, 409])(
    'discards an old assistant %s after its own newer answer save without locking the form',
    async (status) => {
      let release!: (response: [number, unknown]) => void;
      mock.onPost(ASSIST).reply(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      mock.onPatch(DRAFT).reply(200, view(2, { quantity: 'unknown' }));
      const hook = await started();
      let flight!: ReturnType<typeof hook.result.current.assist>;
      act(() => {
        flight = hook.result.current.assist('en');
      });
      await waitFor(() =>
        expect(mock.history.post.filter((request) => request.url === ASSIST)).toHaveLength(1),
      );
      act(() => hook.result.current.answer('quantity', 'unknown'));
      await act(async () => {
        await hook.result.current.flush();
      });
      expect(hook.result.current.session?.revision).toBe(2);
      await act(async () => {
        release([
          status,
          status === 200 ? { revision: 1, result: selected } : { error: { code: 'CONFLICT' } },
        ]);
        expect(await flight).toBeNull();
      });
      expect(hook.result.current.error).toBeNull();
      expect(hook.result.current.saved).toBe(true);
      expect(hook.result.current.aiResult).toBeNull();
      expect(hook.result.current.answers.quantity).toBe('unknown');
      act(() => hook.result.current.answer('workArea', 'kitchen'));
      expect(hook.result.current.saveState).toBe('dirty');
    },
  );
});

describe('Unknown answers across expired sessions', () => {
  it('keeps an unknown answer while automatic refresh retries its save', async () => {
    mock.onPatch(DRAFT).replyOnce(401);
    mock.onPatch(DRAFT).reply(200, view(2, { quantity: 'unknown' }));
    mock.onPost('/v1/auth/refresh').reply(200, {});
    const hook = await started();
    act(() => hook.result.current.answer('quantity', 'unknown'));
    await act(async () => {
      expect(await hook.result.current.flush()).toBe(true);
    });
    expect(hook.result.current.saved).toBe(true);
    expect(hook.result.current.answers.quantity).toBe('unknown');
    expect(mock.history.patch.map((request) => JSON.parse(request.data as string))).toEqual([
      { expectedRevision: 1, answers: { quantity: 'unknown' } },
      { expectedRevision: 1, answers: { quantity: 'unknown' } },
    ]);
    expect(mock.history.post.filter((request) => request.url === '/v1/auth/refresh')).toHaveLength(
      1,
    );
  });

  it('preserves pending answers after failed refresh and retries only after server ownership is confirmed', async () => {
    mock.onPatch(DRAFT).replyOnce(401);
    mock.onPost('/v1/auth/refresh').reply(401);
    const hook = await started();
    act(() => hook.result.current.answer('quantity', 'unknown'));
    await act(async () => {
      expect(await hook.result.current.flush()).toBe(false);
    });
    expect(hook.result.current.error).toBe('auth');
    expect(hook.result.current.answers.quantity).toBe('unknown');
    recordVerifiedLogin();
    mock.onGet(DRAFT).reply(200, view());
    mock.onPatch(DRAFT).reply(200, view(2, { quantity: 'unknown' }));
    await act(async () => {
      expect(await hook.result.current.retrySession()).toBe(true);
    });
    expect(hook.result.current.saved).toBe(true);
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.answers.quantity).toBe('unknown');
    expect(mock.history.get.filter((request) => request.url === DRAFT)).toHaveLength(1);
    expect(JSON.parse(mock.history.patch[1]!.data as string)).toEqual({
      expectedRevision: 1,
      answers: { quantity: 'unknown' },
    });
  });

  it('does not replay the previous user’s pending answer when the signed-in user cannot own the draft', async () => {
    mock.onPatch(DRAFT).reply(401);
    mock.onPost('/v1/auth/refresh').reply(401);
    const hook = await started();
    act(() => hook.result.current.answer('quantity', 'unknown'));
    await act(async () => {
      await hook.result.current.flush();
    });
    expect(hook.result.current.error).toBe('auth');
    recordVerifiedLogin();
    mock.onGet(DRAFT).reply(404);
    await act(async () => {
      await hook.result.current.retrySession();
    });
    expect(hook.result.current.error).toBe('missing');
    expect(mock.history.patch).toHaveLength(1);
  });

  it('requires conflict recovery instead of replaying an old answer over a draft changed during sign-in', async () => {
    mock.onPatch(DRAFT).reply(401);
    mock.onPost('/v1/auth/refresh').reply(401);
    const hook = await started();
    act(() => hook.result.current.answer('quantity', 'unknown'));
    await act(async () => {
      await hook.result.current.flush();
    });
    recordVerifiedLogin();
    mock.onGet(DRAFT).reply(200, view(3, { quantity: 6 }));
    await act(async () => {
      await hook.result.current.retrySession();
    });
    expect(hook.result.current.error).toBe('conflict');
    expect(hook.result.current.answers.quantity).toBe('unknown');
    expect(mock.history.patch).toHaveLength(1);
  });
});
