import { useLang } from '../../i18n/LanguageContext';
import { appListings } from './app-destinations';

function AndroidMark() {
  return (
    <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36">
      <g fill="#3ddc84">
        <path d="M1 27a17 17 0 0 1 34 0Z" />
        <path d="m6.5 5.5 4 7m19-7-4 7" stroke="#3ddc84" strokeWidth="2" strokeLinecap="round" />
      </g>
      <g fill="#10243e">
        <circle cx="10.5" cy="20" r="1.6" />
        <circle cx="25.5" cy="20" r="1.6" />
      </g>
    </svg>
  );
}

function AppStoreMark() {
  return (
    <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36">
      <rect x="1" y="1" width="34" height="34" rx="8" fill="#087af5" />
      <path
        d="m20 8-8.5 14M16 8l2 3.3M7 22h12.5M23.7 22H29M20.5 15.5 27 27M9.8 25.2 8.7 27"
        fill="none"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

const platforms = [
  { id: 'android', name: 'Google Play', Mark: AndroidMark },
  { id: 'ios', name: 'App Store', Mark: AppStoreMark },
] as const;

export function StoreBadges() {
  const ar = useLang().lang === 'ar';
  const listings = appListings();
  return (
    <div className="bm-platforms">
      {platforms.map(({ id, name, Mark }) => {
        const url = listings[id];
        const content = (
          <>
            <Mark />
            <span>
              <b lang="en" dir="ltr">
                {name}
              </b>
              <small>
                {url
                  ? ar
                    ? 'تحميل التطبيق'
                    : 'Get the app'
                  : ar
                    ? 'غير متاح حاليًا'
                    : 'Not available yet'}
              </small>
            </span>
          </>
        );
        return url ? (
          <a className="bm-platform" key={id} href={url} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ) : (
          <div className="bm-platform" key={id}>
            {content}
          </div>
        );
      })}
    </div>
  );
}
