import * as Dialog from '@radix-ui/react-dialog';
import { Images, LoaderCircle, Star, X } from 'lucide-react';
import { useBidProvider } from '../../hooks/seeker/useBids';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { RequestMediaGallery } from '../../components/ds/RequestMediaGallery';
import { BidMessageButton, type BidMessageProps } from './BidMessageButton';
import { ProviderOverview } from './ProviderOverview';
import { workDate } from './work-date';

interface Props extends BidMessageProps {
  bidId: string;
  requestId: string;
  opener: HTMLButtonElement;
  messageError?: string;
  onClose: () => void;
}

const tab =
  'min-h-11 whitespace-normal text-center font-semibold text-slate-600 data-[state=active]:text-slate-950 dark:text-slate-200 dark:data-[state=active]:text-white';
const retry =
  'min-h-11 rounded-xl border border-slate-300 px-4 font-semibold focus-visible:outline-2 focus-visible:outline-amber-700';

export function BidProviderDialog({
  requestId,
  bidId,
  opener,
  onClose,
  messageError,
  ...message
}: Props) {
  const { lang, name, onMessage } = message;
  const ar = lang === 'ar';
  const dir = ar ? 'rtl' : 'ltr';
  const query = useBidProvider(requestId, bidId, lang);
  const first = query.data?.pages[0];
  const images = first?.profile.portfolio ?? [];
  const reviews = query.data?.pages.flatMap((page) => page.reviews) ?? [];
  const gallery = ar ? 'معرض الأعمال' : 'Portfolio';
  const feedback = ar ? 'تقييمات العملاء' : 'Customer reviews';
  const retryText = ar ? 'إعادة المحاولة' : 'Try again';
  const unavailable = query.isError && !query.isFetchNextPageError;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1000] bg-slate-950/45 backdrop-blur-xs" />
        <Dialog.Content
          dir={dir}
          className="fixed inset-x-0 bottom-0 z-[1001] mx-auto flex h-[min(95dvh,52rem)] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white text-start text-slate-950 shadow-2xl sm:inset-y-0 sm:my-auto sm:h-[min(90dvh,52rem)] sm:rounded-3xl dark:bg-slate-900 dark:text-slate-50"
          onCloseAutoFocus={(event) => {
            if (opener.isConnected) {
              event.preventDefault();
              opener.focus({ preventScroll: true });
            }
          }}
          onTouchStart={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 py-2 ps-5 pe-3 dark:border-slate-700">
            <Dialog.Title className="font-bold">
              {ar ? 'الملف المهني' : 'Provider profile'}
            </Dialog.Title>
            <Dialog.Description className="sr-only">{name}</Dialog.Description>
            <Dialog.Close
              className="grid size-11 place-items-center rounded-full hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-amber-700 dark:hover:bg-slate-800"
              aria-label={ar ? 'إغلاق' : 'Close'}
            >
              <X size={21} aria-hidden />
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 wrap-anywhere sm:p-6">
            {query.isPending ? (
              <p role="status" className="flex items-center justify-center gap-2 py-12">
                <LoaderCircle aria-hidden size={22} className="motion-safe:animate-spin" />
                {ar ? 'جارٍ تحميل الملف…' : 'Loading profile…'}
              </p>
            ) : unavailable || !first ? (
              <div className="space-y-4 py-8 text-center">
                <p role="alert">
                  {ar ? 'تعذّر عرض الملف المهني لهذا العرض.' : 'This profile could not be loaded.'}
                </p>
                <button className={retry} onClick={() => void query.refetch()} type="button">
                  {retryText}
                </button>
              </div>
            ) : (
              <>
                <ProviderOverview data={first} lang={lang} name={name} />
                <Tabs
                  dir={dir}
                  defaultValue={images.length || !reviews.length ? 'portfolio' : 'reviews'}
                  className="gap-4"
                >
                  <TabsList
                    aria-label={ar ? 'تفاصيل المهني' : 'Provider details'}
                    className="h-auto w-full rounded-2xl bg-slate-100 p-1 dark:bg-slate-800"
                  >
                    <TabsTrigger className={tab} value="portfolio">
                      {gallery}
                    </TabsTrigger>
                    <TabsTrigger className={tab} value="reviews">
                      {feedback}
                    </TabsTrigger>
                  </TabsList>
                  <TabsContent value="portfolio">
                    {images.length ? (
                      <RequestMediaGallery
                        urls={images.map((image) => image.url)}
                        previewLang={lang}
                        previewTitle={gallery}
                        captions={
                          new Map(
                            images.map((image) => [
                              image.url,
                              [image.title, image.description].filter(Boolean).join(' · '),
                            ]),
                          )
                        }
                        className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                        thumbClassName="aspect-[4/3] w-full rounded-xl bg-slate-100 object-cover"
                      />
                    ) : (
                      <p className="grid justify-items-center gap-2 py-6 text-sm text-slate-600 dark:text-slate-300">
                        <Images aria-hidden size={24} />
                        {ar ? 'لم تُنشر صور أعمال بعد.' : 'No portfolio photos published yet.'}
                      </p>
                    )}
                  </TabsContent>
                  <TabsContent value="reviews" className="space-y-3">
                    {!reviews.length && (
                      <p className="py-6 text-center text-sm">
                        {ar ? 'لا توجد تقييمات بعد' : 'No reviews yet'}
                      </p>
                    )}
                    <ul className="divide-y divide-slate-200 dark:divide-slate-700">
                      {reviews.map((review, index) => (
                        <li
                          key={`${review.createdAt}-${index}`}
                          className="space-y-2 py-3 first:pt-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-sm font-bold">
                              <Star
                                className="fill-amber-400 text-amber-600"
                                size={16}
                                aria-hidden
                              />
                              <bdi dir="ltr">{review.rating} / 5</bdi>
                            </span>
                            <time
                              dateTime={review.createdAt}
                              className="text-xs text-slate-600 dark:text-slate-300"
                            >
                              {workDate(review.createdAt, lang)}
                            </time>
                          </div>
                          {review.comment && (
                            <p
                              dir="auto"
                              className="whitespace-pre-wrap text-[15px] leading-relaxed"
                            >
                              {review.comment}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                    {query.isFetchNextPageError && (
                      <p role="alert">
                        {ar ? 'تعذّر تحميل المزيد من التقييمات.' : 'Could not load more reviews.'}
                      </p>
                    )}
                    {query.hasNextPage && (
                      <button
                        type="button"
                        className={`${retry} w-full`}
                        disabled={query.isFetchingNextPage}
                        aria-busy={query.isFetchingNextPage}
                        onClick={() => void query.fetchNextPage()}
                      >
                        {query.isFetchNextPageError ? retryText : ar ? 'عرض المزيد' : 'Show more'}
                      </button>
                    )}
                  </TabsContent>
                </Tabs>
              </>
            )}
          </div>
          {onMessage && first && !unavailable && (
            <footer className="shrink-0 space-y-2 border-t border-slate-200 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] dark:border-slate-700">
              <div className="flex">
                <BidMessageButton {...message} />
              </div>
              {messageError && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                  {messageError}
                </p>
              )}
              <p className="text-center text-xs text-slate-600 dark:text-slate-300">
                {ar
                  ? 'تواصل داخل التطبيق دون قبول العرض.'
                  : 'In-app only. Messaging does not accept the offer.'}
              </p>
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
