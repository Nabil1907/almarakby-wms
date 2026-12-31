import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { S } from '../i18n';
import { api } from './api';
import { formatNumber, latin } from './format';
import { getLang } from './lang';
import { qs } from './master-data';
import { workstationName, type Part, type WorkstationKind } from './production';
import { normalizeSearch } from './search';

/** Every write in the module refreshes all of it: a price changes the accounts, a payment the pocket money. */
const WAGES = ['wages'] as const;

export interface WageSetup {
  /** The Saturday pay starts from; null until the owner picks one. */
  startWeek: string | null;
  /** Until the first payment. */
  canChange: boolean;
  /** Cairo. */
  today: string;
  weeks: { paying: string; running: string };
}
export interface StepPrice {
  id: string;
  stageNo: number;
  part: Part;
  nameAr: string;
  nameEn: string;
  price: string | null;
  made: number;
  /** Craftsmen with a price of their own on it, and their part of the work and the pay. */
  own: { people: number; made: number; pay: string };
  later: { fromWeek: string; price: string } | null;
}
export interface PriceList {
  fromWeek: string;
  weeks: string[];
  steps: StepPrice[];
}
export interface SavePrices {
  fromWeek: string;
  prices: { stepId: string; price: string }[];
}

/** One craftsman on a step; `price` is null while they are paid the step's price. */
export interface WorkerPrice {
  id: string;
  name: string;
  isActive: boolean;
  factory: Name;
  stations: Station[];
  isOnStep: boolean;
  made: number;
  price: string | null;
  later: { fromWeek: string; price: string | null } | null;
}
export interface StepWorkers {
  fromWeek: string;
  price: string | null;
  workers: WorkerPrice[];
}
export interface SaveWorkerPrices {
  stepId: string;
  fromWeek: string;
  prices: { workerId: string; price: string | null }[];
}

export const useWageSetup = () =>
  useQuery({ queryKey: [...WAGES, 'setup'], queryFn: () => api<WageSetup>('/wages/setup') });

export const useWagePrices = (fromWeek: string) =>
  useQuery({
    queryKey: [...WAGES, 'prices', fromWeek],
    queryFn: () => api<PriceList>(`/wages/prices${qs({ fromWeek })}`),
    placeholderData: (before) => before,
  });

/** A write of this module; whatever the pages show is asked for again, also after a refusal. */
export function useWageWrite<Body, Answer = unknown>(write: (body: Body) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSettled: () => qc.invalidateQueries({ queryKey: WAGES }),
  });
}

export const setStartWeek = (startWeek: string) =>
  api('/wages/setup/start-week', { method: 'PUT', json: { startWeek } });
/** How many were already paid for the work these prices touch. */
export const checkPrices = (json: SavePrices) =>
  api<{ alreadyPaid: number }>('/wages/prices/check', { method: 'POST', json });
export const savePrices = (json: SavePrices) => api('/wages/prices', { method: 'PUT', json });

export const useStepWorkers = (stepId: string, fromWeek: string) =>
  useQuery({
    queryKey: [...WAGES, 'prices', 'workers', stepId, fromWeek],
    queryFn: () => api<StepWorkers>(`/wages/prices/${stepId}/workers${qs({ fromWeek })}`),
    staleTime: 0,
  });
export const checkWorkerPrices = ({ stepId, ...json }: SaveWorkerPrices) =>
  api<{ alreadyPaid: number }>(`/wages/prices/${stepId}/workers/check`, { method: 'POST', json });
export const saveWorkerPrices = ({ stepId, ...json }: SaveWorkerPrices) =>
  api(`/wages/prices/${stepId}/workers`, { method: 'PUT', json });

/** What is typed in a money box: up to a piastre, empty for nothing, null when it is not an amount. */
export function moneyTyped(text: string): Decimal | null {
  const t = latin(text)
    .replace(/[,٬\s]/g, '')
    .replace('٫', '.');
  if (t === '') return new Decimal(0);
  return /^\d{1,9}(\.\d{1,2})?$/.test(t) ? new Decimal(t) : null;
}

/** A saved amount as a box shows it: "14", "7.25", and nothing for nothing. */
export const inBox = (amount: Decimal.Value | null) => {
  const d = new Decimal(amount ?? 0);
  return d.isZero() ? '' : d.isInteger() ? d.toFixed(0) : d.toFixed(2);
};

