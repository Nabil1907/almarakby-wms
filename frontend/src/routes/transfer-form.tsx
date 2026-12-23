import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Field, FormPage } from '../components/form-page';
import { IconX } from '@tabler/icons-react';
import { Ltr } from '../components/doc-no';
import { ItemCell } from '../components/item-cell';
import { PagePending } from '../components/load-error';
import { DestinationPicker, ItemPicker, WarehousePicker } from '../components/pickers';
import { PageHeader } from '../components/page-header';
import { QtyInput } from '../components/qty-input';
import { RollPicker } from '../components/roll-picker';
import { S } from '../i18n';
import { formatNumber, formatQty } from '../lib/format';
import { useTree, type ItemRow } from '../lib/master-data';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { itemKind, useRolls } from '../lib/stock';
import {
  createTransfer,
  lineOutstanding,
  receiveTransfer,
  rollSent,
  useTransfer,
  type CreateTransferLineInput,
  type TransferLineRoll,
} from '../lib/transfers';

const m = () => S.ds.m;

interface AddedLine {
  item: ItemRow;
  selectedRollIds: string[];
  qty: string;
}

function RollLinePicker({
  itemId,
  warehouseId,
  selected,
  onToggle,
}: {
  itemId: string;
  warehouseId: string;
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const { data } = useRolls({ itemId, warehouseId, status: 'AVAILABLE', pageSize: 100 });
  const cards = (data?.items ?? []).map((r) => ({
    id: r.id,
    code: r.code,
    lot: r.lot ?? '',
    remaining: Number(r.remainingLength),
    partial: r.isPartial,
  }));
  return <RollPicker rolls={cards} selected={selected} onToggle={onToggle} />;
}

export function TransferNewRoute() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const itemName = useItemName();
  const name = useName();
  const { data: tree } = useTree('true');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [driver, setDriver] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [lines, setLines] = useState<AddedLine[]>([]);
  const [saving, setSaving] = useState(false);

  const warehouse = (tree?.factories ?? []).flatMap((f) => f.warehouses).find((w) => w.id === from);

  const addItem = (item: ItemRow) => {
    if (lines.some((l) => l.item.id === item.id)) return;
    setLines([...lines, { item, selectedRollIds: [], qty: '' }]);
  };
  const removeItem = (itemId: string) => setLines(lines.filter((l) => l.item.id !== itemId));
  const setLine = (itemId: string, patch: Partial<AddedLine>) =>
    setLines(lines.map((l) => (l.item.id === itemId ? { ...l, ...patch } : l)));

  const save = async () => {
    if (!from || !to || !warehouse) return;
    setSaving(true);
    try {
      const dtoLines: CreateTransferLineInput[] = lines.flatMap((l): CreateTransferLineInput[] =>
        l.item.base.category.trackingMode === 'ROLL'
          ? l.selectedRollIds.map((rollId) => ({ itemId: l.item.id, rollId }))
          : l.qty
            ? [{ itemId: l.item.id, qty: l.qty }]
            : [],
      );
      await createTransfer({
        factoryId: warehouse.factoryId,
        warehouseId: from,
        toWarehouseId: to,
        reason: reason || undefined,
        driver: driver || undefined,
        vehicle: vehicle || undefined,
        lines: dtoLines,
      });
      await qc.invalidateQueries({ queryKey: ['transfers'] });
      notifyOk(m().sendTransfer);
      navigate('/transfers');
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title={S.ds.pages.transferNew[0]} subtitle={S.ds.pages.transferNew[1]} />
      <FormPage
        header={
          <div className="ds-three">
            <WarehousePicker label={m().from} value={from} onChange={setFrom} />
            <DestinationPicker label={m().to} value={to} onChange={setTo} except={from} />
            <Field label={m().reason}>
              <input
                className="ds-input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </div>
        }
        lines={
          <>
            <div className="ds-two" style={{ marginBottom: 12 }}>
              <Field label={`${m().driver} (${m().optional})`}>
                <input
                  className="ds-input"
                  value={driver}
                  onChange={(e) => setDriver(e.target.value)}
                />
              </Field>
              <Field label={`${m().vehicle} (${m().optional})`}>
                <input
                  className="ds-input"
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value)}
                />
              </Field>
            </div>
            <ItemPicker onPick={addItem} placeholder={S.md.pickers.searchItem} />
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
                    onClick={() => removeItem(l.item.id)}
                  >
                    <IconX size={16} />
                  </button>
                </div>
                {l.item.base.category.trackingMode === 'ROLL' ? (
                  from ? (
                    <RollLinePicker
                      itemId={l.item.id}
                      warehouseId={from}
                      selected={l.selectedRollIds}
                      onToggle={(id) =>
                        setLine(l.item.id, {
                          selectedRollIds: l.selectedRollIds.includes(id)
                            ? l.selectedRollIds.filter((x) => x !== id)
                            : [...l.selectedRollIds, id],
                        })
                      }
                    />
                  ) : (
                    <p className="ds-muted ds-small">{m().from}</p>
                  )
                ) : (
                  <QtyInput
                    label={m().sent}
                    unit={name(l.item.base.stockUnit)}
                    value={l.qty}
                    onChange={(v) => setLine(l.item.id, { qty: v })}
                  />
                )}
              </div>
            ))}
          </>
        }
        summary={<span>{formatNumber(lines.length)}</span>}
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={saving || !from || !to || lines.length === 0}
              onClick={() => void save()}
            >
              {m().sendTransfer}
            </button>
            <button type="button" className="ds-btn" onClick={() => navigate('/transfers')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}

