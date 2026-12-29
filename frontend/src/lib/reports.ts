import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';

export type ReportFilter = 'factory' | 'warehouse' | 'dates' | 'search' | 'days';
export interface ReportInfo {
  key: string;
  ar: string;
  en: string;
  noteAr: string;
  noteEn: string;
  filters: ReportFilter[];
}
export interface ReportColumn {
  key: string;
  ar: string;
  en: string;
  type: 'name' | 'code' | 'qty' | 'int' | 'money' | 'date';
  total?: boolean;
}
/** A `name` column is `<key>Ar` / `<key>En`; every other one is its key. Numbers come as text. */
export type ReportRow = Record<string, string | null>;
export interface ReportResult {
  key: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: ReportRow;
  truncated: boolean;
}

export const useReportList = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: ['reports'],
    queryFn: () => api<ReportInfo[]>('/reports'),
    staleTime: Infinity,
  });

export const reportQuery = (params: Record<string, string>) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
  return q.size ? `?${q}` : '';
};

export const useReport = (key: string | undefined, params: Record<string, string>) =>
  useQuery({
    queryKey: ['reports', key, params],
    queryFn: () => api<ReportResult>(`/reports/${key}${reportQuery(params)}`),
    enabled: !!key,
    // Typing in the search keeps the last rows on screen, but another report never shows this one's.
    placeholderData: (prev, q) => (q?.queryKey[1] === key ? keepPreviousData(prev) : undefined),
  });
