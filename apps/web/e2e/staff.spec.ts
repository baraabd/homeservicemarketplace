import { test, expect } from '@playwright/test';
import type { StaffMember, StaffWorkResponse } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, seedLanguage, signedInAdmin, stubApi } from './fixtures';

const employee: StaffMember = {
  id: 'employee',
  phoneNumber: null,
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
    extra: { '/admin/team': { members: [employee], audit: [], otpChannel: 'email' } },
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

test('Arabic WhatsApp invite keeps the draft after a contact conflict and saves the corrected number', async ({
  page,
}) => {
  await seedLanguage(page, 'ar');
  await stubApi(page, {
    me: { ...signedInAdmin(), email: 'owner@example.test', isPrimaryAdmin: true },
    extra: { '/admin/team': { members: [], audit: [], otpChannel: 'whatsapp' } },
  });
  const attempts: unknown[] = [];
  await page.route('**/v1/admin/team/invite', async (route) => {
    const body = route.request().postDataJSON();
    attempts.push(body);
    if (attempts.length === 1)
      return route.fulfill({
        status: 409,
        json: { success: false, error: { code: 'STAFF_PHONE_IN_USE' } },
      });
    return route.fulfill({
      status: 201,
      json: { member: { ...employee, ...body, status: 'INVITED' } },
    });
  });
  await page.goto('/admin/team');
  await page.getByRole('button', { name: 'دعوة موظف' }).click();
  const dialog = page.getByRole('dialog');
  const email = dialog.getByLabel('بريد العمل', { exact: true });
  const phone = dialog.getByLabel('رقم الموبايل', { exact: true });
  const review = dialog.getByRole('button', { name: 'مراجعة القرار' });
  const confirm = dialog.getByRole('button', { name: 'تأكيد القرار' });
  await dialog.getByLabel('الاسم الأول').fill('ليلى');
  await dialog.getByLabel('اسم العائلة').fill('حسن');
  await email.fill('owner@example.test');
  await page.keyboard.press('Tab');
  await expect(dialog.getByText(/هذا بريد حسابك الرئيسي/)).toBeVisible();
  await email.fill('worker@example.test');
  await dialog.getByLabel('مساعد إداري', { exact: true }).check();
  await dialog.getByLabel('سبب القرار').fill('مراجعة دليل الخدمات');
  await expect(review).toBeDisabled();
  await phone.fill('٠٩٤٤ ١٢٣ ٤٥٦');
  await review.click();
  await expect(dialog.getByText('+963944123456', { exact: true })).toBeVisible();
  await confirm.click();
  await expect(phone).toBeFocused();
  await expect(dialog.getByRole('alert')).toContainText('الرقم مسجّل');
  await expect(email).toHaveValue('worker@example.test');
  await expect(dialog.getByLabel('مساعد إداري', { exact: true })).toBeChecked();
  await expect(review).toBeDisabled();
  await expectNoHorizontalPageOverflow(page);
  await phone.fill('0944123457');
  await review.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect(attempts).toEqual(
    ['+963944123456', '+963944123457'].map((phoneNumber) => ({
      firstName: 'ليلى',
      lastName: 'حسن',
      email: 'worker@example.test',
      phoneNumber,
      expectedChannel: 'whatsapp',
      reason: 'مراجعة دليل الخدمات',
      roles: ['admin_assistant'],
    })),
  );
});
