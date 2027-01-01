import { Mail, Lock } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import { PasswordVisibilityButton } from './PasswordVisibilityButton';
import { TextField } from '../ds/TextField';

interface EmailLoginFieldsProps {
  accentText: string;
  email: string;
  password: string;
  passwordVisible: boolean;
  onTogglePassword: () => void;
  error?: string;
  onEmailChange: (email: string) => void;
  onPasswordChange: (password: string) => void;
  onEnter: () => void;
  onForgotPassword: () => void;
}

export default function EmailLoginFields({
  accentText,
  email,
  password,
  passwordVisible,
  onTogglePassword,
  error,
  onEmailChange,
  onPasswordChange,
  onEnter,
  onForgotPassword,
}: EmailLoginFieldsProps) {
  const { t } = useLang();
  return (
    <>
      <TextField
        contrast="strong"
        label={t('emailAddress')}
        type="email"
        autoComplete="email"
        value={email}
        onChange={onEmailChange}
        error={error}
        leadingIcon={<Mail size={16} />}
      />

      <TextField
        contrast="strong"
        label={t('password')}
        type={passwordVisible ? 'text' : 'password'}
        autoComplete="current-password"
        onEnter={onEnter}
        value={password}
        onChange={onPasswordChange}
        leadingIcon={<Lock size={16} />}
        trailingIcon={
          <PasswordVisibilityButton visible={passwordVisible} onToggle={onTogglePassword} />
        }
      />

      <div className="flex justify-end -mt-2">
        <button
          onClick={onForgotPassword}
          className={`${accentText} active:underline`}
          style={{ fontSize: '13px', fontWeight: 600 }}
        >
          {t('forgotPassword')}
        </button>
      </div>
    </>
  );
}
