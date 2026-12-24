/** Bid.responseTimeMinutes is the legacy wire name for the provider's estimate.
 * Keep the exact minute count for non-whole hours, including older offers. */
export function formatWorkDuration(minutes: number | null, lang: 'ar' | 'en'): string {
  if (minutes === null || !Number.isSafeInteger(minutes) || minutes < 1) return '';
  const hours = minutes / 60;
  if (lang === 'en') {
    if (!Number.isInteger(hours)) return `${minutes} min`;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  if (!Number.isInteger(hours)) {
    if (minutes === 1) return 'دقيقة';
    if (minutes === 2) return 'دقيقتان';
    return `${minutes} ${minutes % 100 >= 3 && minutes % 100 <= 10 ? 'دقائق' : 'دقيقة'}`;
  }
  if (hours === 1) return 'ساعة';
  if (hours === 2) return 'ساعتان';
  return `${hours} ${hours % 100 >= 3 && hours % 100 <= 10 ? 'ساعات' : 'ساعة'}`;
}
