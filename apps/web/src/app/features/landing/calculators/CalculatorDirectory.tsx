import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Calculator as CalculatorIcon, Search, X } from 'lucide-react';
import { useLang } from '../../../i18n/LanguageContext';
import { ServiceArtwork } from '../../../components/home/ServiceArtwork';
import type { SearchPage } from '../search-identity';
import { calculators } from './catalog';
import { groupNames, type Group } from './model';

function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[أإآ]/gu, 'ا')
    .replace(/ـ|\p{M}/gu, '')
    .replace(/ة/gu, 'ه');
}

export function CalculatorDirectory({ page }: { page: SearchPage }) {
  const ar = useLang().lang === 'ar';
  const i = ar ? 0 : 1;
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<Group | 'all'>('all');
  const words = normalize(query.trim()).split(/\s+/u);
  const filtered = calculators.filter((spec) => {
    if (group !== 'all' && spec.group !== group) return false;
    const keywords = normalize(
      [...spec.title, ...spec.description, ...groupNames[spec.group]].join(' '),
    );
    return words.every((word) => keywords.includes(word));
  });
  const reset = () => {
    setGroup('all');
    setQuery('');
  };
  return (
    <>
      <section className="calc-hero">
        <div>
          <span className="calc-kicker">
            <CalculatorIcon size={18} aria-hidden />
            {ar
              ? calculators.length.toLocaleString('ar-SY') + ' حاسبة مجانية'
              : calculators.length + ' free calculators'}
          </span>
          <h1>{page.heading}</h1>
          <p>{page.description}</p>
          <div className="calc-search">
            <Search size={21} aria-hidden />
            <input
              type="search"
              autoComplete="off"
              aria-label={ar ? 'ابحث عن حاسبة' : 'Search calculators'}
              placeholder={
                ar ? 'جرّب الدهان، المكيّف، الطاقة الشمسية…' : 'Try paint, cooling or solar…'
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label={ar ? 'مسح البحث' : 'Clear search'}
                onClick={() => setQuery('')}
              >
                <X size={20} aria-hidden />
              </button>
            )}
          </div>
        </div>
        <img alt="" src="/bamrak/villa-512.webp" width="512" height="512" fetchPriority="high" />
      </section>
      <div className="calc-filter">
        <div role="group" aria-label={ar ? 'تصفية الحاسبات' : 'Filter calculators'}>
          <button type="button" aria-pressed={group === 'all'} onClick={() => setGroup('all')}>
            {ar ? 'الكل' : 'All'}
          </button>
          {(Object.keys(groupNames) as Group[]).map((id) => (
            <button type="button" key={id} aria-pressed={group === id} onClick={() => setGroup(id)}>
              {groupNames[id][i]}
            </button>
          ))}
        </div>
        <span role="status">
          {ar ? 'عدد النتائج' : 'Results'} · {filtered.length}
        </span>
      </div>
      {filtered.length > 0 ? (
        <ul className="calc-grid">
          {filtered.map((spec) => (
            <li key={spec.slug}>
              <Link
                to={'/tools/' + spec.slug}
                aria-labelledby={'tool-' + spec.slug}
                className="calc-card"
              >
                <div>
                  <ServiceArtwork slug={spec.service} size={60} />
                  <span>{groupNames[spec.group][i]}</span>
                  <ArrowRight className="bm-arrow" size={21} aria-hidden />
                </div>
                <h2 id={'tool-' + spec.slug}>{spec.title[i]}</h2>
                <p>{spec.description[i]}</p>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="calc-empty">
          <p>
            {ar
              ? 'لم نجد حاسبة بهذا الاسم ضمن الخيارات المحددة.'
              : 'No calculators match your filters.'}
          </p>
          <button className="bm-button" onClick={reset}>
            {ar ? 'عرض كل الحاسبات' : 'Show all calculators'}
          </button>
        </div>
      )}
    </>
  );
}
