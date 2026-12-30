import { Link } from 'react-router';
import { useAuth } from '../../../../lib/auth-provider';
import { DeleteAccount } from '../../../components/profile/DeleteAccount';
import { useLang } from '../../../i18n/LanguageContext';
import { deletionCopy, deletionLogin } from '../copy/data-use';
import { legalPath } from '../copy/legal-navigation.copy';

export default function AccountDeletionPage() {
  const { lang, dir } = useLang();
  const { user, isLoading } = useAuth();
  const copy = deletionCopy[lang];
  return (
    <article
      lang={lang}
      dir={dir}
      className="space-y-5 leading-7 text-slate-800 dark:text-slate-100"
    >
      <header className="space-y-2">
        <h1 className="text-2xl font-extrabold">{copy.title}</h1>
        <p>{copy.intro}</p>
      </header>
      {[
        [copy.before, copy.steps],
        [copy.removed, copy.effect],
        [copy.retained, copy.records],
      ].map(([heading, body]) => (
        <section key={heading}>
          <h2 className="mb-1 text-lg font-bold">{heading}</h2>
          <p>{body}</p>
        </section>
      ))}
      {isLoading ? (
        <p role="status">{copy.loading}</p>
      ) : user ? (
        <DeleteAccount reauthenticateAt={deletionLogin} staffNotice={copy.staff} />
      ) : (
        <Link
          to={deletionLogin}
          className="flex min-h-12 items-center justify-center rounded-2xl bg-blue-800 px-4 py-3 text-center font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          {copy.login}
        </Link>
      )}
      <Link
        to={legalPath('privacy')}
        className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline-2"
      >
        {copy.privacy}
      </Link>
    </article>
  );
}
