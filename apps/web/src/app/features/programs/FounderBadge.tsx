import { Award } from 'lucide-react';

export function FounderBadge({ ar }: { ar: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">
      <Award aria-hidden className="shrink-0" size={15} />
      {ar ? 'مهني مؤسس' : 'Founding professional'}
    </span>
  );
}
