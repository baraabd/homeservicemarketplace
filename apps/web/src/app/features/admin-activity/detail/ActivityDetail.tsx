import { Fragment, type ReactNode } from 'react';
import type { ActivityRows, ActivitySummary } from '@homeservicemarketplace/contracts';
import { useAuth } from '@/lib/auth-provider';
import type { ReviewLanguage } from '../../admin-provider-review/copy';
import { requestStatus } from '../../admin-provider-review/api';
import { BackLink } from '../primitives';
import type { ActivityKind } from '../navigation';
import { DetailContext, useRecord } from './detail-data';
import { Failed, Pending } from './DetailPrimitives';
import { BidScreen, RequestScreen } from './RequestScreen';
import { ChatScreen, DraftScreen } from './PrivateScreens';
import { CaseScreen } from './CaseScreen';
import './detail.css';

interface Props {
  kind: ActivityKind;
  id: string;
  lang: ReviewLanguage;
  tab?: string;
  summary: ActivitySummary;
}

function RecordView<K extends Exclude<ActivityKind, 'map'>>({
  kind,
  id,
  children,
}: {
  kind: K;
  id: string;
  children: (row: ActivityRows[K]) => ReactNode;
}) {
  const query = useRecord(kind, id);
  if (query.isError)
    return <Failed forbidden={requestStatus(query.error) === 403} retry={query.refetch} />;
  if (!query.isSuccess || query.isFetching) return <Pending />;
  // The endpoint and render callback share K. TanStack's NoInfer wrapper loses
  // that indexed-access relationship inside this generic component.
  return children(query.data as ActivityRows[K]);
}

export function ActivityDetail({ kind, id, lang, tab, summary }: Props) {
  const { user, isDegraded, logoutState } = useAuth();
  if (!user || isDegraded || logoutState === 'pending') return null;
  return (
    <DetailContext.Provider value={{ lang, summary, viewer: user.id }}>
      <BackLink />
      <Fragment key={user.id + ':' + kind + ':' + id}>
        {kind === 'requests' || kind === 'map' ? (
          <RecordView kind="requests" id={id}>
            {(job) => <RequestScreen job={job} map={kind === 'map'} tab={tab} />}
          </RecordView>
        ) : kind === 'bids' ? (
          <RecordView kind="bids" id={id}>
            {(bid) => <BidScreen bid={bid} />}
          </RecordView>
        ) : kind === 'chats' ? (
          <RecordView kind="chats" id={id}>
            {(chat) => <ChatScreen chat={chat} />}
          </RecordView>
        ) : kind === 'drafts' ? (
          <RecordView kind="drafts" id={id}>
            {(draft) => <DraftScreen draft={draft} />}
          </RecordView>
        ) : summary.canReadCases ? (
          <RecordView kind="cases" id={id}>
            {(item) => <CaseScreen item={item} />}
          </RecordView>
        ) : (
          <Failed forbidden />
        )}
      </Fragment>
    </DetailContext.Provider>
  );
}
