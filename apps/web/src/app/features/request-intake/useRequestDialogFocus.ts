import { useEffect, useLayoutEffect, useRef } from 'react';

/** Preserve keyboard focus while the existing bottom sheet acts as a dialog. */
export function useRequestDialogFocus(
  open: boolean,
  close: () => void | Promise<void>,
  step: string,
) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  const stepRef = useRef(step);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);
  useEffect(() => {
    if (!open || !ref.current) return;
    const dialog = ref.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',
        ),
      ).filter((item) => item.tabIndex >= 0 && item.getClientRects().length > 0);
    (focusable()[0] ?? dialog).focus();
    const keydown = (event: KeyboardEvent) => {
      // A lazy step can remove its focused button before the next control
      // mounts. In that interval keyboard events target the document body.
      if (
        event.defaultPrevented ||
        (event.target !== document.body && !dialog.contains(event.target as Node))
      )
        return;
      if (event.key === 'Escape') {
        event.preventDefault();
        void closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      if (event.target === document.body) dialog.focus();
      const elements = focusable();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog)
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || document.activeElement === dialog)
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);
  // Announce the new position before a child effect can focus a safety or
  // recovery message. Steps without a progress header still focus the dialog.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (open && dialog && stepRef.current !== step) {
      const current = dialog.querySelector<HTMLElement>('[aria-current="step"]');
      (current ?? dialog).focus({ preventScroll: true });
    }
    stepRef.current = step;
  }, [open, step]);
  return ref;
}
