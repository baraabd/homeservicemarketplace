import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  IntakeSessionView,
  IntakeWorkItemInput,
  IntakeWorkItemView,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { intakeTestView, INTAKE_TEST_CATALOG } from './testFixtures';
import { useRequestIntake } from './useRequestIntake';

const ROOT = '/v1/me/request-intakes';
const fan: IntakeWorkItemInput = {
  id: 'fan-bedroom',
  workType: 'repair',
  answers: { asset: 'fan', quantity: 1, workArea: ['bedroom'], symptom: ['not_turning', 'noise'] },
};
const lights: IntakeWorkItemInput = {
  id: 'lights-living',
  workType: 'install',
  answers: {
    asset: 'lighting',
    quantity: 4,
    workArea: ['living_room'],
    existingConnections: 'ready',
  },
};

function view(items: IntakeWorkItemInput[], revision = 1): IntakeSessionView {
  const base = intakeTestView();
  const workItems: IntakeWorkItemView[] = items.map((item) => ({
    ...item,
    questions: [],
    evaluation: base.evaluation,
    review: base.review,
  }));
  return {
    ...base,
    revision,
    specialty: 'electrical',
    categoryId: 'cat-electrical',
    workType: items[0]!.workType,
    answers: {
      hazards: ['none'],
      propertyType: 'apartment',
      urgency: 'regular',
      ...items[0]!.answers,
    },
    workItems,
  };
}
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
function useFixture() {
  return useRequestIntake({
    categoryId: 'cat-electrical',
    categorySlug: 'electrical',
    initialDescription: 'Repair the bedroom fan and install four lights in the living room.',
    enabled: true,
  });
}
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
  mock.onGet(`${ROOT}/templates`).reply(200, {
    ...INTAKE_TEST_CATALOG,
    templates: [{ ...INTAKE_TEST_CATALOG.templates[0], specialty: 'electrical' }],
  });
  mock.onGet(ROOT).reply(200, { items: [] });
  mock.onPost(ROOT).reply(201, view([fan, lights]));
});
afterEach(() => mock.restore());

async function started() {
  const hook = renderHook(useFixture, { wrapper: Wrapper });
  await waitFor(() => expect(hook.result.current.template).toBeDefined());
  act(() => hook.result.current.changeWorkType('repair'));
  await act(async () => {
    await hook.result.current.start();
  });
  return hook;
}

