import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { RequestLookupCard } from './RequestLookupCard';
import { lookupRequest } from './lookupApi';
import { code, endpoint, record, server } from './__tests__/server';

it.each([
  [400, 'bad_request'],
  [401, 'unauthorized'],
  [403, 'forbidden'],
  [404, 'empty'],
  [500, 'error'],
  [503, 'error'],
] as const)(
  'redacts untrusted response data for %i in the API and DOM',
  async (status, expected) => {
    const payload = {
      ...record,
      message: 'private SQL diagnostic',
      error: { message: 'secret stack', details: { token: 'never render this' } },
    };
    server.use(http.get(endpoint, () => HttpResponse.json(payload, { status })));
    expect(await lookupRequest(code, new AbortController().signal)).toEqual({ status: expected });
    const onOpen = vi.fn();
    render(<RequestLookupCard lang="en" onOpen={onOpen} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    if (status === 404) await screen.findByText('No request found with this code.');
    else await screen.findByRole('alert');
    for (const value of [
      record.id,
      record.title,
      record.description,
      payload.message,
      payload.error.message,
      payload.error.details.token,
    ])
      expect(document.body.innerHTML).not.toContain(value);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Open request' })).toBeNull();
  },
);

it.each([
  { ...record, publicCode: 'R274M9K2X' },
  { ...record, id: null },
  { ...record, id: ' ' },
  { ...record, title: {}, service: null },
])('rejects successful responses with a mismatched identity or malformed record', async (body) => {
  server.use(http.get(endpoint, () => HttpResponse.json(body)));
  expect(await lookupRequest(code, new AbortController().signal)).toEqual({ status: 'error' });
});

it('returns only the requested public reference when a valid record includes private text', async () => {
  const body = { ...record, title: 'secret@example.test', service: 'private service' };
  server.use(http.get(endpoint, () => HttpResponse.json(body)));
  expect(await lookupRequest(code, new AbortController().signal)).toEqual({
    status: 'success',
    publicCode: code,
  });
});

it('redacts non-HTTP errors thrown by request interceptors', async () => {
  const key = api.interceptors.request.use(() => {
    throw new Error('private client details');
  });
  try {
    expect(await lookupRequest(code, new AbortController().signal)).toEqual({ status: 'error' });
  } finally {
    api.interceptors.request.eject(key);
  }
});
