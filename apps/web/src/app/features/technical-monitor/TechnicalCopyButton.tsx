import { useState } from 'react';
import { Copy } from 'lucide-react';

interface TechnicalCopyButtonProps {
  value: string;
  label: string;
  copiedLabel: string;
  manualLabel: string;
}

export function TechnicalCopyButton({
  value,
  label,
  copiedLabel,
  manualLabel,
}: TechnicalCopyButtonProps) {
  const [result, setResult] = useState<'copied' | 'manual' | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult('copied');
    } catch {
      setResult('manual');
    }
  }

  return (
    <>
      <button type="button" className="tm-button" onClick={() => void copy()}>
        <Copy size={16} aria-hidden="true" />
        {label}
      </button>
      {result && (
        <span role="status" className="tm-muted">
          {result === 'copied' ? copiedLabel : manualLabel}
        </span>
      )}
    </>
  );
}
