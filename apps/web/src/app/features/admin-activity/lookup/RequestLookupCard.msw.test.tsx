import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { RequestLookupCard } from './RequestLookupCard';
import { code, endpoint, record, server } from './__tests__/server';

it('submits a normalized code to the real client and opens only the selected request', async () => {
  let calls = 0;
  server.use(
    http.get(endpoint, () => {
      calls++;
      return HttpResponse.json(record);
    }),
  );
  const onOpen = vi.fn();
  render(<RequestLookupCard lang="ar" onOpen={onOpen} />);
  const field = screen.getByRole('textbox', { name: 'رقم الطلب' });
  fireEvent.change(field, { target: { value: 'U278K4M2P' } });
  fireEvent.submit(screen.getByRole('form'));
  expect((await screen.findByRole('alert')).textContent).toContain('تحقّق من رقم الطلب');
  expect(calls).toBe(0);
  fireEvent.change(field, { target: { value: ' r-27 8k4M2P ' } });
  fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
  await screen.findByText('عُثر على الطلب');
  expect(screen.getByText(code).textContent).toBe(code);
  expect(screen.queryByText(record.title)).toBeNull();
  expect(calls).toBe(1);
  expect(document.body.innerHTML).not.toContain(record.id);
  expect(document.body.innerHTML).not.toContain(record.description);
  fireEvent.click(screen.getByRole('button', { name: 'فتح الطلب' }));
  expect(onOpen).toHaveBeenCalledWith(code);
});

it.each([
  [401, 'Your session expired'],
  [403, 'You do not have permission'],
] as const)(
  'distinguishes %i and allows an explicit retry after access returns',
  async (status, notice) => {
    server.use(http.get(endpoint, () => new HttpResponse(null, { status })));
    render(<RequestLookupCard lang="en" onOpen={vi.fn()} />);
    const field = screen.getByRole<HTMLInputElement>('textbox');
    fireEvent.change(field, { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect((await screen.findByRole('alert')).textContent).toContain(notice);
    expect(field.value).toBe(code);
    server.use(http.get(endpoint, () => HttpResponse.json({ ...record, title: null })));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Request found');
    expect(screen.queryByText(record.service)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it.each([204, 404])('offers an action when the API returns %i', async (status) => {
  server.use(http.get(endpoint, () => new HttpResponse(null, { status })));
  render(<RequestLookupCard lang="en" onOpen={vi.fn()} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('No request found with this code.');
  expect(screen.getByRole('button', { name: 'Change code' })).toBeTruthy();
});
