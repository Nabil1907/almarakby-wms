import type { ProductionPart } from '@prisma/client';

/** Pieces of one size that are in a stage, were ruined in it, or left it for the store. */
export interface StageFlow {
  seriesId: string;
  /** The style-colour. */
  itemId: string;
  sizeItemId: string;
  size: string;
  part: ProductionPart;
  stageNo: number;
  here: number;
  wasted: number;
  stored: number;
}

/** Output of one step of one size, over all weeks and machines. */
export interface StepTotal {
  seriesId: string;
  itemId: string;
  sizeItemId: string;
  stepId: string;
  qty: number;
}

/** Rule 11 and 12, for one size of one part at one stage. */
export interface Reach {
  sizeItemId: string;
  size: string;
  /** Pieces that came to the stage and did not go back: the most a step can count. */
  reached: number;
  /** Without the pieces ruined in it: what every step has to do. */
  required: number;
}

/** One entry for each size that has flows, even when nothing reached this stage. */
export function reachOf(flows: StageFlow[], stageNo: number): Reach[] {
  const out = new Map<string, Reach>();
  for (const f of flows) {
    let r = out.get(f.sizeItemId);
    if (!r) {
      r = { sizeItemId: f.sizeItemId, size: f.size, reached: 0, required: 0 };
      out.set(f.sizeItemId, r);
    }
    if (f.stageNo < stageNo) continue;
    r.reached += f.here + f.wasted + f.stored;
    r.required += f.here + f.stored + (f.stageNo === stageNo ? 0 : f.wasted);
  }
  return [...out.values()].sort((a, b) => a.size.localeCompare(b.size, 'en', { numeric: true }));
}

/** "خطوة 8 من 11": the first step, in order, that some size has not finished. */
export interface NextStep {
  no: number;
  of: number;
  nameAr: string;
  nameEn: string;
  /** How many steps are not finished. */
  open: number;
}

/** Rule 17. Null when there are no steps, or all are done. */
export function nextStep(
  steps: { id: string; nameAr: string; nameEn: string }[],
  reach: Reach[],
  totalOf: (stepId: string, sizeItemId: string) => number,
): NextStep | null {
  const open = steps.filter((s) => reach.some((r) => totalOf(s.id, r.sizeItemId) < r.required));
  if (open.length === 0) return null;
  const [{ id, nameAr, nameEn }] = open;
  return {
    no: steps.findIndex((s) => s.id === id) + 1,
    of: steps.length,
    nameAr,
    nameEn,
    open: open.length,
  };
}
