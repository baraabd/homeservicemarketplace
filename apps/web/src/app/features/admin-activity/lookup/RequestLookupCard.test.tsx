import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { lookupRequest, type LookupResult } from './lookupApi';
import { RequestLookupCard } from './RequestLookupCard';

vi.mock('./lookupApi', () => ({ lookupRequest: vi.fn() }));
const lookup = vi.mocked(lookupRequest);
const code = 'R278K4M2P';
beforeEach(() => {
  lookup.mockReset();
});

function setup() {
  const onOpen = vi.fn();
  const view = render(<RequestLookupCard lang="en" onOpen={onOpen} />);
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Request code' });
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Search' });
  return { ...view, onOpen, field, button };
}

it('guards the idle state, duplicate submissions and action while busy', async () => {
  let complete!: (result: LookupResult) => void;
  lookup.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const { field, button, onOpen } = setup();
  const form = screen.getByRole('form');
  expect(button.disabled).toBe(true);
  fireEvent.submit(form);
  expect(lookup).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: code } });
  fireEvent.click(button);
  fireEvent.submit(form);
  expect(form.getAttribute('aria-busy')).toBe('true');
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('progressbar')).toBeTruthy();
  expect(button.disabled && field.disabled).toBe(true);
  expect(lookup).toHaveBeenCalledTimes(1);
  complete({ status: 'success', publicCode: code });
  const action = await screen.findByRole('button', { name: 'Open request' });
  expect(form.getAttribute('aria-busy')).toBe('false');
  expect(button.getAttribute('aria-busy')).toBe('false');
  expect(screen.queryByRole('progressbar')).toBeNull();
  fireEvent.click(action);
  expect(onOpen).toHaveBeenCalledWith(code);
  fireEvent.change(field, { target: { value: 'R27' } });
  expect(screen.queryByText('Request found')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open request' })).toBeNull();
});

it('allows changing an unknown code and restores focus', async () => {
  lookup.mockResolvedValueOnce({ status: 'empty' });
  const { field, button } = setup();
  fireEvent.change(field, { target: { value: code } });
  fireEvent.click(button);
  await screen.findByText('No request found with this code.');
  fireEvent.click(screen.getByRole('button', { name: 'Change code' }));
  expect(field.value).toBe('');
  expect(document.activeElement).toBe(field);
  expect(button.disabled).toBe(true);
});

it('retries a rejected request with the input intact and without leaking the exception', async () => {
  lookup.mockRejectedValueOnce(new Error('PRIVATE')).mockResolvedValueOnce({ status: 'empty' });
  const { field, button } = setup();
  fireEvent.change(field, { target: { value: code } });
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toContain('Could not load');
  expect(document.body.innerHTML).not.toContain('PRIVATE');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('No request found with this code.');
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(lookup.mock.calls[1][0]).toBe(code);
  expect(field.value).toBe(code);
});

it.each(['resolved', 'rejected'])(
  'aborts on unmount and discards a late %s lookup',
  async (outcome) => {
    let settle!: () => void;
    lookup.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          settle = () => {
            if (outcome === 'resolved') resolve({ status: 'success', publicCode: code });
            else reject(new Error('late error'));
          };
        }),
    );
    const { field, button, onOpen, unmount } = setup();
    fireEvent.change(field, { target: { value: code } });
    fireEvent.click(button);
    const signal = lookup.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
    setup();
    settle();
    await Promise.resolve();
    expect(screen.queryByText('Request found')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  },
);
