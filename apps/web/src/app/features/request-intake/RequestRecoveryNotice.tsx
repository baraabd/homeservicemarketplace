import { Button } from '../../components/ui/button';
import { useLang } from '../../i18n/LanguageContext';

export default function RequestRecoveryNotice({
  onResume,
  onDiscard,
}: {
  onResume: () => void;
  onDiscard: () => void;
}) {
  const { lang } = useLang();
  return (
    <aside className="m-4 space-y-3 rounded-lg border border-border bg-background p-4 text-foreground">
      <p>
        {lang === 'ar'
          ? 'احتفظنا بإجابات طلبك في هذه الصفحة بعد انتهاء الجلسة. استأنفها وتحقق من حفظها قبل المتابعة. ستحتاج إلى اختيار الصور والموقع والموعد مجددًا.'
          : 'Your draft answers are still available in this tab after your session ended. Resume and check their save status before continuing. Choose photos, location and time again.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" onClick={onResume}>
          {lang === 'ar' ? 'استئناف الطلب غير المكتمل' : 'Resume unfinished request'}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" onClick={onDiscard}>
          {lang === 'ar' ? 'تجاهل التعديلات غير المحفوظة' : 'Discard unsaved edits'}
        </Button>
      </div>
    </aside>
  );
}
