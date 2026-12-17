import type { AnnualCatalog } from '@homeservicemarketplace/contracts';
import { Link } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';

interface ReceiptAvailabilityProps {
  catalog: AnnualCatalog;
  country: string;
  canMonitor: boolean;
  panel: 'gateway' | 'payments';
  onReview?: () => void;
}

export function ReceiptAvailability({
  catalog,
  country,
  canMonitor,
  panel,
  onReview,
}: ReceiptAvailabilityProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const shamCash = panel === 'payments' || country === 'SY';
  const blocked = shamCash && catalog.manualReviewBlocked;
  const offline = catalog.scannerReady === false;
  if (catalog.paymentMode === 'DISABLED') return null;
  return (
    <>
      {blocked && (
        <p className="ap-notice ap-wait" role="alert">
          <strong>{ar ? 'مراجعة شام كاش متوقفة مؤقتًا' : 'ShamCash review is paused'}</strong>{' '}
          {ar
            ? 'رمز الدفع مخفي عن المهنيين. اطلب من المسؤول التقني التحقق من تحديث قاعدة بيانات الاشتراكات، ثم حدّث الصفحة. لا تطلب تحويلًا جديدًا.'
            : 'Providers cannot see the QR code. Ask your technical administrator to check the subscription database migration, then refresh. Do not request another transfer.'}
        </p>
      )}
      {offline && catalog.manualFallbackAvailable && (
        <div className="ap-notice">
          <div className="ap-row">
            <p role="status">
              <strong>
                {ar ? 'المراجعة اليدوية مفعّلة تلقائيًا' : 'Automatic switch to manual review'}
              </strong>{' '}
              {ar
                ? 'تعذّر الفحص الآلي. يستمر استقبال الإيصالات للوسائل المتاحة. افتح الإيصال وطابق المرجع والمبلغ مع سجل الشركة. يمكن للفريق التقني متابعة العطل في «مراقبة الأخطاء».'
                : 'Scanning is unavailable. Enabled methods still accept receipts. Inspect each image and match its reference and amount to company records. The technical team can investigate in Error monitor.'}
            </p>
            {onReview && (
              <button type="button" className="ap-button" onClick={onReview}>
                {ar ? 'مراجعة طلبات الشراء' : 'Review purchase requests'}
              </button>
            )}
            {canMonitor && (
              <Link className="ap-button" to="/admin/technical-errors">
                {ar ? 'فتح مراقبة الأخطاء' : 'Open error monitor'}
              </Link>
            )}
          </div>
        </div>
      )}
      {offline &&
        !catalog.manualFallbackAvailable &&
        !blocked &&
        (shamCash && catalog.manualReviewEnabled ? (
          <p className="ap-notice" role="status">
            {ar
              ? 'مراجعة شام كاش يدوية. طابق كل تحويل مع كشف حساب الشركة. لا تتوفر مراجعة يدوية لوسائل الدفع الأخرى حاليًا.'
              : 'Manual ShamCash review. Check each payment against the company statement. Other methods currently have no manual fallback.'}
          </p>
        ) : (
          <p className="ap-notice ap-wait" role="alert">
            {ar
              ? 'فحص الإيصالات متوقف والمراجعة اليدوية غير متاحة. اطلب من الفريق التقني التحقّق من إعدادات التخزين وتحديثات قاعدة البيانات. لا تطلب تحويلًا جديدًا.'
              : 'Scanning and manual review are unavailable. Ask the technical team to check storage settings and database migrations. Do not request another transfer.'}
          </p>
        ))}
    </>
  );
}