describe('Multiple work item editing', () => {
  it('keeps task, quantities, symptoms and places attached to their own item', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).reply((config) => {
      const input = JSON.parse(config.data as string);
      return [200, view(input.workItems, 2)];
    });
    const hook = await started();
    act(() => hook.result.current.selectWorkItem(lights.id));
    act(() => {
      hook.result.current.answer('quantity', 6);
      hook.result.current.answer('workArea', ['living_room', 'hallway']);
    });
    await act(async () => {
      await hook.result.current.flush();
    });
    const saved = JSON.parse(mock.history.patch[0].data as string);
    expect(saved).toEqual({
      expectedRevision: 1,
      workItems: [
        fan,
        {
          ...lights,
          answers: { ...lights.answers, quantity: 6, workArea: ['living_room', 'hallway'] },
        },
      ],
    });
    act(() => hook.result.current.selectWorkItem(fan.id));
    expect(hook.result.current.workType).toBe('repair');
    expect(hook.result.current.answers).toMatchObject({
      quantity: 1,
      symptom: ['not_turning', 'noise'],
      workArea: ['bedroom'],
    });
  });

  it('does not reintroduce a dependent answer cleared by the server while another item is edited', async () => {
    let acknowledge!: (value: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    mock
      .onPatch(`${ROOT}/intake-owned`)
      .reply((config) => [200, view(JSON.parse(config.data as string).workItems, 3)]);
    const hook = await started();
    act(() => hook.result.current.changeWorkType('install'));
    let flight!: Promise<boolean>;
    act(() => {
      flight = hook.result.current.flush();
    });
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    act(() => {
      hook.result.current.selectWorkItem(lights.id);
      hook.result.current.answer('quantity', 8);
    });
    const installedFan: IntakeWorkItemInput = {
      ...fan,
      workType: 'install',
      answers: { asset: 'fan', quantity: 1, workArea: ['bedroom'] },
    };
    await act(async () => {
      acknowledge([200, view([installedFan, lights], 2)]);
      await flight;
    });
    expect(mock.history.patch).toHaveLength(2);
    const queued = JSON.parse(mock.history.patch[1].data as string);
    expect(queued.expectedRevision).toBe(2);
    expect(queued.workItems[0]).toEqual(installedFan);
    expect(queued.workItems[1].answers.quantity).toBe(8);
    expect(hook.result.current.activeWorkItemId).toBe(lights.id);
    expect(hook.result.current.answers.quantity).toBe(8);
  });

  it('does not resurrect a removed item when an earlier save returns', async () => {
    let acknowledge!: (value: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    mock
      .onPatch(`${ROOT}/intake-owned`)
      .reply((config) => [200, view(JSON.parse(config.data as string).workItems, 3)]);
    const hook = await started();
    act(() => {
      hook.result.current.selectWorkItem(lights.id);
      hook.result.current.answer('quantity', 5);
    });
    let flight!: Promise<boolean>;
    act(() => {
      flight = hook.result.current.flush();
    });
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    act(() => hook.result.current.removeWorkItem(lights.id));
    await act(async () => {
      acknowledge([
        200,
        view([fan, { ...lights, answers: { ...lights.answers, quantity: 5 } }], 2),
      ]);
      await flight;
    });
    expect(JSON.parse(mock.history.patch[1].data as string).workItems).toEqual([fan]);
    expect(hook.result.current.workItems).toHaveLength(1);
    expect(hook.result.current.activeWorkItemId).toBe(fan.id);
  });

  it('saves shared property answers once without rewriting other work items', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).reply(200, {
      ...view([fan, lights], 2),
      answers: { ...view([fan, lights]).answers, propertyType: 'house' },
    });
    const hook = await started();
    act(() => hook.result.current.answer('propertyType', 'house'));
    await act(async () => {
      await hook.result.current.flush();
    });
    expect(JSON.parse(mock.history.patch[0].data as string)).toEqual({
      expectedRevision: 1,
      answers: { propertyType: 'house' },
    });
    act(() => hook.result.current.selectWorkItem(lights.id));
    expect(hook.result.current.answers.propertyType).toBe('house');
    expect(hook.result.current.answers.quantity).toBe(4);
  });

  it('binds AI assistance to the selected item and drops a late response after switching items', async () => {
    let acknowledge!: (response: [number, unknown]) => void;
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    const hook = await started();
    act(() => hook.result.current.selectWorkItem(lights.id));
    let flight!: ReturnType<typeof hook.result.current.assist>;
    act(() => {
      flight = hook.result.current.assist('en');
    });
    await waitFor(() =>
      expect(mock.history.post.filter((request) => request.url?.endsWith('/assist'))).toHaveLength(
        1,
      ),
    );
    const request = mock.history.post.find((entry) => entry.url?.endsWith('/assist'))!;
    expect(JSON.parse(request.data as string)).toEqual({
      expectedRevision: 1,
      locale: 'en',
      workItemId: lights.id,
    });
    act(() => hook.result.current.selectWorkItem(fan.id));
    await act(async () => {
      acknowledge([
        200,
        {
          revision: 1,
          result: {
            ...intakeTestView().ai,
            mode: 'ai',
            workItemId: lights.id,
            suggestions: [{ fieldId: 'quantity', value: 4, evidence: 'four lights' }],
          },
        },
      ]);
      await flight;
    });
    expect(hook.result.current.aiResult).toBeNull();
    expect(hook.result.current.answers.quantity).toBe(1);
  });
});
