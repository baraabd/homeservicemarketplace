export function codeOf(item: { publicCode?: string }) {
  return item.publicCode || '—';
}
