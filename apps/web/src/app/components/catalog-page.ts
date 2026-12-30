const size = 10;
export function catalogPage<T>(items: T[], requested: number) {
  const pages = Math.ceil(items.length / size);
  const page = Math.max(1, Math.min(pages, Number.isSafeInteger(requested) ? requested : 1));
  return { page, pages, items: items.slice((page - 1) * size, page * size) };
}
