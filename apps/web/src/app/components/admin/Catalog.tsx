import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminCategoryTreeResponse,
  AdminCategoryNode as Node,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import { ServiceArtwork } from '../home/ServiceArtwork';
import { CatalogPages } from '../CatalogPages';
import { catalogPage } from '../catalog-page';

const path = '/v1/admin/catalog/categories';
const queryKey = ['admin', 'catalog', 'categories'];
function flatten(nodes: Node[]): Node[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}
const action =
  'min-h-11 rounded-xl bg-slate-100 px-4 font-bold text-slate-900 hover:bg-slate-200 disabled:opacity-50';
const field = 'block w-full rounded-xl border border-slate-300 bg-white p-3 text-slate-950';

export default function Catalog() {
  const ar = useLang().lang === 'ar';
  const client = useQueryClient();
  const [editing, edit] = useState<Node | 'new' | null>(null);
  const [search, filter] = useState('');
  const [page, go] = useState(1);
  const tree = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      (await api.get<AdminCategoryTreeResponse>(path, { signal })).data,
  });
  const change = useMutation({
    mutationFn: (save: () => Promise<unknown>) => save(),
    onSuccess: async () => {
      edit(null);
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: ['services', 'categories'] }),
      ]);
    },
  });
  const rows = flatten(tree.data?.roots ?? []);
  const groups = rows.filter((row) => !row.isLeaf && row.isActive);
  const services = rows.filter(
    (row) =>
      row.isLeaf &&
      [row.labelAr, row.labelEn, row.slug].some((value) =>
        value.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );
  const view = catalogPage(services, page);
  const current = editing === 'new' ? null : editing;
  const name = (row: Node) => (ar ? row.labelAr : row.labelEn);
  const busy = change.isPending;
  return (
    <section className="space-y-4 rounded-3xl bg-white p-4 text-slate-950 md:p-6">
      <h1 className="text-xl font-extrabold">
        {ar ? 'خدمات العميل وصفحة الهبوط' : 'Customer and marketplace services'}
      </h1>
      {tree.isError && (
        <button className={action} onClick={() => void tree.refetch()}>
          {ar ? 'تعذّر التحميل، أعد المحاولة' : 'Unable to load. Retry'}
        </button>
      )}
      {tree.isPending && <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>}
      {tree.data && (
        <>
          <div className="flex flex-wrap gap-3">
            <input
              className={field + ' min-w-0 flex-1'}
              type="search"
              aria-label={ar ? 'بحث' : 'Search'}
              placeholder={ar ? 'ابحث عن خدمة' : 'Search services'}
              value={search}
              onChange={(e) => {
                filter(e.target.value);
                go(1);
              }}
            />
            <button
              className={action}
              disabled={busy}
              onClick={() => {
                change.reset();
                edit('new');
              }}
            >
              {ar ? '+ إضافة خدمة' : '+ Add service'}
            </button>
          </div>
          {editing && (
            <form
              key={current?.id ?? 'new'}
              className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (busy) return;
                const data = new FormData(e.currentTarget);
                const text = (key: string) => String(data.get(key) ?? '').trim();
                const labels = { labelAr: text('labelAr'), labelEn: text('labelEn') };
                change.mutate(() =>
                  current
                    ? api.patch(path + '/' + current.id, labels)
                    : api.post(path, {
                        ...labels,
                        slug: text('slug'),
                        isLeaf: true,
                        ...(text('parentId') ? { parentId: text('parentId') } : {}),
                      }),
                );
              }}
            >
              <label>
                العربية
                <input
                  className={field}
                  name="labelAr"
                  autoFocus
                  defaultValue={current?.labelAr}
                  required
                  minLength={2}
                  maxLength={80}
                  dir="rtl"
                />
              </label>
              <label>
                English
                <input
                  className={field}
                  name="labelEn"
                  defaultValue={current?.labelEn}
                  required
                  minLength={2}
                  maxLength={80}
                  dir="ltr"
                />
              </label>
              {!current && (
                <>
                  <label>
                    {ar ? 'معرّف الرابط الدائم' : 'Permanent URL slug'}
                    <input
                      className={field}
                      name="slug"
                      required
                      dir="ltr"
                      minLength={2}
                      maxLength={60}
                      pattern="[a-z0-9]+(-[a-z0-9]+)*"
                      placeholder="deep-cleaning"
                    />
                  </label>
                  <label>
                    {ar ? 'المجموعة' : 'Group'}
                    <select className={field} name="parentId">
                      <option value="">{ar ? 'بدون مجموعة' : 'No group'}</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {name(g)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <button disabled={busy} className="rounded-xl bg-blue-700 p-3 text-white">
                {ar ? 'حفظ' : 'Save'}
              </button>
              <button type="button" disabled={busy} className={action} onClick={() => edit(null)}>
                {ar ? 'إلغاء' : 'Cancel'}
              </button>
            </form>
          )}
          {change.isError && (
            <p role="alert">
              {ar
                ? 'تعذّر الحفظ. تحقق من الأسماء ومعرّف الرابط وحاول مجددًا.'
                : 'Cannot save. Check the names and unique slug and retry.'}
            </p>
          )}
          {change.isSuccess && <p role="status">{ar ? 'حُفظت التغييرات' : 'Changes saved'}</p>}
          {!services.length && <p>{ar ? 'لا توجد خدمات' : 'No services'}</p>}
          {view.items.map((row) => {
            const url = path + '/' + row.id;
            return (
              <article
                key={row.id}
                className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4"
              >
                <ServiceArtwork slug={row.slug} size={44} />
                <div className="min-w-32 flex-1 break-words">
                  <h2 className="font-bold">{name(row)}</h2>
                  <small>
                    {row.slug} ·{' '}
                    {row.isActive ? (ar ? 'نشطة' : 'Active') : ar ? 'معلّقة' : 'Paused'}
                  </small>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={action}
                    disabled={busy}
                    onClick={() => {
                      change.reset();
                      edit(row);
                    }}
                  >
                    {ar ? 'تعديل' : 'Edit'}
                  </button>
                  <button
                    className={action}
                    disabled={busy}
                    onClick={() => change.mutate(() => api.patch(url, { isActive: !row.isActive }))}
                  >
                    {row.isActive ? (ar ? 'تعليق' : 'Pause') : ar ? 'تفعيل' : 'Resume'}
                  </button>
                  <button
                    className="min-h-11 px-3 font-bold text-red-700"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          ar
                            ? 'حذف «' +
                                name(row) +
                                '» من الكتالوج نهائيًا مع الاحتفاظ بالطلبات السابقة؟'
                            : 'Archive ' +
                                name(row) +
                                ' permanently and retain historical requests?',
                        )
                      )
                        change.mutate(() => api.post(url + '/archive'));
                    }}
                  >
                    {ar ? 'حذف' : 'Delete'}
                  </button>
                </div>
              </article>
            );
          })}
          <CatalogPages page={view.page} pages={view.pages} select={go} />
        </>
      )}
    </section>
  );
}
