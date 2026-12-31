import type { SYRIAN_GOVERNORATES } from '@homeservicemarketplace/contracts';

const names: Record<(typeof SYRIAN_GOVERNORATES)[number], string> = {
  حلب: 'Aleppo',
  دمشق: 'Damascus',
  'ريف دمشق': 'Rif Dimashq',
  حمص: 'Homs',
  حماة: 'Hama',
  إدلب: 'Idlib',
  اللاذقية: 'Latakia',
  طرطوس: 'Tartus',
  درعا: 'Daraa',
  السويداء: 'As-Suwayda',
  القنيطرة: 'Quneitra',
  'دير الزور': 'Deir ez-Zor',
  الرقة: 'Raqqa',
  الحسكة: 'Al-Hasakah',
};

export function governorateLabel(name: string, ar: boolean) {
  return ar || !Object.prototype.hasOwnProperty.call(names, name)
    ? name
    : names[name as keyof typeof names];
}
