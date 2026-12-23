import { buildSets } from './set-builder';

describe('buildSets', () => {
  it('the worked example: 38:6,40:20,42:20,44:6, N=6 -> weights 1,3,3,1, 48 pieces, leftover 0,2,2,0', () => {
    const r = buildSets({ '38': 6, '40': 20, '42': 20, '44': 6 }, 6);
    expect(r.weights).toEqual({ '38': 1, '40': 3, '42': 3, '44': 1 });
    expect(r.setsBuilt).toBe(6);
    expect(r.totalPieces).toBe(48);
    expect(r.leftover).toEqual({ '38': 0, '40': 2, '42': 2, '44': 0 });
  });

  it('a zero-stock size contributes nothing and stays untouched', () => {
    const r = buildSets({ '38': 0, '40': 20, '42': 20, '44': 6 }, 6);
    expect(r.weights['38']).toBe(0);
    expect(r.leftover['38']).toBe(0);
    expect(r.setsBuilt).toBe(6);
    expect(r.leftover).toEqual({ '38': 0, '40': 2, '42': 2, '44': 0 });
  });

  it('every size at zero stock builds nothing', () => {
    const r = buildSets({ '38': 0, '40': 0 }, 6);
    expect(r.setsBuilt).toBe(0);
    expect(r.totalPieces).toBe(0);
    expect(r.leftover).toEqual({ '38': 0, '40': 0 });
  });

  it('reports a sets-built count above the requested target when the stock supports it', () => {
    // weight = floor(stock/N) rounds down, so the true bottleneck (setsBuilt) can exceed N.
    const r = buildSets({ '38': 11, '40': 11 }, 6);
    expect(r.weights).toEqual({ '38': 1, '40': 1 });
    expect(r.setsBuilt).toBe(11);
    expect(r.totalPieces).toBe(22);
    expect(r.leftover).toEqual({ '38': 0, '40': 0 });
  });

  it('clamps a size weight to maxPerSize (default 3) even when stock/target rounds higher', () => {
    const r = buildSets({ '38': 100, '40': 6 }, 6);
    expect(r.weights['38']).toBe(3); // floor(100/6)=16, clamped to 3
    expect(r.weights['40']).toBe(1);
    expect(r.setsBuilt).toBe(6); // bottleneck is size 40: floor(6/1)=6 < floor(100/3)=33
    expect(r.leftover).toEqual({ '38': 100 - 6 * 3, '40': 0 });
  });

  it('honors a custom maxPerSize', () => {
    const r = buildSets({ '38': 100, '40': 6 }, 6, { maxPerSize: 5 });
    expect(r.weights['38']).toBe(5);
    expect(r.weights['40']).toBe(1);
  });

  it('throws for a non-positive target', () => {
    expect(() => buildSets({ '38': 6 }, 0)).toThrow();
    expect(() => buildSets({ '38': 6 }, -1)).toThrow();
  });
});
