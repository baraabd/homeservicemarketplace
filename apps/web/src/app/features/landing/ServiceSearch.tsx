import { useRef } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { VoiceSearch } from './VoiceSearch';
import { serviceExample, serviceLabel } from './service-examples';

interface Props {
  ar: boolean;
  query: string;
  disabled: boolean;
  pending: boolean;
  selected?: Service;
  shortcuts: Service[];
  onChange: (value: string) => void;
  onClear: () => void;
  onChoose: (item: Service) => void;
  onSubmit: () => void;
}

export function ServiceSearch({
  ar,
  query,
  disabled,
  pending,
  selected,
  shortcuts,
  onChange,
  onClear,
  onChoose,
  onSubmit,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const text = query.trim();
  const fill = (value: string) => {
    onChange(value.slice(0, 500));
    input.current?.focus({ preventScroll: true });
  };
  return (
    <>
      {selected && (
        <div className="bm-selection">
          <button
            type="button"
            onClick={onClear}
            aria-label={serviceLabel(selected, ar) + (ar ? '، تغيير الخدمة' : ', change service')}
          >
            {serviceLabel(selected, ar)} <X size={15} aria-hidden />
          </button>
          {!text && (
            <button
              className="bm-prompt"
              type="button"
              onClick={() => fill(serviceExample(selected, ar))}
            >
              {serviceExample(selected, ar)}
            </button>
          )}
        </div>
      )}
      <form
        className="bm-search"
        role="search"
        aria-label={ar ? 'البحث عن خدمة' : 'Service search'}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) onSubmit();
        }}
      >
        <Search size={21} aria-hidden />
        <input
          ref={input}
          aria-label={ar ? 'ابحث عن خدمة أو صِف المشكلة' : 'Find a service or describe a problem'}
          value={query}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            selected
              ? ar
                ? 'صِف ما تحتاجه…'
                : 'Describe the job…'
              : ar
                ? 'مثلاً، تسريب تحت المجلى…'
                : 'e.g. A leaking sink…'
          }
          maxLength={500}
          enterKeyHint="search"
        />
        {query && (
          <button
            type="button"
            className="bm-clear"
            aria-label={ar ? 'مسح البحث' : 'Clear search'}
            onClick={() => fill('')}
          >
            <X size={18} aria-hidden />
          </button>
        )}
        {!disabled && query.length < 500 && (
          <VoiceSearch
            key={String(ar)}
            ar={ar}
            onText={(value) => fill([input.current?.value.trim(), value].filter(Boolean).join(' '))}
          />
        )}
        <button type="submit" className="bm-button bm-orange" disabled={disabled}>
          {ar ? 'اطلب خدمة' : 'Get offers'}
          <ArrowRight size={18} className="bm-arrow" aria-hidden />
        </button>
      </form>
      {!selected && (
        <div className="bm-chips" aria-live="polite">
          {text && !shortcuts.length && !pending && (
            <span>{ar ? 'اختر التخصص المناسب أدناه' : 'Choose a specialty below'}</span>
          )}
          {!text && !!shortcuts.length && <span>{ar ? 'اختصارات' : 'Try'}</span>}
          {shortcuts.slice(0, 4).map((item) => (
            <button type="button" key={item.id} disabled={disabled} onClick={() => onChoose(item)}>
              {serviceLabel(item, ar)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
