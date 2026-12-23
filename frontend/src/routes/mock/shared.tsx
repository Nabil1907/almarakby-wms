import { Ltr } from '../../components/doc-no';
import { formatQty } from '../../lib/format';
import { usePermission } from '../../lib/permissions';
import * as M from '../../mock/data';

/** Prices and costs: when the user may not see them the component renders nothing, no column and no dash. */
export const usePrices = () => usePermission('prices.view');

export const docNo = (type: 'R' | 'S' | 'T' | 'C' | 'G' | 'W', f: string, no: number) => `${f}-${type}-26/${no}`;

/** A signed quantity: green plus, red minus, always left-to-right. */
export function Signed({ value, unit }: { value: number; unit?: string }) {
  const text = `${value > 0 ? '+' : ''}${formatQty(value)}`;
  return (
    <>
      {unit && <small>{unit} </small>}
      <b className={value < 0 ? 'ds-neg' : 'ds-pos'}>
        <Ltr>{text}</Ltr>
      </b>
    </>
  );
}

export interface MockMove {
  id: string;
  at: number;
  type: 'receipt' | 'transfer' | 'sale';
  doc: string;
  code: string;
  wh: string;
  qty: number;
  party: string;
}

/** Ledger-like rows derived from the mock documents (the real ledger arrives in Sprint 3). */
export function buildMoves(): MockMove[] {
  const out: MockMove[] = [];
  for (const r of M.receipts) {
    if (r.status === 'confirm') continue;
    r.lines.forEach((l, i) =>
      out.push({
        id: `${r.id}-${i}`,
        at: r.at,
        type: 'receipt',
        doc: docNo('R', r.f, r.no),
        code: l.code,
        wh: r.wh,
        qty: l.kind === 'roll' ? (l.rolls ?? []).reduce((a, x) => a + x.act, 0) : (l.act ?? 0) * (M.baseOf(l.code)?.factor ?? 1),
        party: r.supplier ?? '',
      }),
    );
  }
  for (const s of M.sales.filter((x) => x.status === 'done')) {
    s.lines.forEach((l, i) =>
      out.push({
        id: `${s.id}-${i}`,
        at: s.done?.at ?? s.at,
        type: 'sale',
        doc: docNo('G', s.f, s.gateNo ?? s.no),
        code: l.code,
        wh: s.wh,
        qty: -(s.done?.rolls.reduce((a, x) => a + x.m, 0) ?? l.qty ?? 0),
        party: s.customer,
      }),
    );
  }
  return out.sort((a, b) => b.at - a.at);
}
