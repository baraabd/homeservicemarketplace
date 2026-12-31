import type { ServiceCategorySummary } from '@homeservicemarketplace/contracts';

export function serviceLabel(service: ServiceCategorySummary, ar: boolean) {
  return ar ? service.labelAr || service.labelEn : service.labelEn || service.labelAr;
}

// Explanatory examples are never presented as live leads or sent to the server.
const examples = new Map([
  ['ac-repair', ['المكيّف شغّال بس ما عم يبرّد', 'The AC runs but does not cool']],
  ['plumbing', ['في تسريب مي تحت المجلى', 'Water is leaking under the sink']],
  ['electrical', ['القاطع عم يفصل كل ما شغّل الفرن', 'The breaker trips when I use the oven']],
  ['cleaning', ['بدي تنظيف شقّة بعد الدهان', 'I need a flat cleaned after painting']],
  ['carpentry', ['باب الخزانة ما عم يسكّر', 'My wardrobe door will not close']],
  ['painting', ['بدي دهان غرفتين مع السقف', 'I need two rooms painted, including the ceilings']],
  ['appliance-repair', ['الغسالة ما عم تصرّف المي', 'My washing machine will not drain']],
  ['flooring', ['بدي بدّل بلاط المطبخ', 'I need to replace the kitchen tiles']],
]);

export function serviceExample(item: ServiceCategorySummary, ar: boolean) {
  return (
    examples.get(item.slug)?.[ar ? 0 : 1] ??
    (ar ? 'أحتاج خدمة ' : 'I need help with ') + serviceLabel(item, ar)
  );
}
