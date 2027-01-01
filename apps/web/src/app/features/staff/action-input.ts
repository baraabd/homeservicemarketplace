import type {
  StaffAction,
  StaffActionInput,
  StaffWorkItem,
} from '@homeservicemarketplace/contracts';
export interface Selection {
  action: StaffAction;
  item?: StaffWorkItem;
}
export function selectedInput(
  { action, item }: Selection,
  form: HTMLFormElement,
): StaffActionInput {
  const fd = new FormData(form);
  const text = (key: string) => String(fd.get(key) ?? '').trim();
  const command: StaffActionInput = {
    action,
    ...(item ? { id: item.id, version: item.version } : {}),
  };
  switch (action) {
    case 'save_draft':
      return {
        ...command,
        id: item?.id ?? text('slug'),
        version: item?.version ?? '0',
        data: {
          title: text('title'),
          summary: text('summary'),
          body: text('body'),
          category: text('category'),
        },
      };
    case 'reply':
      return { ...command, data: { message: text('message') } };
    case 'flag_event':
    case 'close':
    case 'ticket_context':
    case 'request_correction':
    case 'approve':
      return { ...command, data: { reason: text('reason') } };
    case 'create_link':
      return {
        ...command,
        data: {
          name: text('name'),
          source: text('source'),
          medium: text('medium'),
          path: text('path'),
        },
      };
    case 'settle':
      return {
        ...command,
        data: {
          reason: text('reason'),
          amountUsd: Number(text('amountUsd')),
          paidAt: new Date(text('paidAt')).toISOString(),
          transactionRef: text('transactionRef'),
          companyAccountVerified: fd.has('verified'),
        },
      };
    default:
      return { ...command, data: {} };
  }
}
