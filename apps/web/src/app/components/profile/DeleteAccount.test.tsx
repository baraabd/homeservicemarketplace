import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter } from 'react-router';
import { api, DELETE_ACCOUNT_PATH } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { isLocallySignedOut } from '../../../lib/auth-session-boundary';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { DeleteAccount } from './DeleteAccount';

let mock: MockAdapter;
let client: ReturnType<typeof createAuthQueryClient>;

beforeEach(() => {
  mock = new MockAdapter(api);
  client = createAuthQueryClient();
});
afterEach(() => {
  cleanup();
  client.clear();
  mock.restore();
});

function mount(role = 'customer', fallback: 'ar' | 'en' = 'en') {
  client.setQueryData(['auth', 'me'], {
    id: 'principal',
    roles: [role],
    email: 'member@example.test',
  });
  render(
    <AuthProvider client={client}>
      <MemoryRouter>
        <LanguageProvider fallback={fallback}>
          <DeleteAccount />
        </LanguageProvider>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('Delete account', () => {
  it('keeps deletion unavailable to staff', () => {
    mount('admin');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('needs explicit confirmation and clears it after cancel', () => {
    mount();
    fireEvent.click(screen.getByText('Delete account'));
    const remove = screen.getByText('Delete permanently');
    expect(remove).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'DELETE' } });
    expect(remove).toBeEnabled();
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(screen.getByText('Delete account'));
    expect(screen.getByText('Delete permanently')).toBeDisabled();
    expect(mock.history.delete).toHaveLength(0);
  });

  it('clears private caches and broadcasts session end only after a confirmed Arabic provider deletion', async () => {
    const reset = vi.fn();
    window.addEventListener('auth:credentials-reset', reset, { once: true });
    mock.onDelete(DELETE_ACCOUNT_PATH).reply(204);
    client.setQueryData(['private'], 'secret');
    mount('provider', 'ar');
    fireEvent.click(screen.getByText('حذف الحساب'));
    expect(screen.getByRole('alertdialog')).toHaveAttribute('dir', 'rtl');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'حذف' } });
    fireEvent.click(screen.getByText('حذف نهائي'));
    await waitFor(() => expect(reset).toHaveBeenCalledOnce());
    expect(mock.history.delete).toHaveLength(1);
    expect(JSON.parse(mock.history.delete[0]!.data)).toEqual({
      expectedUserId: 'principal',
      confirmation: 'حذف',
    });
    expect(client.getQueryData(['auth', 'me'])).toBeNull();
    expect(client.getQueryData(['private'])).toBeUndefined();
    expect(isLocallySignedOut()).toBe(true);
  });

  it.each([
    [409, 'ACCOUNT_OPEN_BID', 'Withdraw pending quotes'],
    [403, 'ACCOUNT_REAUTH_REQUIRED', 'Sign in again'],
    [401, 'AUTH_INVALID_CREDENTIALS', 'Sign in again'],
    [503, 'DEPENDENCY_UNAVAILABLE', 'Deletion could not be confirmed'],
  ] as const)(
    'leaves the session in place and never refreshes or replays on %s',
    async (status, code, message) => {
      mock.onDelete(DELETE_ACCOUNT_PATH).reply(status, { error: { code } });
      mount();
      fireEvent.click(screen.getByText('Delete account'));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'DELETE' } });
      fireEvent.click(screen.getByText('Delete permanently'));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(mock.history.delete).toHaveLength(1);
      expect(mock.history.post).toHaveLength(0);
      expect(client.getQueryData(['auth', 'me'])).toMatchObject({ id: 'principal' });
      expect(isLocallySignedOut()).toBe(false);
    },
  );
});
