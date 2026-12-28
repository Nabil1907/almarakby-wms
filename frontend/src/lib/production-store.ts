import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { api } from './api';
import type { Named } from './name';
import { newId } from './new-id';
import { PROD_KEY, type Part } from './production';
import type { ModelName, Person } from './production-board';

/** Suits that a supervisor handed to the store. */
export interface Handover {
  id: string;
  seriesId: string;
  itemId: string;
  seriesNo: string;
  factoryId: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  warehouse: Named & { id: string };
  model: ModelName;
  parts: Part[];
  colorHex: string | null;
  note: string | null;
  createdAt: string;
  createdBy: Person;
  closedAt: string | null;
  closedBy: Person | null;
  receipt: { id: string; docNo: string | null } | null;
  lines: { itemId: string; size: string; sent: number; received: number | null }[];
}

const KEY = [...PROD_KEY, 'handovers'] as const;

/** What waits for a count in the stores the user receives for. */
export const useWaitingHandovers = (enabled: boolean) =>
  useQuery({
    queryKey: KEY,
    queryFn: () => api<Handover[]>('/production/handovers'),
    enabled,
    refetchOnWindowFocus: 'always',
  });
export const useHandover = (id: string) =>
  useQuery({
    queryKey: [...KEY, id],
    queryFn: () => api<Handover>(`/production/handovers/${id}`),
    staleTime: 0,
  });

/** The count makes the receipt. Pressing twice, or again after a lost answer, is the same count. */
export function useCountHandover(id: string, onDone: (h: Handover) => void) {
  const qc = useQueryClient();
  const last = useRef({ body: '', id: '' });
  return useMutation({
    mutationFn: (body: object) => {
      const text = JSON.stringify(body);
      if (last.current.body !== text) last.current = { body: text, id: newId() };
      return api<Handover>(`/production/handovers/${id}/receive`, {
        method: 'POST',
        json: { ...body, clientRequestId: last.current.id },
      });
    },
    onSuccess: (h) => {
      for (const key of [['finished-receipts'], ['series'], ['stk'], ['me']])
        void qc.invalidateQueries({ queryKey: key });
      onDone(h);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: PROD_KEY }),
  });
}
