import { useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import * as authApi from '../../lib/auth-api';
import { resetPasswordErrorMessage } from '../../lib/password-recovery-errors';
import { sanitizeAuthReturnTo } from '../../lib/auth-return-to';
import { useAuthExperience } from '../../lib/use-auth-experience';
import { Button } from '../components/ds/Button';
import { TextField } from '../components/ds/TextField';

// ─────────────────────────────────────────────────────────────────────────────
// RESET PASSWORD PAGE  /reset-password?token=...
// ─────────────────────────────────────────────────────────────────────────────
export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as {
    app?: 'seeker' | 'provider' | 'admin';
    returnTo?: string;
  } | null;
  const token = useMemo(() => params.get('token') ?? '', [params]);
  // Password-reset links arrive cold from email — we lean on the same
  // explicit-state + intent fallback that VerifyEmailPage uses.
  const returnTo = sanitizeAuthReturnTo(state?.returnTo);
  const experience = useAuthExperience({ explicit: state?.app, returnTo });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [isLoading, setIsLoading] = useState(false);
  const [done, setDone] = useState(false);
  // Synchronous in-flight latch. State (`isLoading`) can't guard against two
  // clicks fired in the same tick — both read the same stale render closure.
  // A ref flips synchronously, so the second click is dropped immediately.
  const inFlight = useRef(false);

  const validate = (): string | undefined => {
    if (!token) return 'This reset link is missing a token.';
    if (password.length < 12) return 'Password must be at least 12 characters.';
    if (password !== confirm) return 'Passwords do not match.';
    return undefined;
  };

  const onSubmit = async () => {
    if (inFlight.current) return; // exactly one request per submit
    const err = validate();
    if (err) {
      setError(err);
      return;
    }
    inFlight.current = true;
    setError(undefined);
    setIsLoading(true);
    try {
      await authApi.resetPassword(token, password);
      setDone(true);
    } catch (e: unknown) {
      setError(resetPasswordErrorMessage(e));
    } finally {
      inFlight.current = false;
      setIsLoading(false);
    }
  };

  if (done) {
    return (
      <div
        className="flex flex-col items-center justify-center bg-white px-6 text-center"
        style={{ minHeight: 'var(--app-height, 100svh)' }}
      >
        <div className="w-24 h-24 rounded-full bg-green-100 flex items-center justify-center mb-4">
          <CheckCircle2 size={44} className="text-green-500" />
        </div>
        <h1 className="text-slate-900 mb-2" style={{ fontSize: '22px', fontWeight: 800 }}>
          Password updated
        </h1>
        <p className="text-slate-500 max-w-sm mb-6" style={{ fontSize: '14px' }}>
          You can now sign in with your new password.
        </p>
        <Button
          variant="primary"
          tone={experience.id}
          onClick={() => navigate('/login', { state: { app: experience.id, returnTo } })}
        >
          Go to sign in
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col bg-white" style={{ minHeight: 'var(--app-height, 100svh)' }}>
      <div className="flex-1 px-6 py-10 max-w-md mx-auto w-full">
        <div className="flex justify-center mb-6">
          <div
            data-testid={`auth-page-${experience.id}`}
            className={`w-20 h-20 rounded-2xl ${experience.classes.iconChipBg} flex items-center justify-center`}
          >
            <Lock size={32} className={experience.classes.iconChipText} />
          </div>
        </div>
        <h1
          className="text-slate-900 mb-1 text-center"
          style={{ fontSize: '22px', fontWeight: 800 }}
        >
          Choose a new password
        </h1>
        <p className="text-slate-400 mb-6 text-center" style={{ fontSize: '13px' }}>
          Reset links expire quickly. If this one has expired, request a new one.
        </p>

        <div className="flex flex-col gap-4">
          <TextField
            autoComplete="new-password"
            label="New password"
            type={showPw ? 'text' : 'password'}
            value={password}
            onChange={setPassword}
            leadingIcon={<Lock size={16} />}
            hint="At least 12 characters"
            trailingIcon={
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="flex items-center justify-center w-5 h-5"
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            }
          />
          <TextField
            autoComplete="new-password"
            onEnter={() => {
              void onSubmit();
            }}
            label="Confirm password"
            type={showPw ? 'text' : 'password'}
            value={confirm}
            onChange={setConfirm}
            leadingIcon={<Lock size={16} />}
          />

          {error && (
            <p role="alert" className="text-red-500 text-center" style={{ fontSize: '13px' }}>
              {error}
            </p>
          )}

          <Button
            variant="primary"
            tone={experience.id}
            fullWidth
            state={isLoading ? 'loading' : !token ? 'disabled' : 'default'}
            onClick={onSubmit}
          >
            {isLoading ? 'Updating…' : 'Update password'}
          </Button>
          {(!token || error) && (
            <Button
              variant="text"
              tone={experience.id}
              fullWidth
              onClick={() =>
                navigate('/forgot-password', { state: { app: experience.id, returnTo } })
              }
            >
              Request a new reset link
            </Button>
          )}
          <Button
            variant="text"
            tone={experience.id}
            fullWidth
            onClick={() => navigate('/login', { state: { app: experience.id, returnTo } })}
          >
            Back to sign in
          </Button>
        </div>
      </div>
    </div>
  );
}
