import { useLayoutEffect, useRef } from 'react';

/** Prepending history keeps the visible message in place instead of jumping to the tail. */
export function useChatScroll(newestId: string | undefined, count: number, loadingOlder: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousNewest = useRef<string | undefined>(undefined);
  const anchor = useRef<{ height: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (anchor.current) {
      if (!loadingOlder) {
        element.scrollTop = anchor.current.top + element.scrollHeight - anchor.current.height;
        anchor.current = null;
      }
    } else if (newestId !== previousNewest.current) {
      element.scrollTop = element.scrollHeight;
    }
    previousNewest.current = newestId;
  }, [newestId, count, loadingOlder]);

  const preservePosition = () => {
    const element = scrollRef.current;
    if (element) anchor.current = { height: element.scrollHeight, top: element.scrollTop };
  };
  return { scrollRef, preservePosition };
}
