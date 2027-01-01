import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { RequestLookupCard } from './RequestLookupCard';
import { code, endpoint, record, server } from './__tests__/server';

it('drops the prior preview immediately and never renders a 403 body after permission is revoked', async () => {
  const onOpen = vi.fn();
  server.use(http.get(endpoint, () => HttpResponse.json(record)));
  render(<RequestLookupCard lang="ar" onOpen={onOpen} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: code } });
  const search = screen.getByRole('button', { name: 'بحث' });
  fireEvent.click(search);
  await screen.findByText('عُثر على الطلب');
  expect(screen.queryByText(record.title)).toBeNull();
  server.use(
    http.get(endpoint, () =>
      HttpResponse.json(
        {
          ...record,
          message: 'raw-error',
          details: { email: 'secret@example.test' },
        },
        { status: 403 },
      ),
    ),
  );
  fireEvent.click(search);
  expect(screen.queryByText('عُثر على الطلب')).toBeNull();
  expect(screen.queryByText(code)).toBeNull();
  expect((await screen.findByRole('alert')).textContent).toContain('ليست لديك صلاحية');
  for (const secret of [
    record.title,
    record.id,
    record.description,
    'raw-error',
    'secret@example.test',
  ])
    expect(document.body.innerHTML).not.toContain(secret);
  expect(screen.queryByRole('button', { name: 'فتح الطلب' })).toBeNull();
  expect(onOpen).not.toHaveBeenCalled();
});
