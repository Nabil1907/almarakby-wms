import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Can } from '../components/can';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { ItemCell } from '../components/item-cell';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { formatDateTime, formatQty } from '../lib/format';
import { useOpenDoc } from '../lib/open-doc';
import { useTree } from '../lib/master-data';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName, type Named } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import { fetchBlob, itemKind, openBlob } from '../lib/stock';
import {
  decideTransfer,
  lineOutstanding,
  resolveTransferDiff,
  rollSent,
  sendTransfer,
  useTransfer,
  useTransfers,
  type TransferRow,
} from '../lib/transfers';

const m = () => S.ds.m;

/** A warehouse with its factory: every factory has a fabric store of the same name. */
function Place({ at, of }: { at?: Named | null; of?: Named | null }) {
  const name = useName();
  return (
    <>
      {name(at)}
      {of && (
        <>
          <br />
          <small>{name(of)}</small>
        </>
      )}
    </>
  );
}

export function TransfersRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useOpenDoc();
  const { data, isLoading, error } = useTransfers({
    factoryId: f.get('factoryId'),
    warehouseId: f.get('warehouseId'),
    status: f.get('status'),
  });
  const rows = data ?? [];
  const warehouses = (tree?.factories ?? []).flatMap((x) =>
    x.warehouses.map((w) => ({ value: w.id, label: `${name(x)} · ${name(w)}` })),
  );

  const cols: Col<TransferRow>[] = [
    {
      id: 'no',
      header: S.ds.cols.doc,
      cell: (r) => (
        <b>
          <Ltr>{r.docNo ?? '—'}</Ltr>
        </b>
      ),
    },
    {
      id: 'at',
      header: S.ds.cols.date,
      sortValue: (r) => r.createdAt,
      cell: (r) => formatDateTime(r.createdAt),
    },
    { id: 'from', header: m().from, cell: (r) => <Place at={r.warehouse} of={r.factory} /> },
    {
      id: 'to',
      header: m().to,
      cell: (r) => <Place at={r.toWarehouse} of={r.toWarehouse?.factory} />,
    },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip type="TRANSFER" status={r.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={S.ds.pages.transfers[0]}
        subtitle={S.ds.pages.transfers[1]}
        actions={
          <Can perm="transfers.create">
            <button
              type="button"
              className="ds-btn primary"
              onClick={() => navigate('/transfers/new')}
            >
              {m().newTransfer}
            </button>
          </Can>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'warehouseId',
            label: m().warehouse,
            allLabel: m().allWarehouses,
            options: warehouses,
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => setOpen(r.id)}
      />
      {open && <TransferDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function TransferDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const navigate = useNavigate();
  const { data: doc, error } = useTransfer(id);
  const [rejecting, setRejecting] = useState(false);
  const [resolving, setResolving] = useState<{
    lineId: string;
    decision: 'FOUND_LATER' | 'LOST' | 'SENT_BACK';
  } | null>(null);
  const [reason, setReason] = useState('');

  const canApprove = usePermission(
    'transfers.approve',
    doc ? { factoryId: doc.factoryId } : undefined,
  );
  const canSend = usePermission(
    'transfers.send',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  const canReceive = usePermission(
    'transfers.receive',
    doc
      ? { factoryId: doc.toWarehouse?.factoryId ?? doc.factoryId, warehouseId: doc.toWarehouseId }
      : undefined,
  );
  const canDecideDiff = usePermission(
    'transfers.decide_diff',
    doc ? { factoryId: doc.factoryId } : undefined,
  );

  const printPdf = useMutation({
    mutationFn: async () =>
      openBlob(await fetchBlob(`/transfers/${id}/pdf`), `${doc?.docNo ?? id}.pdf`),
  });

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['transfers'] });
    await qc.invalidateQueries({ queryKey: ['me', 'tasks'] });
  };
  const run = async (fn: () => Promise<unknown>, okMessage: string) => {
    try {
      await fn();
      notifyOk(okMessage);
      await refresh();
    } catch (e) {
      notifyError(e);
    }
  };

  if (!doc) return <DrawerPending onClose={onClose} error={error} />;

  const pendingApproval = doc.approvals[0]?.decision === 'PENDING';

  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={doc.docNo ?? m().newTransfer}
        chip={<StatusChip type="TRANSFER" status={doc.status} />}
        footer={
          <>
            <button
              type="button"
              className="ds-btn"
              disabled={printPdf.isPending}
              onClick={() => printPdf.mutate()}
            >
              {m().printTransfer}
            </button>
            {doc.status === 'PENDING_APPROVAL' && pendingApproval && canApprove && (
              <button
                type="button"
                className="ds-btn ok"
                onClick={() =>
                  run(() => decideTransfer(doc.id, { decision: 'APPROVED' }), S.ds.approve)
                }
              >
                {S.ds.approve}
              </button>
            )}
            {((doc.status === 'PENDING_APPROVAL' && pendingApproval) ||
              doc.status === 'APPROVED') &&
              canApprove && (
                <button type="button" className="ds-btn danger" onClick={() => setRejecting(true)}>
                  {S.ds.reject}
                </button>
              )}
            {(doc.status === 'APPROVED' || (doc.status === 'DRAFT' && canApprove)) && canSend && (
              <button
                type="button"
                className="ds-btn primary"
                onClick={() => run(() => sendTransfer(doc.id), m().sendToTransit)}
              >
                {m().sendToTransit}
              </button>
            )}
            {(doc.status === 'SENT' ||
              (doc.status === 'RECEIVED_WITH_DIFF' &&
                doc.lines.some((l) => lineOutstanding(l) > 0))) &&
              canReceive && (
                <button
                  type="button"
                  className="ds-btn primary"
                  onClick={() => navigate(`/transfers/${doc.id}/receive`)}
                >
                  {m().confirmReceipt2}
                </button>
              )}
          </>
        }
      >
        <InfoGrid
          items={[
            { label: m().from, value: <Place at={doc.warehouse} of={doc.factory} /> },
            { label: m().to, value: <Place at={doc.toWarehouse} of={doc.toWarehouse?.factory} /> },
            { label: S.ds.cols.date, value: formatDateTime(doc.createdAt) },
            { label: m().reason, value: doc.reason },
            { label: m().receivedBy, value: name(doc.createdBy) },
            ...(doc.series
              ? [
                  {
                    label: S.fin.m.series,
                    value: <Ltr>{`${doc.series.factory.seriesPrefix ?? ''}${doc.series.no}`}</Ltr>,
                  },
                ]
              : []),
          ]}
        />
        <div className="ds-tbl short" style={{ marginTop: 6 }}>
          <table>
            <thead>
              <tr>
                <th>{m().item}</th>
                <th className="num">{m().sent}</th>
                <th className="num">{m().itemsReceivedQty}</th>
                <th>{m().decideDiff}</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l) => {
                const sentQty =
                  l.rolls.length > 0
                    ? l.rolls.reduce((s, r) => s + rollSent(r), 0)
                    : Number(l.qtySent ?? 0);
                const receivedQty =
                  l.rolls.length > 0
                    ? l.rolls.reduce((s, r) => s + Number(r.receivedLength ?? 0), 0)
                    : Number(l.qtyReceived ?? 0);
                const outstanding = doc.status === 'RECEIVED_WITH_DIFF' ? lineOutstanding(l) : 0;
                // A roll that arrived short is one piece: its missing metres cannot travel back on their own.
                const shortRoll = l.rolls.some((r) => r.receivedLength != null);
                return (
                  <tr key={l.id}>
                    <td>
                      <ItemCell
                        name={itemName(l.item)}
                        code={l.item.code}
                        owner={ownerLabel(l.item)}
                        hex={l.item.colorHex ?? '#8a93a3'}
                        kind={itemKind(l.item.base.category.code)}
                      />
                    </td>
                    <td className="num">
                      <Ltr>{formatQty(String(sentQty))}</Ltr>
                    </td>
                    <td className="num">
                      {l.qtyReceived != null || l.rolls.some((r) => r.receivedLength != null) ? (
                        <Ltr>{formatQty(String(receivedQty))}</Ltr>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      {outstanding > 0 && (
                        <div className="ds-small">
                          {m().inTransitDiff}: <Ltr>{formatQty(String(outstanding))}</Ltr>
                        </div>
                      )}
                      {l.diffDecision &&
                        (l.diffDecision === 'FOUND_LATER'
                          ? m().foundLater
                          : l.diffDecision === 'LOST'
                            ? m().lost
                            : m().sentBack)}
                      {outstanding > 0 && !l.diffDecision && !canDecideDiff && (
                        <span className="ds-muted ds-small">{m().waitingDecision}</span>
                      )}
                      {outstanding > 0 && canDecideDiff && (
                        <div className="ds-row" style={{ gap: 4 }}>
                          {l.diffDecision !== 'FOUND_LATER' && (
                            <button
                              type="button"
                              className="ds-btn sm"
                              onClick={() =>
                                setResolving({ lineId: l.id, decision: 'FOUND_LATER' })
                              }
                            >
                              {m().foundLater}
                            </button>
                          )}
                          <button
                            type="button"
                            className="ds-btn sm"
                            onClick={() => setResolving({ lineId: l.id, decision: 'LOST' })}
                          >
                            {m().lost}
                          </button>
                          {!shortRoll && (
                            <button
                              type="button"
                              className="ds-btn sm"
                              onClick={() => setResolving({ lineId: l.id, decision: 'SENT_BACK' })}
                            >
                              {m().sentBack}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SideDrawer>
      <ConfirmDialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={S.ds.reject}
        message={
          <>
            {S.ds.rejectReason}
            <textarea
              className="ds-input"
              rows={3}
              value={reason}
              aria-label={S.ds.rejectReason}
              onChange={(e) => setReason(e.target.value)}
            />
          </>
        }
        confirmLabel={S.ds.reject}
        ready={!!reason.trim()}
        onConfirm={() => {
          void run(() => decideTransfer(doc.id, { decision: 'REJECTED', reason }), S.ds.reject);
          setReason('');
        }}
      />
      <ConfirmDialog
        open={!!resolving}
        onClose={() => setResolving(null)}
        title={m().resolveDiff}
        message={
          <textarea
            className="ds-input"
            rows={3}
            placeholder={m().reason}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        }
        confirmLabel={m().resolveDiff}
        danger={false}
        onConfirm={() => {
          const r = resolving!;
          void run(
            () =>
              resolveTransferDiff(doc.id, {
                lineId: r.lineId,
                decision: r.decision,
                reason: reason || undefined,
              }),
            m().resolveDiff,
          );
          setReason('');
        }}
      />
    </>
  );
}
