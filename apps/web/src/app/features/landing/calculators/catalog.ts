import type { SearchPage } from '../search-identity';
import { finishes } from './finishes';
import type { Calculator } from './model';
import { utilities } from './utilities';

export const calculators = [...finishes, ...utilities];
const path = (spec: Calculator) => '/tools/' + spec.slug;
const heading = (spec: Calculator, ar: boolean) =>
  ar ? 'حاسبة ' + spec.title[0] : spec.title[1] + ' calculator';
const link = (spec: Calculator, ar: boolean) => ({ href: path(spec), label: heading(spec, ar) });

export function forService(slug: string, ar: boolean) {
  return calculators.filter((spec) => spec.service === slug).map((spec) => link(spec, ar));
}

export function toolsGuide(ar: boolean): SearchPage {
  return {
    path: '/tools',
    heading: ar ? 'حاسبات المنزل' : 'Home calculators',
    title: ar ? 'حاسبات منزلية مجانية في سوريا | بأمرك' : 'Free home calculators in Syria | BAmrak',
    description: ar
      ? 'احسب كميات المواد وتكاليف الإكساء واستهلاك الطاقة والمياه، ثم أرفق تقديرك بطلب خدمة وقارن عروض المهنيين في سوريا.'
      : 'Plan materials, renovation costs, energy and water use. Add your estimate to a request and compare quotes from professionals in Syria.',
    sections: [],
    links: calculators.map((spec) => link(spec, ar)),
  };
}

export function calculatorGuide(spec: Calculator, ar: boolean): SearchPage {
  const name = heading(spec, ar);
  const i = ar ? 0 : 1;
  const related = calculators.filter((tool) => tool !== spec && tool.group === spec.group);
  return {
    path: path(spec),
    title: name + (ar ? ' في سوريا | بأمرك' : ' in Syria | BAmrak'),
    heading: name,
    description: spec.description[i],
    sections: [
      { heading: ar ? 'كيف نحسب النتيجة؟' : 'How it works', text: spec.method[i] },
      { heading: ar ? 'قبل طلب الخدمة' : 'Before you request a quote', text: spec.tip[i] },
    ],
    links: [
      { href: '/services/' + spec.service, label: ar ? 'دليل الخدمة' : 'Service guide' },
      ...related.slice(0, 3).map((item) => link(item, ar)),
      { href: '/tools', label: ar ? 'كل الحاسبات' : 'All calculators' },
    ],
  };
}
