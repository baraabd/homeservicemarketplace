import { test, expect } from '@playwright/test';
import type { StaffMember, StaffWorkResponse } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

const employee: StaffMember = {
  id: 'employee',
  email: 'service-operations-employee@example.test',
  firstName: 'ليلى',
  lastName: 'حسن',
  roles: ['support_agent'],
  status: 'ACTIVE',
  version: 3,
  expiresAt: null,
  activeSessions: 1,
  acceptedAt: '2026-07-14T05:10:00Z',
  invitationExpiresAt: '2026-07-16T05:10:00Z',
};
const work: StaffWorkResponse = {
  roles: employee.roles,
  areas: ['support'],
  area: 'support',
  available: false,
  permissions: ['support:read', 'support:respond', 'staff:ticket:context'],
  actions: ['availability'],
  nextCursor: null,
  items: [
    {
      id: 'ticket-1',
      version: '3',
      status: 'IN_PROGRESS',
      title: 'SUP-001',
      subtitle: 'مراجعة حالة الطلب',
      updatedAt: '2026-07-14T07:15:00Z',
      fields: [{ label: 'message', value: 'كيف أتابع حالة طلبي؟' }],
      actions: ['reply', 'ticket_context', 'release'],
    },
  ],
};

test('Arabic owner can inspect the role matrix and open an accessible employee invitation', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), isPrimaryAdmin: true },
    extra: { '/admin/team': { members: [employee], audit: [] } },
  });
  await page.goto('/admin/team');
  const invite = page.getByRole('button', { name: 'دعوة موظف' });
  await expect(page.getByText(employee.email)).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'مصفوفة الصلاحيات' }).click();
  await page.getByText('موظف الدعم', { exact: false }).first().click();
  await expect(page.getByText('support:respond')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await invite.click();
  const dialog = page.getByRole('dialog', { name: 'دعوة موظف' });
  await expect(dialog.getByLabel('الاسم الأول')).toBeVisible();
  await dialog.getByLabel('محاسب', { exact: true }).check();
  await expect(dialog.getByLabel('مدير مالي', { exact: true })).toBeDisabled();
  await expectNoHorizontalPageOverflow(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('employee arriving through an admin URL loads only their workspace and never the admin shell', async ({
  page,
}) => {
  const calls: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/v1/')) calls.push(path);
  });
  await seedLanguage(page, 'ar');
  await stubApi(page, { me: { ...signedInAdmin(), ...employee }, extra: { '/staff/work': work } });
  await page.goto('/admin/team');
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByRole('heading', { name: 'التذاكر المسندة' })).toBeVisible();
  await expect(page.getByRole('switch')).not.toBeChecked();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole('button', { name: 'رد على التذكرة' }).click();
  await expect(page.getByLabel('نص الرد')).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  expect(calls.filter((path) => path.startsWith('/v1/admin/'))).toEqual([]);
  expect(calls).toContain('/v1/staff/work');
});
