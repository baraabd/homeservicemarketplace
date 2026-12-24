import { ServiceArtwork } from '../../../components/home/ServiceArtwork';
import { Check, LockKeyhole, Plus } from 'lucide-react';
import { useId } from 'react';

import { ServiceSelectionIcon } from './ServiceSelectionIcon';

interface ServiceSelectionButtonProps {
  label: string;
  slug?: string;
  icon?: string;
  selected: boolean;
  disabled?: boolean;
  meta?: string;
  selectedLabel: string;
  unselectedLabel: string;
  onToggle: () => void;
  testId: string;
}

/** A native toggle button: Enter, Space and touch all change the same boolean. */
export function ServiceSelectionButton({
  label,
  slug,
  icon,
  selected,
  disabled,
  meta,
  selectedLabel,
  unselectedLabel,
  onToggle,
  testId,
}: ServiceSelectionButtonProps) {
  const descriptionId = useId();
  const ActionIcon = disabled ? LockKeyhole : Plus;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      aria-describedby={meta ? descriptionId : undefined}
      disabled={disabled}
      onClick={onToggle}
      data-testid={testId}
      data-checked={selected}
      className={`group relative flex h-full min-h-36 w-full min-w-0 flex-col items-start gap-3 rounded-2xl border-2 p-3 text-start transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent disabled:cursor-not-allowed motion-reduce:transition-none ${
        selected
          ? 'border-pv-accent bg-pv-accent-subtle'
          : 'border-pv-border-strong bg-pv-surface enabled:hover:border-pv-accent disabled:opacity-60'
      }`}
    >
      <span className="flex w-full items-center justify-between gap-2" aria-hidden="true">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-pv-bg text-2xl text-pv-accent">
          {slug ? <ServiceArtwork slug={slug} size={24} /> : <ServiceSelectionIcon icon={icon} />}
        </span>
        <span
          className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${
            selected ? 'bg-pv-accent text-white' : 'bg-pv-bg text-pv-muted'
          }`}
        >
          {selected ? <Check size={16} strokeWidth={2.5} /> : <ActionIcon size={16} />}
        </span>
      </span>
      <span className="min-w-0 break-words text-pv-body font-bold leading-pv-base text-pv-text">
        {label}
      </span>
      <span className="mt-auto flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-pv-caption text-pv-muted">
        <span aria-hidden="true">{selected ? selectedLabel : unselectedLabel}</span>
        {meta ? (
          <span id={descriptionId} className="break-words font-semibold">
            {meta}
          </span>
        ) : null}
      </span>
    </button>
  );
}