export function TransferReceiveRoute() {
  const navigate = useNavigate();
  const { id } = useParams();
  const name = useName();
  const itemName = useItemName();
  const qc = useQueryClient();
  const { data: doc, error } = useTransfer(id);
  const [rollVals, setRollVals] = useState<Record<string, string>>({});
  const [qtyVals, setQtyVals] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  if (!doc)
    return (
      <>
        <PageHeader title={S.ds.pages.transferRecv[0]} subtitle={S.ds.pages.transferRecv[1]} />
        <PagePending error={error} />
      </>
    );

  // Only what is still on the road; typing 0 means it has not arrived.
  const open = doc.lines.filter((l) => lineOutstanding(l) > 0);
  const rollLeft = (r: TransferLineRoll) =>
    String(Math.round((rollSent(r) - Number(r.receivedLength ?? 0)) * 1000) / 1000);

  const save = async () => {
    setSaving(true);
    try {
      const rolls = open
        .flatMap((l) => l.rolls)
        .filter((r) => r.rollId)
        .map((r) => ({ rollId: r.rollId!, receivedLength: rollVals[r.rollId!] || rollLeft(r) }))
        .filter((r) => Number(r.receivedLength) !== 0);
      const items = open
        .filter((l) => l.rolls.length === 0)
        .map((l) => ({ itemId: l.itemId, qty: qtyVals[l.itemId] || String(lineOutstanding(l)) }))
        .filter((i) => Number(i.qty) !== 0);
      await receiveTransfer(doc.id, { rolls, items });
      notifyOk(S.ds.m.confirmReceipt2);
      await qc.invalidateQueries({ queryKey: ['transfers'] });
      await qc.invalidateQueries({ queryKey: ['me', 'tasks'] });
      navigate('/transfers');
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title={S.ds.pages.transferRecv[0]} subtitle={S.ds.pages.transferRecv[1]} />
      <FormPage
        lines={
          <div className="ds-tbl inputs">
            <table>
              <thead>
                <tr>
                  <th>{S.ds.m.item}</th>
                  <th className="num">{S.ds.m.sent}</th>
                  <th>{S.ds.m.itemsReceivedQty}</th>
                </tr>
              </thead>
              <tbody>
                {doc.lines.flatMap((l) => {
                  if (l.rolls.length > 0) {
                    return l.rolls
                      .filter((r) => r.rollId)
                      .map((r) => (
                        <tr key={r.id}>
                          <td>
                            <ItemCell
                              name={itemName(l.item)}
                              code={r.roll?.code ?? ''}
                              hex={l.item.colorHex ?? '#8a93a3'}
                              kind={itemKind(l.item.base.category.code)}
                            />
                          </td>
                          <td className="num">
                            <Ltr>{formatQty(String(rollSent(r)))}</Ltr>
                          </td>
                          <td>
                            {!open.includes(l) ? (
                              <Ltr>{formatQty(r.receivedLength ?? '0')}</Ltr>
                            ) : (
                              <QtyInput
                                unit={name(l.item.base.stockUnit)}
                                value={rollVals[r.rollId!] ?? rollLeft(r)}
                                onChange={(v) => setRollVals({ ...rollVals, [r.rollId!]: v })}
                              />
                            )}
                          </td>
                        </tr>
                      ));
                  }
                  return [
                    <tr key={l.id}>
                      <td>
                        <ItemCell
                          name={itemName(l.item)}
                          hex={l.item.colorHex ?? '#8a93a3'}
                          kind={itemKind(l.item.base.category.code)}
                        />
                      </td>
                      <td className="num">
                        <Ltr>{formatQty(l.qtySent ?? '0')}</Ltr>
                      </td>
                      <td>
                        {!open.includes(l) ? (
                          <Ltr>{formatQty(l.qtyReceived ?? '0')}</Ltr>
                        ) : (
                          <QtyInput
                            unit={name(l.item.base.stockUnit)}
                            value={qtyVals[l.itemId] ?? String(lineOutstanding(l))}
                            onChange={(v) => setQtyVals({ ...qtyVals, [l.itemId]: v })}
                          />
                        )}
                      </td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
        }
        summary={<span>{name(doc.toWarehouse)}</span>}
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={saving}
              onClick={() => void save()}
            >
              {S.ds.m.confirmReceipt2}
            </button>
            <button type="button" className="ds-btn" onClick={() => navigate('/transfers')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
