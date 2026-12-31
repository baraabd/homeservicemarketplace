import { useAuth } from '../../../../lib/auth-provider';
import { isTechnicalOnlySession } from '../../../../lib/technical-access';
import { useServiceCategories } from '../../../../lib/use-service-categories';
import { useLang } from '../../../i18n/LanguageContext';
import { useStartRequest } from '../request-entry';
import { serviceLabel } from '../service-examples';

/** Pass only editable notes through the existing one-use, in-memory channel.
 * The wizard owns draft conflicts, category selection, review and submission. */
export function useCalculatorRequest(serviceSlug: string) {
  const { user, isLoading } = useAuth();
  const { lang } = useLang();
  const catalog = useServiceCategories();
  const begin = useStartRequest(Boolean(user));
  const blocked = Boolean(user?.customerRoleRevoked || isTechnicalOnlySession(user?.roles));
  const disabled = isLoading || blocked || catalog.isLoading;
  const service = catalog.isSuccess
    ? catalog.data.find((item) => item.isLeaf && item.slug === serviceSlug)
    : undefined;
  const label = service ? serviceLabel(service, lang === 'ar') : null;

  function start(summary: string) {
    const notes = summary.trim();
    if (disabled || !notes) return;
    // A missing, non-leaf or unavailable specialty requires an explicit selection.
    begin(label || (lang === 'ar' ? 'طلب خدمة' : 'Service request'), service?.id ?? null, notes);
  }

  return { start, disabled, blocked, serviceLabel: label };
}
