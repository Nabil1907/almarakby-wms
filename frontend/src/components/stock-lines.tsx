import { IconX } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { S } from '../i18n';
import { usePickableRolls } from '../lib/fabric';
import { ownerLabel } from '../lib/item-owner';
import type { ItemRow } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { itemKind } from '../lib/stock';
import { ItemCell } from './item-cell';
import { ItemPicker } from './pickers';
import { QtyInput } from './qty-input';
import { RollPicker } from './roll-picker';

export interface PickedRoll {
  id: string;
  code: string;
  remaining: number;
  /** Typed length: less than the whole roll cuts it. */
  length: string;
}
export interface StockLine {
  item: ItemRow;
  rolls: PickedRoll[];
  qty: string;
  reason?: string;
}

const isRoll = (l: StockLine) => l.item.base.category.trackingMode === 'ROLL';
const badLength = (r: PickedRoll) => !(Number(r.length) > 0 && Number(r.length) <= r.remaining);

/** Every line has rolls with a possible length, or a quantity. */
export const linesReady = (lines: StockLine[]) =>
  lines.length > 0 &&
  lines.every((l) => (isRoll(l) ? l.rolls.length > 0 && !l.rolls.some(badLength) : +l.qty > 0));

/** One row per roll, as the fabric endpoints take them. */
export interface LineDto {
  itemId: string;
  rollId?: string;
  length?: string;
  qty?: string;
  reason?: string;
}
export const linesToDto = (lines: StockLine[]) =>
  lines.flatMap((l): LineDto[] => {
    const same = { itemId: l.item.id, ...(l.reason ? { reason: l.reason } : {}) };
    return isRoll(l)
      ? l.rolls.map((r) => ({ ...same, rollId: r.id, length: r.length }))
      : [{ ...same, qty: l.qty }];
  });

/** Items leaving a store: pick an item, then its rolls (whole or cut) or its quantity. */
export function StockLines({
  lines,
  onChange,
  warehouseId,
  warehouseKind,
  owners,
  extra,
}: {
  lines: StockLine[];
  onChange: (lines: StockLine[]) => void;
  warehouseId: string;
  warehouseKind?: string;
  /** Whose rolls may be picked: `none` is the company's own, else a customer id. */
  owners: string[];
  extra?: (line: StockLine, patch: (p: Partial<StockLine>) => void) => ReactNode;
}) {
  const itemName = useItemName();
  const name = useName();
  const patch = (id: string) => (p: Partial<StockLine>) =>
    onChange(lines.map((l) => (l.item.id === id ? { ...l, ...p } : l)));
  if (!warehouseId) return <p className="ds-muted">{S.fab.m.pickWarehouse}</p>;
  return (
    <>
      <ItemPicker
        placeholder={S.md.pickers.searchItem}
        trackingMode={
          ['ACCESSORY', 'FINISHED', 'SHOWROOM'].includes(warehouseKind ?? '') ? 'QUANTITY' : 'ROLL'
        }
        onPick={(item) =>
          !lines.some((l) => l.item.id === item.id) &&
          onChange([...lines, { item, rolls: [], qty: '' }])
        }
      />
      {lines.map((l) => (
        <div className="ds-fline" key={l.item.id} style={{ marginTop: 10 }}>
          <div className="ds-flh">
            <ItemCell
              name={itemName(l.item)}
              code={l.item.code}
              owner={ownerLabel(l.item)}
              hex={l.item.colorHex ?? '#8a93a3'}
              kind={itemKind(l.item.base.category.code)}
            />
            <button
              type="button"
              className="ds-x"
              aria-label={S.common.remove}
              onClick={() => onChange(lines.filter((x) => x !== l))}
            >
              <IconX size={16} />
            </button>
          </div>
          {isRoll(l) ? (
            <LineRolls
              line={l}
              warehouseId={warehouseId}
              owners={owners}
              onChange={(rolls) => patch(l.item.id)({ rolls })}
            />
          ) : (
            <QtyInput
              label={S.fab.m.total}
              unit={name(l.item.base.stockUnit)}
              value={l.qty}
              onChange={(qty) => patch(l.item.id)({ qty })}
            />
          )}
          {extra?.(l, patch(l.item.id))}
        </div>
      ))}
    </>
  );
}

function LineRolls({
  line,
  warehouseId,
  owners,
  onChange,
}: {
  line: StockLine;
  warehouseId: string;
  owners: string[];
  onChange: (rolls: PickedRoll[]) => void;
}) {
  const name = useName();
  const { data } = usePickableRolls(line.item.id, warehouseId, owners);
  const unit = name(line.item.base.stockUnit);
  if (data && data.length === 0) return <p className="ds-muted ds-small">{S.fab.m.noRollsHere}</p>;
  const toggle = (id: string) => {
    if (line.rolls.some((r) => r.id === id)) return onChange(line.rolls.filter((r) => r.id !== id));
    const r = data?.find((x) => x.id === id);
    if (!r) return;
    const remaining = Number(r.remainingLength);
    onChange([...line.rolls, { id, code: r.code, remaining, length: String(remaining) }]);
  };
  return (
    <>
      <RollPicker
        rolls={(data ?? []).map((r) => ({
          id: r.id,
          code: r.code,
          lot: r.lot ?? '',
          remaining: Number(r.remainingLength),
          partial: r.isPartial,
        }))}
        selected={line.rolls.map((r) => r.id)}
        onToggle={toggle}
        unit={unit}
      />
      {line.rolls.length > 0 && (
        <div className="ds-three" style={{ marginTop: 10 }}>
          {line.rolls.map((r) => (
            <div key={r.id}>
              <QtyInput
                label={`${S.fab.m.length} · ${r.code}`}
                unit={unit}
                value={r.length}
                invalid={badLength(r)}
                onChange={(length) =>
                  onChange(line.rolls.map((x) => (x.id === r.id ? { ...x, length } : x)))
                }
              />
              {Number(r.length) > r.remaining && (
                <small className="ds-neg">{S.fab.m.tooLong}</small>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
