import type { SearchConsoleMetrics } from '@homeservicemarketplace/contracts';
import { Eye, MousePointerClick, Percent, Rows3 } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import { useReportText } from './tracking-copy';

export function hasPosition(row: SearchConsoleMetrics) {
  return row.impressions > 0 && row.position >= 1;
}

// A zero position is a missing measurement, never a first-place result.
export function displayMetric(
  row: SearchConsoleMetrics,
  key: keyof SearchConsoleMetrics,
  format: (value: number) => string,
) {
  return key === 'position' && !hasPosition(row) ? '—' : format(row[key]);
}

export function useSearchMetrics() {
  const { t, n } = useReportText();
  const { lang } = useLang();
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 2 });
  return [
    { key: 'clicks', name: t('Clicks', 'النقرات'), icon: MousePointerClick, format: n },
    { key: 'impressions', name: t('Impressions', 'مرات الظهور'), icon: Eye, format: n },
    {
      key: 'ctr',
      name: t('Click-through rate', 'نسبة النقر إلى الظهور'),
      icon: Percent,
      format: percent.format,
    },
    { key: 'position', name: t('Average position', 'متوسط الترتيب'), icon: Rows3, format: n },
  ] as const;
}
