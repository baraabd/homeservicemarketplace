import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';

import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { AdminDashboard } from './AdminDashboard';
import { SplashDurationSetting } from './SplashDurationSetting';

// Sprint 6.5 — Admin Settings wiring.
//
// What these tests pin:
//  - Settings tab fires GET /v1/admin/settings (bulk envelope).
//  - Editor renders one input per schema field with the current value.
//  - Save calls PATCH /v1/admin/settings with only the changed keys.
//  - Validation error is shown without firing the request.
//  - Success state surfaces "Saved" copy after a mutation.

const ADMIN_ME = {
  id: 'u-admin-1',
  email: 'admin@admin.com',
  firstName: 'Admin',
  lastName: 'Admin',
  status: 'ACTIVE' as const,
  emailVerifiedAt: '2026-04-29T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['admin' as const],
};

const SCHEMA = [
  {
    key: 'platform_fee_bps',
    type: 'integer' as const,
    description: 'Platform fee bps',
    default: 1000,
    min: 0,
    max: 10000,
  },
  {
    key: 'default_currency',
    type: 'currency' as const,
    description: 'Default currency code',
    default: 'SYP',
    inEffect: false,
  },
  {
    key: 'support_email',
    type: 'email' as const,
    description: 'Support inbox',
    default: 'support@homeservicemarketplace.local',
  },
  {
    key: 'feature_show_hourly_rate',
    type: 'boolean' as const,
    description: 'Show hourly rate option',
    default: false,
  },
];

const BULK = {
  values: {
    platform_fee_bps: 1000,
    default_currency: 'SYP',
    support_email: 'support@example.com',
    feature_show_hourly_rate: false,
  },
  defaults: {
    platform_fee_bps: 1000,
    default_currency: 'SYP',
    support_email: 'support@homeservicemarketplace.local',
    feature_show_hourly_rate: false,
  },
  schema: SCHEMA,
  lastUpdatedAt: '2026-05-02T00:00:00.000Z',
};

