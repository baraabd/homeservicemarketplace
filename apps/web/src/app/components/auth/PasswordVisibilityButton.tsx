import { Eye, EyeOff } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';

interface PasswordVisibilityButtonProps {
  visible: boolean;
  onToggle: () => void;
}

export function PasswordVisibilityButton({ visible, onToggle }: PasswordVisibilityButtonProps) {
  const { lang } = useLang();
  const Icon = visible ? EyeOff : Eye;
  return (
    <button
      type="button"
      aria-label={lang === 'ar' ? 'إظهار كلمة المرور' : 'Show password'}
      aria-pressed={visible}
      // Keep the keyboard and selection stable during a tap. Use only the
      // native click to toggle, including for Space/Enter and assistive tech.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
      className="flex h-11 w-11 cursor-pointer touch-manipulation items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
