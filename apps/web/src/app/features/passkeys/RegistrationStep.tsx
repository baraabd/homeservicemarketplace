import { useEffect, useRef, useState } from 'react';
import { Fingerprint } from 'lucide-react';

interface StepProps {
  ar: boolean;
  name: string;
  expiresAt: number;
  phase: 'ready' | 'device' | 'saving';
  create: () => void;
  cancel: () => void;
}

function RemainingTime({ ar, expiresAt }: Pick<StepProps, 'ar' | 'expiresAt'>) {
  const remaining = () => Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSeconds(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  return (
    <span role="timer" className="pk-time">
      {ar ? 'الوقت المتبقي' : 'Time left'}{' '}
      <bdi dir="ltr">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </bdi>
    </span>
  );
}

export function RegistrationStep({ ar, name, expiresAt, phase, create, cancel }: StepProps) {
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirm.current?.focus();
  }, []);
  if (phase === 'saving') {
    return (
      <p role="status" className="st-inset">
        {ar
          ? 'اكتمل التأكيد على جهازك. جارٍ التحقق من المفتاح وحفظه…'
          : 'Device confirmed. Verifying and saving your passkey…'}
      </p>
    );
  }
  const waiting = phase === 'device';
  return (
    <div className="st-inset st-stack pk-step">
      <div className="st-line">
        <strong className="pk-key-label">
          <Fingerprint aria-hidden size={19} />
          <bdi>{name}</bdi>
        </strong>
        <RemainingTime ar={ar} expiresAt={expiresAt} />
      </div>
      {waiting ? (
        <div role="status" aria-atomic="true" className="pk-device">
          <strong>{ar ? 'أكّد على جهازك' : 'Confirm on your device'}</strong>
          <p>
            {ar
              ? 'ابحث عن نافذة الأمان في المتصفح أو نظام التشغيل. استخدم بصمتك أو رمز قفل الجهاز أو مفتاح أمان.'
              : 'Look for the security prompt in your browser or operating system. Use biometrics, your screen lock or a security key.'}
          </p>
          <p>
            {ar
              ? 'إذا اخترت هاتفًا، أكمل التأكيد عليه. إذا لم تظهر النافذة، ألغِ الطلب وأعد المحاولة.'
              : 'If you selected a phone, finish there. If no prompt appears, cancel the request and try again.'}
          </p>
        </div>
      ) : (
        <p id="pk-create-help">
          {ar
            ? 'بعد الضغط على «إنشاء مفتاح المرور»، ستؤكّد أنت في نافذة أمان جهازك. لا تحتاج إلى موافقة مسؤول آخر.'
            : 'Select Create passkey, then confirm in the security prompt on your device. No other administrator needs to approve.'}
        </p>
      )}
      <div className="st-line pk-actions">
        <button type="button" className="st-btn" onClick={cancel}>
          {waiting ? (ar ? 'إلغاء الطلب' : 'Cancel request') : ar ? 'إلغاء' : 'Cancel'}
        </button>
        {!waiting && (
          <button
            type="button"
            ref={confirm}
            aria-describedby="pk-create-help"
            className="st-btn st-main"
            onClick={create}
          >
            <Fingerprint size={18} aria-hidden />
            {ar ? 'إنشاء مفتاح المرور' : 'Create passkey'}
          </button>
        )}
      </div>
    </div>
  );
}