function renderAdmin() {
  return render(
    <MemoryRouter>
      <AuthProvider client={qc}>
        <LanguageProvider>
          <EcosystemProvider>
            <AdminDashboard />
          </EcosystemProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

let mock: MockAdapter;
let qc: QueryClient;
beforeEach(() => {
  mock = new MockAdapter(api);
  qc = createAuthQueryClient();
});
afterEach(() => {
  mock.restore();
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
});

function openSettingsTab() {
  fireEvent.click(screen.getByRole('button', { name: /^Settings|^الإعدادات/i }));
}

describe('AdminDashboard — Settings (Sprint 6.5)', () => {
  it.each([true, undefined])(
    'omits a pending sign-in channel change after losing authority (primary was %s)',
    async (primary) => {
      const viewer = {
        ...ADMIN_ME,
        isPrimaryAdmin: primary,
        phoneNumber: '+12025550123',
        phoneVerifiedAt: ADMIN_ME.emailVerifiedAt,
      };
      const settings = {
        ...BULK,
        schema: [...SCHEMA, { key: 'auth.otpChannel', type: 'string' }],
        values: { ...BULK.values, 'auth.otpChannel': 'email' },
      };
      mock.onGet('/v1/auth/session').reply(200, viewer);
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'email', whatsappAvailable: true });
      mock.onGet('/v1/admin/settings').reply(200, settings);
      mock.onPatch('/v1/admin/settings').reply(200, settings);
      renderAdmin();
      openSettingsTab();
      const option = await screen.findByRole('radio', { name: 'WhatsApp only' });
      await waitFor(() => expect(option).toBeEnabled());
      if (primary)
        expect(screen.getByRole('link', { name: /Technical team accounts/ })).toBeVisible();
      fireEvent.click(option);
      expect(option).toBeChecked();
      const save = screen.getByRole('button', { name: 'Save changes' });
      expect(save).toBeEnabled();

      qc.setQueryData(['auth', 'me'], { ...viewer, isPrimaryAdmin: false });
      await waitFor(() => expect(option).toBeDisabled());
      expect(screen.getByRole('radio', { name: 'WhatsApp or email' })).toBeDisabled();
      expect(screen.queryByRole('link', { name: /Technical team accounts/ })).toBeNull();
      expect(option).not.toBeChecked();
      expect(save).toBeDisabled();
      expect(screen.getByText(/Only the primary administrator/)).toBeVisible();
      fireEvent.change(screen.getByLabelText('support_email'), {
        target: { value: 'new@example.test' },
      });
      fireEvent.click(save);
      await waitFor(() => expect(mock.history.patch).toHaveLength(1));
      expect(JSON.parse(mock.history.patch[0].data)).toEqual({
        values: { support_email: 'new@example.test' },
      });
    },
  );

  it.each([
    ['email', 'both', 'WhatsApp or email'],
    ['both', 'whatsapp', 'WhatsApp only'],
    ['whatsapp', 'email', 'Email only'],
  ])(
    'lets the primary administrator discard or save a change from %s to %s',
    async (initial, next, label) => {
      const settings = {
        ...BULK,
        schema: [...SCHEMA, { key: 'auth.otpChannel', type: 'string' }],
        values: { ...BULK.values, 'auth.otpChannel': initial },
      };
      mock.onGet('/v1/auth/session').reply(200, {
        ...ADMIN_ME,
        isPrimaryAdmin: true,
        phoneNumber: '+12025550123',
        phoneVerifiedAt: ADMIN_ME.emailVerifiedAt,
      });
      mock.onGet('/v1/auth/config').reply(200, { otpChannel: 'whatsapp', whatsappAvailable: true });
      mock.onGet('/v1/admin/settings').reply(() => [200, settings]);
      mock.onPatch('/v1/admin/settings').reply(() => {
        settings.values['auth.otpChannel'] = next;
        return [200, { ...settings, changedKeys: ['auth.otpChannel'] }];
      });
      renderAdmin();
      openSettingsTab();

      const option = await screen.findByRole('radio', { name: label });
      await waitFor(() => expect(option).toBeEnabled());
      const save = screen.getByRole('button', { name: 'Save changes' });
      const discard = screen.getByRole('button', { name: 'Discard' });
      const active = screen.getByRole('radio', { checked: true });
      expect(active).toHaveAttribute('value', initial);
      fireEvent.click(option);
      expect(option).toBeChecked();
      expect(active).toHaveAccessibleDescription(/Current setting/);
      expect(screen.getByText(/This selection is not saved yet/)).toBeVisible();
      if (next === 'whatsapp')
        expect(screen.getByText(/blocks access to the staff portal/)).toBeVisible();
      if (next !== 'both') expect(screen.getByText(/resend its pending codes/)).toBeVisible();
      fireEvent.click(discard);
      expect(active).toBeChecked();
      expect(save).toBeDisabled();
      expect(mock.history.patch).toHaveLength(0);

      fireEvent.click(option);
      fireEvent.click(save);
      await screen.findByText(/✓ Saved/);
      expect(mock.history.patch).toHaveLength(1);
      expect(JSON.parse(mock.history.patch[0].data)).toEqual({
        values: { 'auth.otpChannel': next },
      });
      expect(option).toHaveAccessibleDescription(/Current setting/);
      expect(save).toBeDisabled();
    },
  );

  it('renders editors from /v1/admin/settings (no setTimeout fake)', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, BULK);

    renderAdmin();
    openSettingsTab();

    // Wait until the integer editor has hydrated (the useEffect that
    // copies bulk values into the draft fires one tick after the
    // schema renders).
    await waitFor(() => {
      const feeInput = screen.getByLabelText('platform_fee_bps') as HTMLInputElement;
      expect(feeInput.value).toBe('1000');
    });
    expect(screen.getByTestId('setting-readonly-default_currency')).toHaveTextContent('SYP');
    expect(screen.queryByText(/USD/)).toBeNull();
    expect(screen.getByText('support_email')).toBeInTheDocument();
    expect(screen.getByText('feature_show_hourly_rate')).toBeInTheDocument();
  });

  it('PATCHes /v1/admin/settings with only the changed keys', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, BULK);
    let patched: { values?: Record<string, unknown> } | null = null;
    mock.onPatch('/v1/admin/settings').reply((config) => {
      patched = JSON.parse(config.data as string);
      return [
        200,
        {
          values: { ...BULK.values, platform_fee_bps: 1500 },
          changedKeys: ['platform_fee_bps'],
          lastUpdatedAt: '2026-05-02T01:00:00.000Z',
        },
      ];
    });

    renderAdmin();
    openSettingsTab();

    await waitFor(() => expect(screen.getByText('platform_fee_bps')).toBeInTheDocument());
    const feeInput = screen.getByLabelText('platform_fee_bps') as HTMLInputElement;
    fireEvent.change(feeInput, { target: { value: '1500' } });

    fireEvent.click(screen.getByRole('button', { name: /Save changes|حفظ التغييرات/i }));
    await waitFor(() => expect(patched).not.toBeNull());
    // Only the dirty key is sent.
    expect(patched?.values).toEqual({ platform_fee_bps: 1500 });
  });

  it('shows a client-side validation error for an invalid value (no PATCH)', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, BULK);
    let patched = false;
    mock.onPatch('/v1/admin/settings').reply(() => {
      patched = true;
      return [200, { values: BULK.values, changedKeys: [], lastUpdatedAt: null }];
    });

    renderAdmin();
    openSettingsTab();

    await waitFor(() => expect(screen.getByText('platform_fee_bps')).toBeInTheDocument());
    // 99999 violates max=10000.
    const feeInput = screen.getByLabelText('platform_fee_bps') as HTMLInputElement;
    fireEvent.change(feeInput, { target: { value: '99999' } });

    fireEvent.click(screen.getByRole('button', { name: /Save changes|حفظ التغييرات/i }));
    // The field-level alert renders with role="alert" — disambiguates
    // from the bottom-line "fix errors" status pill.
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Must be ≤ 10000/i));
    expect(patched).toBe(false);
  });

  it('shows success copy after a successful save', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, BULK);
    mock.onPatch('/v1/admin/settings').reply(200, {
      values: { ...BULK.values, platform_fee_bps: 1500 },
      changedKeys: ['platform_fee_bps'],
      lastUpdatedAt: '2026-05-02T01:00:00.000Z',
    });

    renderAdmin();
    openSettingsTab();
    await waitFor(() => expect(screen.getByText('platform_fee_bps')).toBeInTheDocument());
    const feeInput = screen.getByLabelText('platform_fee_bps') as HTMLInputElement;
    fireEvent.change(feeInput, { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes|حفظ التغييرات/i }));

    // Refetch will now return the new value, which after the
    // invalidate cycle clears the dirty state and surfaces "Saved".
    mock.onGet('/v1/admin/settings').reply(200, {
      ...BULK,
      values: { ...BULK.values, platform_fee_bps: 1500 },
    });
    await waitFor(() => expect(screen.getByText(/✓ Saved|تم الحفظ/i)).toBeInTheDocument());
  });

  it('does not leak server env secrets in the DOM', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, BULK);

    renderAdmin();
    openSettingsTab();
    await waitFor(() => expect(screen.getByText('platform_fee_bps')).toBeInTheDocument());
    const dom = document.body.textContent ?? '';
    expect(dom).not.toContain('JWT_SECRET');
    expect(dom).not.toContain('DATABASE_URL');
    expect(dom).not.toContain('codeHash');
  });
});

