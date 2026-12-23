/**
 * Pure "set builder": given current stock per size and a target number of sets, works out how
 * many of each size go into one set (its `weights`), the actual number of complete sets the stock
 * supports (which can exceed `targetSets` when the per-size weights round down), and what's left
 * over per size once that many sets are pulled.
 *
 * Worked example: stock { 38: 6, 40: 20, 42: 20, 44: 6 }, targetSets = 6.
 *   weights = floor(stock / targetSets), clamped to maxPerSize (default 3):
 *     38 -> floor(6/6)=1, 40 -> floor(20/6)=3, 42 -> floor(20/6)=3, 44 -> floor(6/6)=1
 *   setsBuilt = min over sizes with weight > 0 of floor(stock / weight):
 *     38 -> 6/1=6, 40 -> 20/3=6, 42 -> 20/3=6, 44 -> 6/1=6  =>  setsBuilt = 6
 *   totalPieces = setsBuilt * sum(weights) = 6 * 8 = 48
 *   leftover = stock - setsBuilt * weight = { 38: 0, 40: 2, 42: 2, 44: 0 }
 */
export interface SetBuildResult {
  weights: Record<string, number>;
  setsBuilt: number;
  totalPieces: number;
  leftover: Record<string, number>;
}

export interface SetBuildOptions {
  /** Caps how many pieces of a single size go into one set. Default 3. */
  maxPerSize?: number;
}

export function buildSets(
  stockBySize: Record<string, number>,
  targetSets: number,
  opts: SetBuildOptions = {},
): SetBuildResult {
  if (targetSets <= 0) throw new Error('targetSets must be positive');
  const maxPerSize = opts.maxPerSize ?? 3;

  const sizes = Object.keys(stockBySize);
  const weights: Record<string, number> = {};
  for (const size of sizes) {
    const stock = stockBySize[size];
    weights[size] = Math.min(maxPerSize, Math.floor(stock / targetSets));
  }

  const activeSizes = sizes.filter((s) => weights[s] > 0);
  const setsBuilt =
    activeSizes.length === 0
      ? 0
      : Math.min(...activeSizes.map((s) => Math.floor(stockBySize[s] / weights[s])));

  const leftover: Record<string, number> = {};
  let totalPieces = 0;
  for (const size of sizes) {
    const taken = setsBuilt * weights[size];
    totalPieces += taken;
    leftover[size] = stockBySize[size] - taken;
  }

  return { weights, setsBuilt, totalPieces, leftover };
}
