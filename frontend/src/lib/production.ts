import { useQuery } from '@tanstack/react-query';
import { S } from '../i18n';
import { api } from './api';
import { qs } from './master-data';
import type { Named } from './name';
import { allows, usePermissions, useScopes } from './permissions';

export type Part = 'JACKET' | 'TROUSERS';
export type WorkstationKind = 'MACHINE' | 'TABLE' | 'IRON';
export const PARTS: readonly Part[] = ['JACKET', 'TROUSERS'];
export const WORKSTATION_KINDS: readonly WorkstationKind[] = ['MACHINE', 'TABLE', 'IRON'];

export interface Step extends Named {
  id: string;
  stageId: string;
  part: Part;
  sortOrder: number;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}
export interface Stage extends Named {
  id: string;
  no: number;
  code: string;
  nameAr: string;
  nameEn: string;
  lateAfterDays: number;
  steps: Step[];
}
export interface Workstation {
  id: string;
  factoryId: string;
  code: string;
  kind: WorkstationKind;
  stepId: string;
  isActive: boolean;
  step: Omit<Step, 'isActive'>;
  worker: { id: string; name: string } | null;
}
export interface Worker {
  id: string;
  factoryId: string;
  name: string;
  isActive: boolean;
}
export interface Supervisor {
  id: string;
  stageId: string;
  factoryId: string;
  userId: string;
  user: { id: string; fullNameAr: string; fullNameEn: string | null; isActive: boolean };
}

/** Every production write refreshes every production query. */
export const PROD_KEY = ['production'] as const;

type Active = 'true' | 'all';

export const useStages = () =>
  useQuery({
    queryKey: [...PROD_KEY, 'stages'],
    queryFn: () => api<Stage[]>('/production/stages'),
  });
export const useWorkstations = (active: Active = 'true') =>
  useQuery({
    queryKey: [...PROD_KEY, 'workstations', active],
    queryFn: () => api<Workstation[]>(`/production/workstations${qs({ active })}`),
  });
export const useWorkers = (active: Active = 'true') =>
  useQuery({
    queryKey: [...PROD_KEY, 'workers', active],
    queryFn: () => api<Worker[]>(`/production/workers${qs({ active })}`),
  });
export const useSupervisors = () =>
  useQuery({
    queryKey: [...PROD_KEY, 'supervisors'],
    queryFn: () => api<Supervisor[]>('/production/supervisors'),
  });

/** The factories where the user holds the key, for pickers and for hiding a column of one value. */
export function useFactoriesFor(key: string) {
  const { data: mine } = usePermissions();
  const { data: scopes } = useScopes();
  return (scopes?.factories ?? []).filter((f) => allows(mine, key, { factoryId: f.id }));
}

/** "مكنة 1", "ترابيزة T2": the machine's kind and its number. */
export const workstationName = (w: { kind: WorkstationKind; code: string }) =>
  `${S.prod.kind[w.kind]} ${w.code}`;

/** The stages whose work is recorded step by step. */
const STEP_STAGES: readonly number[] = [4, 5, 6];
export const stageHasSteps = (s: { no: number }) => STEP_STAGES.includes(s.no);

/** One tab of the machines and output screens: a stage and a part that has steps. */
export interface StepGroup {
  key: string;
  stage: Stage;
  part: Part;
  label: string;
  steps: Step[];
}

/** صنايعية الجاكت، البنات: جاكت … A group appears by itself once its part has an active step. */
export function stepGroups(stages: Stage[] | undefined): StepGroup[] {
  return (stages ?? [])
    .filter((s) => stageHasSteps(s))
    .flatMap((stage) =>
      PARTS.map((part) => ({
        key: `${stage.no}-${part}`,
        stage,
        part,
        label: (S.prod.groups as Record<string, string>)[`${stage.no}-${part}`],
        steps: stage.steps.filter((s) => s.part === part && s.isActive),
      })),
    )
    .filter((g) => g.steps.length > 0);
}
