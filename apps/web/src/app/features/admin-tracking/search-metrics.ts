import { Eye, MousePointerClick, Percent, Rows3 } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import { useReportText } from './tracking-copy';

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
