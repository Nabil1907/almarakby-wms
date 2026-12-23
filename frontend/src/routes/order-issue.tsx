import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PagePending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { S } from '../i18n';
import { createFinishedIssue, proposeBatch, type ProposeBatchResult } from '../lib/finished';
import { useTree } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { allows, usePermissions } from '../lib/permissions';
import { useOrder } from '../lib/sales';

const m = () => S.fin.m;

export function OrderIssueRoute() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const { data: order, error } = useOrder(id);
  const { data: tree } = useTree('true');
  const [factoryId, setFactoryId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [lineId, setLineId] = useState('');
  const [targetSets, setTargetSets] = useState('1');
  const [proposal, setProposal] = useState<ProposeBatchResult | null>(null);
  const [sizesOverride, setSizesOverride] = useState<Record<string, string>>({});
  const [directSizes, setDirectSizes] = useState<Record<string, string>>({});
  const [proposing, setProposing] = useState(false);
  const [saving, setSaving] = useState(false);

  const { data: perms } = usePermissions();
  // Only the finished-goods stores this user may issue from.
  const factories = (tree?.factories ?? [])
    .map((f) => ({
      ...f,
      warehouses: f.warehouses.filter(
        (w) =>
          w.kind === 'FINISHED' &&
          allows(perms, 'finished.issue', { factoryId: f.id, warehouseId: w.id }),
      ),
    }))
    .filter((f) => f.warehouses.length > 0);
  const warehouses = factories.find((f) => f.id === factoryId)?.warehouses ?? [];
  const openLines = useMemo(
    () =>
      (order?.lines ?? []).filter((l) => {
        const total =
          l.unit === 'SETS'
            ? (l.qtySets ?? 0)
            : Object.values(l.qtyPiecesBySize ?? {}).reduce((s, n) => s + n, 0);
        const issued = l.unit === 'SETS' ? l.setsIssued : l.piecesIssued;
        return total - issued > 0;
      }),
    [order],
  );
  const line = openLines.find((l) => l.id === lineId);

  const propose = async () => {
    if (!warehouseId || !line) return;
    setProposing(true);
    try {
      const result = await proposeBatch({
        warehouseId,
        itemId: line.itemId,
        targetSets: Number(targetSets),
      });
      setProposal(result);
      setSizesOverride(
        Object.fromEntries(
          Object.entries(result.weights).map(([size, w]) => [size, String(w * result.setsBuilt)]),
        ),
      );
    } catch (e) {
      notifyError(e);
    } finally {
      setProposing(false);
    }
  };

  const save = async () => {
    if (!order || !factoryId || !warehouseId || !line) return;
    const sizes: Record<string, number> = {};
    if (line.unit === 'SETS') {
      for (const [size, qty] of Object.entries(sizesOverride))
        if (Number(qty) > 0) sizes[size] = Number(qty);
    } else {
      for (const [size, qty] of Object.entries(directSizes))
        if (Number(qty) > 0) sizes[size] = Number(qty);
    }
    if (Object.keys(sizes).length === 0) return;
    setSaving(true);
    try {
      await createFinishedIssue({
        factoryId,
        warehouseId,
        salesOrderId: order.id,
        lines: [
          {
            salesOrderLineId: line.id,
            itemId: line.itemId,
            sets: line.unit === 'SETS' ? proposal?.setsBuilt : undefined,
            sizes,
          },
        ],
      });
      // Otherwise the order still looks open, and could be issued twice.
      await Promise.all(
        ['orders', 'finished-issues', 'tasks'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      );
      notifyOk(m().newIssue);
      navigate(`/orders`);
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  if (!order)
    return (
      <>
        <PageHeader title={S.fin.pages.orderIssue[0]} subtitle={S.fin.pages.orderIssue[1]} />
        <PagePending error={error} />
      </>
    );

  return (
    <>
      <PageHeader title={S.fin.pages.orderIssue[0]} subtitle={S.fin.pages.orderIssue[1]} />
      <div className="ds-form">
        <InfoRow label={m().customer} value={name(order.customer)} />
        <label className="ds-fsel">
          <span>{m().factory}</span>
          <select
            className="ds-input"
            value={factoryId}
            onChange={(e) => {
              setFactoryId(e.target.value);
              setWarehouseId('');
            }}
          >
            <option value="">—</option>
            {factories.map((f) => (
              <option key={f.id} value={f.id}>
                {name(f)}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{S.ds.cols.warehouse}</span>
          <select
            className="ds-input"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            disabled={!factoryId}
          >
            <option value="">—</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {name(w)}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{S.ds.m.item}</span>
          <select
            className="ds-input"
            value={lineId}
            onChange={(e) => {
              setLineId(e.target.value);
              setProposal(null);
            }}
          >
            <option value="">—</option>
            {openLines.map((l) => (
              <option key={l.id} value={l.id}>
                {itemName(l.item)}
              </option>
            ))}
          </select>
        </label>

        {line && line.unit === 'SETS' && (
          <>
            <label className="ds-fsel">
              <span>{m().targetSets}</span>
              <input
                className="ds-input"
                style={{ width: 100 }}
                value={targetSets}
                onChange={(e) => setTargetSets(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="ds-btn"
              disabled={!warehouseId || proposing}
              onClick={() => void propose()}
            >
              {m().proposeBatch}
            </button>
            {proposal && (
              <div className="ds-tbl short" style={{ marginTop: 10 }}>
                <table>
                  <thead>
                    <tr>
                      <th>{m().size}</th>
                      <th className="num">{S.ds.cols.qty}</th>
                      <th className="num">{m().leftover}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.keys(proposal.stockBySize).map((size) => (
                      <tr key={size}>
                        <td>{size}</td>
                        <td className="num">
                          <input
                            className="ds-input"
                            style={{ width: 80 }}
                            value={sizesOverride[size] ?? ''}
                            onChange={(e) =>
                              setSizesOverride((s) => ({ ...s, [size]: e.target.value }))
                            }
                          />
                        </td>
                        <td className="num">{proposal.leftover[size]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  {m().setsBuilt}: <b>{proposal.setsBuilt}</b>
                </p>
              </div>
            )}
          </>
        )}

        {line && line.unit === 'PIECES' && (
          <div className="ds-tbl short" style={{ marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>{m().size}</th>
                  <th className="num">{m().remaining}</th>
                  <th className="num">{S.ds.cols.qty}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(line.qtyPiecesBySize ?? {}).map(([size, qty]) => (
                  <tr key={size}>
                    <td>{size}</td>
                    <td className="num">{qty}</td>
                    <td className="num">
                      <input
                        className="ds-input"
                        style={{ width: 80 }}
                        value={directSizes[size] ?? ''}
                        onChange={(e) => setDirectSizes((s) => ({ ...s, [size]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {line && (
          <button
            type="button"
            className="ds-btn primary"
            style={{ marginTop: 12 }}
            disabled={saving}
            onClick={() => void save()}
          >
            {S.common.save}
          </button>
        )}
      </div>
    </>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="ds-row">
      <b>{label}:</b> {value}
    </div>
  );
}
