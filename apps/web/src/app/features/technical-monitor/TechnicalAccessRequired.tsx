import { useAuth } from '../../../lib/auth-provider';

/** Loaded only after a technical route has refused the current account. */
export function TechnicalAccessRequired() {
  const { logout } = useAuth();
  return (
    <section className="mx-auto my-16 max-w-lg space-y-4 rounded-2xl border p-8" role="alert">
      <h1 className="text-xl font-bold">غير مصرح لك بالدخول · Access not authorized</h1>
      <p>
        يلزم الدور التقني لعرض الأعطال وتفاصيلها. · A technical role is required to view incidents.
      </p>
      <button
        className="min-h-11 rounded-xl border px-4"
        type="button"
        onClick={() => void logout()}
      >
        Sign out · تسجيل الخروج
      </button>
    </section>
  );
}
