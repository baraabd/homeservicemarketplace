import { motion, useReducedMotion } from 'motion/react';
import { ChevronUp } from 'lucide-react';

export function PullUpControl({
  label,
  count,
  hasMore,
  onOpen,
}: {
  label: string;
  count: number;
  hasMore: boolean;
  onOpen: () => void;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <button
      type="button"
      data-testid="pull-up-control"
      className="pointer-events-auto flex min-h-11 max-w-full flex-col items-center justify-center gap-1"
      onClick={onOpen}
    >
      <div className="bg-white/90 backdrop-blur-md rounded-full px-4 py-2 shadow-lg border border-white/20 flex items-center gap-2">
        {/* Only the decorative cue moves; the pointer and keyboard target stays fixed. */}
        <motion.span
          aria-hidden="true"
          data-testid="pull-up-cue"
          className="pointer-events-none inline-flex"
          animate={reduceMotion ? { y: 0 } : { y: [0, -6, 0] }}
          transition={reduceMotion ? { duration: 0 } : { repeat: Infinity, duration: 1.8 }}
        >
          <ChevronUp size={14} className="text-slate-500" />
        </motion.span>
        <span className="text-slate-700" style={{ fontSize: '12px', fontWeight: 600 }}>
          {label}
        </span>
        <span
          dir="ltr"
          className="min-w-6 h-6 px-1.5 rounded-full bg-blue-700 text-white flex items-center justify-center tabular-nums"
          style={{ fontSize: '12px', fontWeight: 800 }}
          data-testid="job-count-badge"
        >
          {count}
          {hasMore ? '+' : ''}
        </span>
      </div>
    </button>
  );
}
