import { describe, expect, it } from 'vitest';
import { codeIn, scanActions, type Arrival, type ScanAnswer } from './production-scan';
import type { BoardCard } from './production-board';
import { readPicture } from './qr-reader';
import { scanAnswer, scanCard } from './production-scan.fixtures';

const NOW = Date.parse('2026-12-31T12:00:00Z');
const arrival = (minutes: number, over: Partial<Arrival> = {}): Arrival => ({
  id: 'm1',
  kind: 'FORWARD',
  fromStageId: 's1',
  createdBy: { id: 'u9', fullNameAr: 'منى', fullNameEn: 'Mona' },
  supervisor: null,
  createdAt: new Date(NOW - minutes * 60_000).toISOString(),
  canUndo: false,
  ...over,
});
const at = (no: number, over: Partial<BoardCard> = {}) => scanCard(no, over);
const act = (mine: number[], cards: BoardCard[], over: Partial<ScanAnswer> = {}) =>
  scanActions(scanAnswer({ myStageIds: mine.map((n) => `s${n}`), cards, ...over }), NOW).map(
    (p) => [p.stage.no, p.action, !!p.arrived],
  );

describe('what a scan offers', () => {
  it('before the start: only cutting may start it', () => {
    const cards = [at(1, { started: false })];
    expect(act([1], cards)).toEqual([[1, 'start', false]]);
    expect(act([2], cards)).toEqual([[1, 'none', false]]);
    expect(act([], cards)).toEqual([[1, 'start', false]]);
  });

  it('the next stage receives, one’s own stage hands over, and others only see', () => {
    expect(act([3], [at(2)])).toEqual([[2, 'receive', false]]);
    expect(act([2], [at(2)])).toEqual([[2, 'handOver', false]]);
    expect(act([4], [at(2)])).toEqual([[2, 'none', false]]);
    expect(act([1], [at(2)])).toEqual([[2, 'none', false]]);
  });

  it('whoever is linked to no stage, or to all of them, may hand over anywhere', () => {
    expect(act([], [at(5)])).toEqual([[5, 'handOver', false]]);
    expect(act([1, 2, 3, 4, 5, 6, 7], [at(5)])).toEqual([[5, 'handOver', false]]);
  });

  it('linked to two stages in a row, the pieces in the first are handed over, not received', () => {
    expect(act([2, 3], [at(2)])).toEqual([[2, 'handOver', false]]);
    expect(act([2, 3], [at(3)])).toEqual([[3, 'handOver', false]]);
  });

  it('for ten minutes after they arrived, their stage is told so first', () => {
    const came = (minutes: number) => ({ arrivals: { c2: arrival(minutes) } });
    expect(act([2], [at(2)], came(9.9))).toEqual([[2, 'handOver', true]]);
    expect(act([2], [at(2)], came(10))).toEqual([[2, 'handOver', false]]);
    // Not for the next stage, nor for a manager.
    expect(act([3], [at(2)], came(1))).toEqual([[2, 'receive', false]]);
    expect(act([], [at(2)], came(1))).toEqual([[2, 'handOver', false]]);
  });

  it('pieces in two places each have their own action, in the order of the stages', () => {
    expect(act([4], [at(4), at(3)])).toEqual([
      [3, 'receive', false],
      [4, 'handOver', false],
    ]);
  });

  it('dressing hands over full suits only, and says what is missing', () => {
    expect(act([7], [at(7, { qty: 5 })])).toEqual([[7, 'store', false]]);
    const [place] = scanActions(
      scanAnswer({ myStageIds: ['s7'], cards: [at(7, { qty: 0, missing: { TROUSERS: 5 } })] }),
      NOW,
    );
    expect(place).toMatchObject({ action: 'none', missing: { TROUSERS: 5 } });
  });

  it('nothing on a closed series, without the right to move, or when the part is not there', () => {
    expect(act([2], [at(2)], { isClosed: true })).toEqual([[2, 'none', false]]);
    expect(act([2], [at(2)], { mayMove: false })).toEqual([[2, 'none', false]]);
    expect(act([2], [at(2, { sizes: [{ itemId: 'i48', size: '48', TROUSERS: 4 }] })])).toEqual([]);
  });
});

describe('what the camera read', () => {
  it('takes only the code, from any address', () => {
    expect(codeIn('https://wms.example/c/7KQ4M2XD')).toBe('7KQ4M2XD');
    expect(codeIn('https://somewhere-else.example/c/7kq4m2xd/?x=1')).toBe('7KQ4M2XD');
  });
  it.each([
    'hello',
    '7KQ4M2XD',
    'https://wms.example/',
    'https://wms.example/c/7KQ4M2X',
    'https://wms.example/c/7KQ4M2XDD',
    'https://wms.example/c/0KQ4M2XD',
    'https://wms.example/x/c/7KQ4M2XD',
    'javascript:/c/7KQ4M2XD',
  ])('refuses %s', (text) => expect(codeIn(text)).toBeNull());
});

/** The square of https://wms.example/c/7KQ4M2XD as the server prints it, one row of 29 dots a word. */
const ROWS =
  '8tffjz 4jjwox 6gfbz1 6hb9lp 6gz719 4ilt8h 8tz2pr xla8 3acgka 324ad6 27kzqs 54zbqx 3zuksq 5b8l79 2uk2eh 5gn3q5 1qumzu 737a48 6xg5c5 7ooqu6 7c7hfh 10ra6 8tevdg 4iz21n 6h77qo 6ha78i 6gss6v 4j39p9 8tf4z4';

describe('our own reader', () => {
  const picture = (rows: string[]) => {
    const [dot, edge] = [6, 5];
    const side = (29 + edge * 2) * dot;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        const row = rows[Math.floor(y / dot) - edge];
        const dark =
          row && parseInt(row, 36).toString(2).padStart(29, '0')[Math.floor(x / dot) - edge];
        if (dark === '1') data.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
      }
    return { data, width: side, height: side };
  };
  it('reads a printed card, and nothing where there is none', async () => {
    expect(await readPicture(picture(ROWS.split(' ')))).toBe('https://wms.example/c/7KQ4M2XD');
    expect(await readPicture(picture([]))).toBeNull();
  });
});