describe('Splash duration', () => {
  const field = {
    key: 'app.splashDurationSeconds',
    type: 'integer' as const,
    description: 'Minimum splash duration',
    min: 0,
    max: 10,
    default: 3,
  };

  it('discards the draft and saves zero explicitly without editing other settings', async () => {
    const settings = (seconds: number) => ({
      ...BULK,
      schema: [...BULK.schema, field],
      values: { ...BULK.values, [field.key]: seconds },
      defaults: { ...BULK.defaults, [field.key]: field.default },
    });
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock
      .onGet('/v1/admin/settings')
      .replyOnce(200, settings(6))
      .onGet('/v1/admin/settings')
      .reply(200, settings(0));
    mock.onPatch('/v1/admin/settings').reply(200, {
      values: settings(0).values,
      changedKeys: [field.key],
      lastUpdatedAt: BULK.lastUpdatedAt,
    });

    renderAdmin();
    openSettingsTab();
    const slider = await screen.findByRole('slider', {
      name: /Minimum display time|الحد الأدنى للعرض/,
    });
    const save = screen.getByRole('button', { name: /Save changes|حفظ التغييرات/ });
    expect(slider).toHaveValue('6');
    expect(screen.queryByLabelText(field.key)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Default ·|الافتراضي ·/ }));
    expect(slider).toHaveValue('3');
    fireEvent.change(slider, { target: { value: '10' } });
    expect(screen.getByRole('button', { name: /Add one second|إضافة ثانية/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Discard|إلغاء/ }));
    expect(slider).toHaveValue('6');
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /No extra wait|دون انتظار إضافي/ }));
    expect(slider).toHaveValue('0');
    expect(screen.getByRole('button', { name: /Preview duration|معاينة المدة/ })).toBeDisabled();
    expect(mock.history.patch).toHaveLength(0);
    fireEvent.click(save);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({ values: { [field.key]: 0 } });
    expect(await screen.findByText(/✓ Saved|تم الحفظ/)).toBeInTheDocument();
    expect(slider).toHaveValue('0');
  });

  it('previews the draft in Arabic, cancels stale timers and never edits the duration', () => {
    vi.useFakeTimers();
    try {
      const onChange = vi.fn();
      const editor = (value: number) => (
        <SplashDurationSetting
          field={field}
          value={value}
          savedValue={3}
          lang="ar"
          disabled={false}
          onChange={onChange}
        />
      );
      const { rerender } = render(editor(2));
      expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', 'ثانيتان');
      fireEvent.click(screen.getByRole('button', { name: 'معاينة المدة' }));
      act(() => vi.advanceTimersByTime(1999));
      expect(screen.getByRole('button', { name: 'إيقاف المعاينة' })).toBeEnabled();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByText('انتهت المعاينة')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'معاينة المدة' }));
      rerender(editor(4));
      act(() => vi.advanceTimersByTime(4000));
      expect(screen.queryByText('انتهت المعاينة')).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AdminDashboard — Settings honesty (R17-D)', () => {
  const R17D_BULK = {
    values: { platform_fee_bps: 1000, verification_policy_max_documents: 10 },
    defaults: { platform_fee_bps: 1000, verification_policy_max_documents: 10 },
    schema: [
      {
        key: 'platform_fee_bps',
        type: 'integer' as const,
        description: 'Not read by any fee calculation.',
        default: 1000,
        min: 0,
        max: 10000,
        inEffect: false,
      },
      {
        key: 'verification_policy_max_documents',
        type: 'integer' as const,
        description: 'Ceiling per policy version.',
        default: 10,
        min: 1,
        max: 20,
        inEffect: true,
      },
    ],
    lastUpdatedAt: null,
  };

  it('shows a setting the platform does not read as read-only and never saves it', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, R17D_BULK);
    let patched: { values?: Record<string, unknown> } | null = null;
    mock.onPatch('/v1/admin/settings').reply((config) => {
      patched = JSON.parse(config.data as string);
      return [200, { values: R17D_BULK.values, changedKeys: [], lastUpdatedAt: null }];
    });

    renderAdmin();
    openSettingsTab();

    const readOnly = await screen.findByTestId('setting-readonly-platform_fee_bps');
    expect(readOnly).toHaveTextContent(/does not read this setting|لا تقرأ المنصة/);
    expect(screen.queryByLabelText('platform_fee_bps')).toBeNull();

    const docs = (await screen.findByLabelText(
      'verification_policy_max_documents',
    )) as HTMLInputElement;
    await waitFor(() => expect(docs.value).toBe('10'));
    fireEvent.change(docs, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes|حفظ التغييرات/i }));
    await waitFor(() => expect(patched).not.toBeNull());
    expect(patched?.values).toEqual({ verification_policy_max_documents: 12 });
  });

  it('explains a 403 instead of echoing the server text, and does not claim a save', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/settings').reply(200, R17D_BULK);
    mock.onPatch('/v1/admin/settings').reply(403, { error: { code: 'FORBIDDEN', message: 'raw' } });

    renderAdmin();
    openSettingsTab();

    const docs = (await screen.findByLabelText(
      'verification_policy_max_documents',
    )) as HTMLInputElement;
    await waitFor(() => expect(docs.value).toBe('10'));
    fireEvent.change(docs, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes|حفظ التغييرات/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /permissions no longer allow|لم تعد صلاحياتك/,
    );
    expect(screen.queryByText(/✓/)).toBeNull();
  });
});
