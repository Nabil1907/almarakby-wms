import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Ltr } from '../components/doc-no';
import { PagePending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { S } from '../i18n';
import { createFinishedIssue, proposeBatch, type ProposeBatchResult } from '../lib/finished';
import { useTree } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { allows, usePermissions } from '../lib/permissions';
import { useOrder, type OrderLineRow } from '../lib/sales';

const m = () => S.fin.m;

const lineTotal = (l: OrderLineRow) =>
  l.unit === 'SETS'
    ? (l.qtySets ?? 0)
    : Object.values(l.qtyPiecesBySize ?? {}).reduce((s, n) => s + n, 0);
const lineLeft = (l: OrderLineRow) =>
  lineTotal(l) - (l.unit === 'SETS' ? l.setsIssued : l.piecesIssued);
const stockTotal = (p?: ProposeBatchResult) =>
  Object.values(p?.stockBySize ?? {}).reduce((s, n) => s + n, 0);

export function OrderIssueRoute() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const { data: order, error } = useOrder(id);
  const { data: tree } = useTree('true');
  const { data: perms } = usePermissions();
  // What the user picked; empty means the page's own choice below.
  const [pickedWarehouse, setPickedWarehouse] = useState('');
  const [pickedLine, setPickedLine] = useState('');
  const [targetSets, setTargetSets] = useState('');
  const [proposal, setProposal] = useState<ProposeBatchResult | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [proposing, setProposing] = useState(false);
  const [saving, setSaving] = useState(false);

  // Only the finished-goods stores this user may issue from.
  const stores = (tree?.factories ?? []).flatMap((f) =>
    f.warehouses
      .filter(
        (w) =>
          w.kind === 'FINISHED' &&
          !w.isDamaged &&
          allows(perms, 'finished.issue', { factoryId: f.id, warehouseId: w.id }),
      )
      .map((w) => ({ id: w.id, factoryId: f.id, label: `${name(f)} · ${name(w)}` })),
  );
  const openLines = useMemo(() => (order?.lines ?? []).filter((l) => lineLeft(l) > 0), [order]);
  const line = openLines.find((l) => l.id === pickedLine) ?? openLines[0];

  const stocks = useQueries({
    queries: stores.map((w) => ({
      queryKey: ['finished-issues', 'stock', w.id, line?.itemId],
      queryFn: () => proposeBatch({ warehouseId: w.id, itemId: line!.itemId, targetSets: 1 }),
      enabled: !!line,
    })),
  });
  // The store that has the most of this style, unless the user picks another.
  const best = stores.reduce(
    (b, _, i) => (stockTotal(stocks[i]?.data) > stockTotal(stocks[b]?.data) ? i : b),
    0,
  );
  const picked = stores.findIndex((w) => w.id === pickedWarehouse);
  const at = picked >= 0 ? picked : best;
  const store = stocks.some((s) => s.isLoading) && picked < 0 ? undefined : stores[at];
  const stock = store && stocks[at]?.data;
  const stockError = stocks[at]?.error;

  const left = line ? lineLeft(line) : 0;
  const isSets = line?.unit === 'SETS';
  const target = targetSets === '' ? left : Number(targetSets);
  const clear = () => {
    setProposal(null);
    setQty({});
  };

  const propose = async () => {
    if (!store || !line) return;
    setProposing(true);
    try {
      const result = await proposeBatch({
        warehouseId: store.id,
        itemId: line.itemId,
        targetSets: target,
      });
      // The stock may make more sets than were asked for.
      const setsBuilt = Math.min(result.setsBuilt, target);
      setProposal({ ...result, setsBuilt });
      setQty(
        Object.fromEntries(
          Object.entries(result.weights)
            .filter(([, w]) => w * setsBuilt > 0)
            .map(([size, w]) => [size, String(w * setsBuilt)]),
        ),
      );
    } catch (e) {
      notifyError(e);
    } finally {
      setProposing(false);
    }
  };

  const entries = Object.entries(qty).filter(([, q]) => q.trim() !== '');
  const pieces = entries.reduce((s, [, q]) => s + Number(q), 0);
  const targetOk = Number.isInteger(target) && target > 0 && target <= left;
  const problem = !stock
    ? null
    : stockTotal(stock) === 0
      ? m().noStock
      : entries.some(([, q]) => !Number.isInteger(Number(q)) || Number(q) < 0)
        ? m().badQty
        : entries.some(([size, q]) => Number(q) > (stock.stockBySize[size] ?? 0))
          ? m().overStock
          : isSets
            ? target > left
              ? m().overOrder
              : proposal && proposal.setsBuilt === 0
                ? m().noSets
                : null
            : pieces > left
              ? m().overOrder
              : null;
  const ready = !!stock && !problem && pieces > 0 && (!isSets || !!proposal?.setsBuilt);

  const save = async () => {
    if (!order || !store || !line || !ready) return;
    setSaving(true);
    try {
      await createFinishedIssue({
        factoryId: store.factoryId,
        warehouseId: store.id,
        salesOrderId: order.id,
        lines: [
          {
            salesOrderLineId: line.id,
            itemId: line.itemId,
            sets: isSets ? proposal?.setsBuilt : undefined,
            sizes: Object.fromEntries(
              entries.filter(([, q]) => Number(q) > 0).map(([size, q]) => [size, Number(q)]),
            ),
          },
        ],
      });
      // Otherwise the order still looks open, and could be issued twice.
      await Promise.all(
        ['orders', 'finished-issues', 'stock', 'me'].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
      notifyOk(m().newIssue);
      navigate(`/orders`);
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <PageHeader title={S.fin.pages.orderIssue[0]} subtitle={S.fin.pages.orderIssue[1]} />
  );
  if (!order)
    return (
      <>
        {header}
        <PagePending error={error} />
      </>
    );

  return (
    <>
      {header}
      <div className="ds-form">
        <InfoRow label={m().orderNo} value={<Ltr>{order.docNo}</Ltr>} />
        <InfoRow label={m().customer} value={name(order.customer)} />
        {!line && <p className="ds-warnline">{m().nothingLeft}</p>}
        {line && tree && perms && stores.length === 0 && (
          <p className="ds-warnline">{m().noStore}</p>
        )}
        {line && stores.length > 0 && (
          <>
            <label className="ds-fsel">
              <span>{S.ds.m.item}</span>
              <select
                className="ds-input"
                value={line.id}
                onChange={(e) => {
                  setPickedLine(e.target.value);
                  setPickedWarehouse('');
                  setTargetSets('');
                  clear();
                }}
              >
                {openLines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {itemName(l.item)}
                  </option>
                ))}
              </select>
            </label>
            <label className="ds-fsel">
              <span>{S.ds.cols.warehouse}</span>
              <select
                className="ds-input"
                value={store?.id ?? ''}
                onChange={(e) => {
                  setPickedWarehouse(e.target.value);
                  clear();
                }}
              >
                {!store && <option value="">—</option>}
                {stores.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            </label>
            <p>{isSets ? m().setsLeft(left) : m().piecesLeft(left)}</p>
            {isSets && (
              <div className="ds-row">
                <label className="ds-fsel">
                  <span>{m().targetSets}</span>
                  <input
                    className="ds-input"
                    style={{ width: 100 }}
                    inputMode="numeric"
                    value={targetSets === '' ? String(left) : targetSets}
                    onChange={(e) => {
                      setTargetSets(e.target.value);
                      clear();
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="ds-btn"
                  disabled={!stock || stockTotal(stock) === 0 || !targetOk || proposing}
                  onClick={() => void propose()}
                >
                  {m().proposeBatch}
                </button>
              </div>
            )}
            {!stock && <PagePending error={stockError} />}
            {stock && (
              <div className="ds-tbl" style={{ marginTop: 10, maxHeight: 'none' }}>
                <table>
                  <thead>
                    <tr>
                      <th>{m().size}</th>
                      {!isSets && <th className="num">{m().ordered}</th>}
                      <th className="num">{m().inStock}</th>
                      <th className="num">{S.ds.cols.qty}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stock.sizes.map((size) => {
                      const has = stock.stockBySize[size] ?? 0;
                      return (
                        <tr key={size}>
                          <td>{size}</td>
                          {!isSets && (
                            <td className="num">{line.qtyPiecesBySize?.[size] ?? '—'}</td>
                          )}
                          <td className="num">{has}</td>
                          <td className="num">
                            <input
                              className="ds-input"
                              style={{ width: 80 }}
                              inputMode="numeric"
                              aria-label={`${S.ds.cols.qty} ${size}`}
                              disabled={has === 0 || (isSets && !proposal)}
                              value={qty[size] ?? ''}
                              onChange={(e) => setQty((s) => ({ ...s, [size]: e.target.value }))}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {isSets && proposal && (
              <p>
                {m().setsBuilt}: <b>{proposal.setsBuilt}</b>
              </p>
            )}
            {problem && (
              <p className="ds-warnline" role="alert">
                {problem}
              </p>
            )}
            <button
              type="button"
              className="ds-btn primary"
              style={{ marginTop: 12 }}
              disabled={!ready || saving}
              onClick={() => void save()}
            >
              {S.common.save}
            </button>
          </>
        )}
      </div>
    </>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="ds-row">
      <b>{label}:</b> {value}
    </div>
  );
}
