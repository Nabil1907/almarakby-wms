import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth-store';
import { pickName } from './name';
import { useLang, type Lang } from './lang';

export type Tone = 'tape' | 'navy' | 'ok' | 'warn' | 'muted';

/** Tone of every document status. The one place that decides a status colour. */
export const STATUS_TONE: Record<string, Tone> = {
  DRAFT: 'muted',
  PENDING_SHORTAGE_DECISION: 'warn',
  PENDING_APPROVAL: 'tape',
  APPROVED: 'navy',
  DELIVERED: 'ok',
  SENT: 'navy',
  RECEIVED: 'ok',
  RECEIVED_WITH_DIFF: 'warn',
  SUBMITTED: 'tape',
  POSTED: 'ok',
  DISPATCHED: 'tape',
  PARTIALLY_RETURNED: 'tape',
  RETURNED: 'ok',
  ISSUED: 'ok',
  VOID: 'muted',
  REJECTED: 'warn',
  CANCELLED: 'muted',
  PENDING_CONFIRM: 'tape',
  SHORTAGE_PENDING: 'warn',
  CLOSED: 'muted',
  REVERSED: 'muted',
};

export const ORDER_TONE: Record<string, Tone> = {
  OPEN: 'navy',
  PARTIAL: 'warn',
  FULFILLED: 'ok',
  CLOSED: 'muted',
  CANCELLED: 'muted',
};

/** A receipt sent back waits for its storekeeper; outside work that came back is finished. */
const TONE_BY_TYPE: Record<string, Tone> = { 'RECEIPT:RETURNED': 'warn' };

/** Used until /meta/enums answers (and on the gallery). Mirrors backend DOCUMENT_STATUS_LABELS. */
export const FALLBACK_LABELS: Record<string, string> = {
  DRAFT: 'مسودة',
  PENDING_SHORTAGE_DECISION: 'عجز، مستني قرار',
  PENDING_APPROVAL: 'مستني الموافقة',
  APPROVED: 'معتمد',
  DELIVERED: 'اتسلّم',
  SENT: 'في الطريق',
  RECEIVED: 'اتستلم',
  RECEIVED_WITH_DIFF: 'اتستلم بفرق',
  SUBMITTED: 'مستني الاعتماد',
  POSTED: 'اتسجل',
  DISPATCHED: 'في الورشة',
  PARTIALLY_RETURNED: 'رجع جزء',
  RETURNED: 'رجع كله',
  ISSUED: 'صادر',
  VOID: 'ملغي',
  REJECTED: 'مرفوض',
  CANCELLED: 'اتلغى',
  PENDING_CONFIRM: 'مستني التأكيد',
  SHORTAGE_PENDING: 'مستني قرار العجز',
  CLOSED: 'مقفول',
  REVERSED: 'معكوس',
};

export const FALLBACK_LABELS_EN: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_SHORTAGE_DECISION: 'Shortage, awaiting decision',
  PENDING_APPROVAL: 'Awaiting approval',
  APPROVED: 'Approved',
  DELIVERED: 'Delivered',
  SENT: 'In transit',
  RECEIVED: 'Received',
  RECEIVED_WITH_DIFF: 'Received with difference',
  SUBMITTED: 'Awaiting sign-off',
  POSTED: 'Posted',
  DISPATCHED: 'At the workshop',
  PARTIALLY_RETURNED: 'Partly returned',
  RETURNED: 'Fully returned',
  ISSUED: 'Issued',
  VOID: 'Void',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  PENDING_CONFIRM: 'Awaiting confirmation',
  SHORTAGE_PENDING: 'Awaiting shortage decision',
  CLOSED: 'Closed',
  REVERSED: 'Reversed',
};

/** Shape of GET /meta/enums as far as the UI reads it. Every label comes in both languages. */
export interface EnumsMeta {
  documentStatuses: Record<string, { value: string; labelAr: string; labelEn?: string | null }[]>;
}

export interface StatusInfo {
  label: string;
  tone: Tone;
}

export type StatusMap = (type: string | undefined, status: string) => StatusInfo;

/** Builds the lookup from /meta/enums (the label of a status per document type). */
export function buildStatusMap(meta?: EnumsMeta, lang: Lang = 'ar'): StatusMap {
  const labels = new Map<string, string>();
  for (const [type, list] of Object.entries(meta?.documentStatuses ?? {})) {
    for (const s of list) labels.set(`${type}:${s.value}`, pickName(s, lang));
  }
  return (type, status) => ({
    label:
      (type && labels.get(`${type}:${status}`)) ||
      (lang === 'en' ? FALLBACK_LABELS_EN : FALLBACK_LABELS)[status] ||
      status,
    tone: TONE_BY_TYPE[`${type}:${status}`] ?? STATUS_TONE[status] ?? 'muted',
  });
}

export function useStatusMap(): StatusMap {
  const { status } = useAuth();
  const { data } = useQuery({
    queryKey: ['meta', 'enums'],
    queryFn: () => api<EnumsMeta>('/meta/enums'),
    enabled: status === 'authenticated',
    staleTime: Infinity,
  });
  const lang = useLang();
  return buildStatusMap(data, lang);
}
