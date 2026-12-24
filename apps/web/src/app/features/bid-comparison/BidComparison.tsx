import { formatAmount } from '../../../lib/money/format-amount';
import { useLang } from '../../i18n/LanguageContext';
import type { Quote } from './quote';

/** The chart and the table use exactly the same group of comparable offers. */
export function BidComparison({
  group,
  selectedId,
}: {
  group: Quote[];
  selectedId: string | null;
}) {
  const { t, lang } = useLang();
  const ar = lang === 'ar';
  const {
    basis,
    bid: { currency, amountScale },
  } = group[0];
  const amounts = group.map(({ bid }) => bid.amount);
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const avg = Math.round(amounts.reduce((sum, amount) => sum + amount, 0) / group.length);
  const money = (amount: number) => formatAmount(amount, currency, amountScale, lang);
  const position = (amount: number) =>
    max === min ? '50%' : ((amount - min) / (max - min)) * 100 + '%';
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">
          {t('priceComparison')} · {basis}
        </h3>
        <span>
          {ar ? 'المتوسط ' : 'Avg: '}
          <bdi dir="ltr" className="font-semibold">
            {money(avg)}
          </bdi>
        </span>
      </div>
      <div aria-hidden="true" className="relative mx-1 h-1.5 rounded-full bg-slate-200">
        <div
          className="absolute -top-1.5 h-4 w-px bg-amber-500"
          style={{ insetInlineStart: position(avg) }}
        />
        {group.map(({ bid }) => (
          <span
            key={bid.id}
            className={`absolute top-1/2 size-3 -translate-y-1/2 rounded-full border-2 ltr:-translate-x-1/2 rtl:translate-x-1/2 ${selectedId === bid.id ? 'z-10 border-amber-600 bg-amber-400' : 'border-slate-500 bg-white'}`}
            style={{ insetInlineStart: position(bid.amount) }}
          />
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        <span>
          {ar ? 'الأدنى' : 'Low'} <bdi dir="ltr">{money(min)}</bdi>
        </span>
        <span>
          {ar ? 'الأعلى' : 'High'} <bdi dir="ltr">{money(max)}</bdi>
        </span>
      </div>
      <details className="border-t border-slate-200 dark:border-slate-700">
        <summary className="min-h-11 cursor-pointer pt-3 font-semibold">
          {ar ? 'مقارنة العروض' : 'Compare offers'} ({group.length})
        </summary>
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-start text-xs">
            <caption className="sr-only">
              {basis} · {currency}
            </caption>
            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('pro')}
                </th>
                <th scope="col" className="p-2">
                  {ar ? 'التقييم' : 'Rating'}
                </th>
                <th scope="col" className="p-2">
                  {ar ? 'السعر' : 'Price'}
                </th>
                <th scope="col" className="p-2">
                  {ar ? 'مدة التنفيذ المتوقّعة' : 'Estimated duration'}
                </th>
              </tr>
            </thead>
            <tbody>
              {group.map(({ bid, name, value, duration }) => (
                <tr
                  key={bid.id}
                  className="border-t border-slate-100 text-center dark:border-slate-700"
                >
                  <th scope="row" className="p-2 text-start">
                    <bdi>{name}</bdi>
                  </th>
                  <td className="p-2">
                    {bid.provider.reviewCount ? bid.provider.ratingAvg.toFixed(1) : '—'}
                  </td>
                  <td className="p-2">
                    <bdi dir="ltr" className="block font-bold">
                      {value}
                    </bdi>
                    {basis}
                  </td>
                  <td className="p-2">{duration || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