/** Pay: "1,460 ج", with the piastres only where there are some, and the minus before the number in both languages. */
export function formatPay(value: Decimal.Value): string {
  const d = new Decimal(value);
  const digits = d.isInteger() ? 0 : 2;
  const n = formatNumber(d.abs().toFixed(2), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const signed = d.isNegative() && !d.isZero() ? `\u2066-${n}\u2069` : n;
  return getLang() === 'en' ? `EGP ${signed}` : `${signed} ج`;
}

export interface Station {
  kind: WorkstationKind;
  code: string;
}
/** "مكنة 3 و8", "ترابيزة T1": the places of a craftsman, each kind once. */
export function stationsName(stations: Station[]): string {
  const kinds = [...new Set(stations.map((s) => s.kind))];
  return kinds
    .map((kind) => {
      const codes = stations.filter((s) => s.kind === kind).map((s) => s.code);
      return `${S.prod.kind[kind]} ${codes.join(S.prod.and)}`;
    })
    .join(S.prod.comma);
}

/** Whether a craftsman is found by these words: the name or a machine, however the letters and digits are typed. */
export function isFound(who: { name: string; stations: Station[] }, search: string): boolean {
  const text = normalizeSearch([who.name, ...who.stations.map(workstationName)].join(' '));
  return normalizeSearch(search)
    .split(' ')
    .every((word) => text.includes(word));
}

export interface DayEntry {
  amount: string;
  /** The payday that took it off. */
  settledOn: string | null;
}
export interface DayRow {
  id: string;
  name: string;
  isActive: boolean;
  stations: Station[];
  pocket: DayEntry | null;
  advance: DayEntry | null;
  usual: string | null;
  weekTaken: string;
  /** The payday of this week, when it was already paid. */
  paidOn: string | null;
  /** Only for someone who may see pay. */
  pay?: { piecePay: string | null; before: string | null; left: string | null };
}
export interface WageDay {
  day: string;
  today: string;
  week: { from: string; to: string };
  days: { date: string; isOff: boolean; canOpen: boolean }[];
  rows: DayRow[];
}
export interface AdvanceChange {
  id: string;
  workerId: string;
  kind: 'POCKET' | 'ADVANCE';
  amount: string;
  /** What the box had when it was typed in. */
  loaded: string;
}

export const wageDayKey = (factoryId: string, day: string) => [...WAGES, 'day', factoryId, day];
export const useWageDay = (factoryId: string | undefined, day: string) =>
  useQuery({
    queryKey: wageDayKey(factoryId ?? '', day),
    queryFn: () => api<WageDay>(`/wages/advances${qs({ factoryId, day })}`),
    enabled: !!factoryId,
    staleTime: 0,
  });
export const saveAdvances = (json: { factoryId: string; day: string; changes: AdvanceChange[] }) =>
  api<{ saved: number }>('/wages/advances', { method: 'PUT', json });

export type WageState = 'DUE' | 'PAID' | 'PAID_LATER' | 'CARRIED' | 'MISSING_PRICE' | 'ZERO';
interface Name {
  nameAr: string;
  nameEn: string | null;
}
export interface PaydayRow {
  id: string;
  name: string;
  isActive: boolean;
  stations: Station[];
  pieces: number;
  piecePay: string | null;
  pocketMoney: string;
  advances: string;
  /** Below zero when the craftsman owes it. */
  before: string | null;
  net: string | null;
  state: WageState;
  settlement: {
    id: string;
    payday: string;
    paidAt: string;
    paidBy: Name;
    isLatest: boolean;
  } | null;
}
export interface PayWeek {
  week: { from: string; to: string };
  payday: string;
  /** Only the last week that ended. */
  isPayable: boolean;
  isRunning: boolean;
  today: string;
}
export interface Payday extends PayWeek {
  totals: {
    pieces: number;
    piecePay: string;
    pocketMoney: string;
    advances: string;
    toPay: string;
    toPayPeople: number;
    paid: string;
  };
  missing: { step: Name & { id: string; group: string }; workers: string[] }[];
  rows: PaydayRow[];
}
export interface WorkLine {
  day: string;
  step: Name;
  seriesNo: string;
  qty: number;
  price: string | null;
  amount: string | null;
}
export interface MoneyLine {
  day: string;
  kind: AdvanceChange['kind'];
  amount: string;
}
/** The Saturday of the week a row corrects, when that week had been paid already. */
interface Correction {
  correctsWeek: string | null;
}
export interface WageStatement extends PayWeek {
  worker: { id: string; name: string; isActive: boolean; factory: Name & { id: string } };
  account: PaydayRow;
  work: WorkLine[];
  money: MoneyLine[];
  before: { work: (WorkLine & Correction)[]; money: (MoneyLine & Correction)[] };
  cancelled: {
    id: string;
    net: string;
    paidAt: string;
    cancelledAt: string;
    reason: string;
    by: Name;
  }[];
}

export const usePayday = (factoryId: string | undefined, week: string) =>
  useQuery({
    queryKey: [...WAGES, 'payday', factoryId, week],
    queryFn: () => api<Payday>(`/wages/payday${qs({ factoryId, week })}`),
    enabled: !!factoryId,
    staleTime: 0,
  });
export const useWageStatement = (workerId: string, week: string) =>
  useQuery({
    queryKey: [...WAGES, 'statement', workerId, week],
    queryFn: () => api<WageStatement>(`/wages/workers/${workerId}/statement${qs({ week })}`),
    staleTime: 0,
  });
export const payWages = (json: {
  factoryId: string;
  week: string;
  people: { id: string; workerId: string; net: string }[];
}) => api<{ people: number; net: string }>('/wages/settlements', { method: 'POST', json });
export const cancelWages = ({ id, reason }: { id: string; reason: string }) =>
  api(`/wages/settlements/${id}/cancel`, { method: 'POST', json: { reason } });
