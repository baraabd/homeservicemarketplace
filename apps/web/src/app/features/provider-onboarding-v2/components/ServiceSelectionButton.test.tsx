import { SERVICE_SPECIALTIES } from '@homeservicemarketplace/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ServiceSelectionButton } from './ServiceSelectionButton';

function renderChoice(icon?: string, selected = false) {
  const onToggle = vi.fn();
  const result = render(
    <ServiceSelectionButton
      label="دهانات داخلية"
      icon={icon}
      selected={selected}
      selectedLabel="تم الاختيار"
      unselectedLabel="اضغط للاختيار"
      onToggle={onToggle}
      testId="service-choice"
    />,
  );
  return { ...result, onToggle, button: screen.getByRole('button', { name: 'دهانات داخلية' }) };
}

describe('service selection icon boundaries', () => {
  it.each([
    ['paintbrush', 'paintbrush'],
    ['wrench', 'wrench'],
    ['zap', 'zap'],
    ['paint-roller', 'paint-roller'],
    ['  PAINTBRUSH  ', 'paintbrush'],
  ])('renders the named catalogue icon %s as local SVG, never visible text', (icon, svgName) => {
    const { button } = renderChoice(icon);
    const symbol = button.querySelector('svg[width="24"][height="24"]');
    expect(symbol).not.toBeNull();
    expect(symbol).toHaveAttribute('aria-hidden', 'true');
    expect(symbol).toHaveClass(`lucide-${svgName}`);
    expect(button).not.toHaveTextContent(icon.trim());
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveAccessibleName('دهانات داخلية');
  });

  it.each(SERVICE_SPECIALTIES.map(({ icon, slug }) => [slug, icon]))(
    'preserves the approved launch symbol for %s',
    (_slug, icon) => {
      const { button } = renderChoice(icon);
      expect(button).toHaveTextContent(icon);
      expect(button).toHaveAccessibleName('دهانات داخلية');
    },
  );

  it.each([
    undefined,
    '',
    'not-a-real-icon',
    'constructor',
    '__proto__',
    '<svg onload="alert(1)">',
    'paintbrush '.repeat(20),
    '🔧 arbitrary label',
    '🔧🔧',
    '🔧‍🔧‍🔧‍🔧‍🔧‍🔧‍🔧‍🔧‍🔧',
  ])('uses the bounded generic SVG for unsupported catalogue data %s', (icon) => {
    const { button } = renderChoice(icon);
    expect(button.querySelector('svg.lucide-wrench')).not.toBeNull();
    expect(button.textContent).toBe('دهانات داخليةاضغط للاختيار');
  });

  it('keeps selection and the accessible name independent from icon metadata', () => {
    const { button, onToggle, rerender } = renderChoice('paintbrush');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledOnce();
    rerender(
      <ServiceSelectionButton
        label="دهانات داخلية"
        icon="paintbrush"
        selected
        selectedLabel="تم الاختيار"
        unselectedLabel="اضغط للاختيار"
        meta="الأساسية"
        onToggle={onToggle}
        testId="service-choice"
      />,
    );
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAccessibleName('دهانات داخلية');
    expect(button).toHaveAccessibleDescription('الأساسية');
  });
});
