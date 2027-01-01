import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { refreshVerifiedContact } from '../../../lib/auth-contact-api';
import { seekerQueryKeys } from '../../../lib/seeker/query-keys';
import { useLang } from '../../i18n/LanguageContext';
import { AccountContactEnrollment } from '../account/AccountContactEnrollment';

interface EmailChangeProps {
  accountId: string;
  canRequest: boolean;
  hasEmail?: boolean;
}

/** The pending address never becomes part of a general profile PATCH. */
export function EmailChange({ accountId, canRequest, hasEmail = true }: EmailChangeProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mt-2 min-h-11 font-semibold underline"
        disabled={!canRequest && !editing}
        aria-expanded={editing}
        onClick={() => setEditing(!editing)}
      >
        {editing
          ? ar
            ? 'إلغاء التعديل'
            : 'Cancel change'
          : hasEmail
            ? ar
              ? 'تغيير البريد الإلكتروني'
              : 'Change email'
            : ar
              ? 'إضافة بريد إلكتروني'
              : 'Add email'}
      </button>
      {editing && (
        <AccountContactEnrollment
          channel="email"
          lang={lang}
          disabled={false}
          canRequest={canRequest}
          onVerified={async (pending) => {
            await refreshVerifiedContact(client, accountId, 'email', pending);
            await client.invalidateQueries({ queryKey: seekerQueryKeys.profile.root });
            setEditing(false);
          }}
        />
      )}
    </>
  );
}
