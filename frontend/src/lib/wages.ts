import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { api } from './api';
import { formatNumber, latin } from './format';
import { getLang } from './lang';
import { qs } from './master-data';
import type { Part } from './production';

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
  pay: string | null;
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
