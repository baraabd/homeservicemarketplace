import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowUpToLine } from 'lucide-react';

const CHUNK = 10;
const ESTIMATED_HEIGHT = 140;

// Keep the native scroll container, variable-height cards and tab order.
// The first and last chunks stay mounted for direct navigation. Offscreen
// chunks reserve their last measured height, not a fixed height per card.
function JobChunk({
  pinned,
  label,
  children,
}: {
  pinned: boolean;
  label: string;
  children: () => ReactNode;
}) {
  const block = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(CHUNK * ESTIMATED_HEIGHT);
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const mounted = pinned || visible || focused;
  useEffect(() => {
    const node = block.current;
    if (pinned || !node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: node.parentElement,
      rootMargin: '620px 0px',
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [pinned]);
  useEffect(() => {
    const node = block.current;
    if (!node || !mounted || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height > 0) setHeight(entry.contentRect.height);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [mounted]);

  return (
    <div
      ref={block}
      className="flow-root"
      onFocus={() => {
        if (mounted) setFocused(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      {mounted ? (
        children()
      ) : (
        <div className="grid place-items-center" style={{ height }}>
          <button
            type="button"
            className="min-h-11 rounded-xl bg-pv-surface px-4 font-bold text-pv-accent"
            onClick={() => setVisible(true)}
          >
            {label}
          </button>
        </div>
      )}
    </div>
  );
}

export function JobListWindow<T extends { id: string }>({
  items,
  ar,
  focusIndex,
  focus,
  children,
}: {
  items: T[];
  ar: boolean;
  focusIndex: number | null;
  focus: (job: T) => void;
  children: (item: T) => ReactNode;
}) {
  if (items.length <= 100) return <>{items.map(children)}</>;

  const button =
    'inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold text-pv-accent hover:bg-pv-surface';
  return (
    <>
      <div className="flex justify-end">
        <button type="button" className={button} onClick={() => focus(items[items.length - 1])}>
          {ar ? 'آخر طلب محمّل' : 'Last loaded request'} <ArrowDownToLine size={16} aria-hidden />
        </button>
      </div>
      {Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) => {
        const offset = index * CHUNK;
        const stop = Math.min(offset + CHUNK, items.length);
        const range = `${offset + 1}–${stop}`;
        return (
          <JobChunk
            key={offset}
            pinned={
              offset === 0 ||
              stop === items.length ||
              (focusIndex !== null && focusIndex >= offset && focusIndex < stop)
            }
            label={ar ? `عرض الطلبات ${range}` : `Show requests ${range}`}
          >
            {() => items.slice(offset, stop).map(children)}
          </JobChunk>
        );
      })}
      <div className="flex justify-end">
        <button type="button" className={button} onClick={() => focus(items[0])}>
          {ar ? 'أول طلب' : 'First request'} <ArrowUpToLine size={16} aria-hidden />
        </button>
      </div>
    </>
  );
}
