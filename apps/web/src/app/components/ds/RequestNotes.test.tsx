import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BidNote } from './BidNote';
import { RequestNotes } from './RequestNotes';

const inspection = 'يلزم تأكيد التفاصيل بمعاينة المهني قبل اعتماد التنفيذ أو السعر.';
const arabic = [
  'إصلاح عطل — التمديدات الصحية',
  inspection,
  'ما نوع المكان؟ شقة',
  'أين سيجري العمل داخل المكان؟ المطبخ، الحمام',
  'حدد الغرفة أو الموضع لتسهيل وصول المهني تحت المجلى',
  'كم عدد القطع أو النقاط التي تحتاج إلى إصلاح؟ 2',
  'متى تحتاج الخدمة؟ مستعجلة حسب توفر المهنيين',
  'وصف العميل: يتسرب الماء عند فتح الصنبور.',
  '',
  'متى تصل؟ رقم الشقة: B-12',
].join('\r\n');

describe('RequestNotes', () => {
  it('renders the published Arabic scope, inspection notice and intact narrative even in English UI', () => {
    render(<RequestNotes lang="en" description={arabic} />);
    const section = screen.getByRole('region', { name: 'Request notes' });
    expect(section).toHaveAttribute('dir', 'ltr');
    const body = section.querySelector('[lang="ar"]')!;
    expect(body).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText(inspection)).toBeInTheDocument();
    expect(screen.getAllByRole('term')).toHaveLength(5);
    expect(screen.getAllByRole('definition').map((item) => item.textContent)).toEqual([
      'شقة',
      'المطبخ، الحمام',
      'تحت المجلى',
      '2',
      'مستعجلة حسب توفر المهنيين',
    ]);
    const narrative = screen.getByText(/يتسرب الماء/);
    expect(narrative).toHaveAttribute('dir', 'auto');
    expect(narrative.textContent).toBe('يتسرب الماء عند فتح الصنبور.\n\nمتى تصل؟ رقم الشقة: B-12');
  });

  it('retains shared and item-specific answers in a multi-work request and unfamiliar lines', () => {
    const description = [
      'Plumbing — 2 work items',
      'What type of property is this? House or villa',
      'Item 1: Repair a fault — Plumbing',
      'Where in the property is the work needed? Kitchen',
      'Item 2: New installation — Plumbing',
      'Where in the property is the work needed? Bathroom',
      'Additional legacy detail',
      'Customer description: Please call: 9:00',
      'Item 3: This line belongs to the customer.',
    ].join('\n');
    render(<RequestNotes lang="ar" description={description} />);
    expect(screen.getByRole('region', { name: 'ملاحظات الطلب' })).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { name: /^Plumbing/ }).closest('[dir]')).toHaveAttribute(
      'dir',
      'ltr',
    );
    expect(screen.getAllByRole('heading', { name: /^Item / })).toHaveLength(2);
    expect(screen.getAllByRole('definition').map((node) => node.textContent)).toEqual([
      'House or villa',
      'Kitchen',
      'Bathroom',
    ]);
    expect(screen.getByText('Additional legacy detail')).toBeInTheDocument();
    expect(screen.getByText(/Please call: 9:00/)).toHaveTextContent(
      'Item 3: This line belongs to the customer.',
    );
  });

  it('preserves ordinary multiline notes verbatim as text without parsing questions or markup', () => {
    const note = 'Please call? Yes\n\nوصف العميل: <em>مهم</em>\n' + 'x'.repeat(500);
    const { container } = render(<RequestNotes lang="ar" description={note} />);
    const text = screen.getByText(/Please call/);
    expect(text.textContent).toBe(note);
    expect(text).toHaveAttribute('dir', 'auto');
    expect(container.querySelector('em, dl')).toBeNull();
  });

  it('shows no empty card and mounts only the opened bid’s notes', () => {
    render(
      <>
        <RequestNotes lang="ar" description={null} />
        <RequestNotes lang="en" description="  " collapsible />
        <RequestNotes lang="en" description={arabic} collapsible />
        <RequestNotes lang="en" description="Second customer" collapsible />
      </>,
    );
    const sections = screen.getAllByRole('region');
    expect(sections).toHaveLength(2);
    const toggle = within(sections[0]).getByRole('button', { name: 'Request notes' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(inspection)).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(inspection)).toBeVisible();
    expect(screen.queryByText('Second customer')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByText(inspection)).toBeNull();
  });

  it('keeps the bid author and line breaks separate from the customer notes', () => {
    const note = 'سأحضر غدًا\n10:00 AM';
    const { rerender } = render(<BidNote lang="ar" viewer="seeker" note={note} />);
    expect(screen.getByText('ملاحظة المهني على العرض')).toBeInTheDocument();
    expect(screen.getByRole('definition').textContent).toBe(note);
    rerender(<BidNote lang="en" viewer="provider" note={note} />);
    expect(screen.getByText('Your bid note')).toBeInTheDocument();
    expect(screen.getByRole('definition')).toHaveAttribute('dir', 'auto');
    rerender(<BidNote lang="ar" viewer="provider" note=" " />);
    expect(screen.queryByRole('definition')).toBeNull();
  });
});
