import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Attachments } from '../components/attachments';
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
import { useAuth } from '../lib/auth-store';
import { formatDateTime, formatQty } from '../lib/format';
import { useTree } from '../lib/master-data';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import {
  confirmReceipt,
  decideShortage,
  returnReceipt,
  reverseReceipt,
  useReceipt,
  useReceipts,
  type ReceiptRow,
} from '../lib/receipts';
import { fetchBlob, itemKind, openBlob } from '../lib/stock';
import { joinList } from '../lib/lang';
import { useOpenDoc } from '../lib/open-doc';

const m = () => S.ds.m;

export function ReceiptsRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useOpenDoc();
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useReceipts({
    q: f.get('q'),
    warehouseId: f.get('warehouseId'),
    factoryId: f.get('factoryId'),
    status: f.get('status'),
    page,
  });
  const rows = data?.items ?? [];
  const warehouses = (tree?.factories ?? []).flatMap((x) => x.warehouses);

  const cols: Col<ReceiptRow>[] = [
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
    { id: 'party', header: m().supplier, cell: (r) => name(r.supplier ?? r.customer) },
    { id: 'inv', header: m().invoice, cell: (r) => <Ltr>{r.supplierInvoiceNo ?? ''}</Ltr> },
    { id: 'wh', header: m().warehouse, cell: (r) => name(r.warehouse) },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip type="RECEIPT" status={r.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={S.ds.pages.receipts[0]}
        subtitle={S.ds.pages.receipts[1]}
        actions={
          <Can perm="receipts.create">
            <button
              type="button"
              className="ds-btn primary"
              onClick={() => navigate('/receipts/new')}
            >
              {m().newReceipt}
            </button>
          </Can>
        }
      />
      <FilterToolbar
        searchPlaceholder={joinList([m().supplier, m().invoice])}
        filters={[
          {
            key: 'warehouseId',
            label: m().warehouse,
            allLabel: m().allWarehouses,
            options: warehouses.map((w) => ({ value: w.id, label: name(w) })),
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
      {open && <ReceiptDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ReceiptDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const name = useName();
  const itemName = useItemName();
  const { data: doc, error } = useReceipt(id);
  const [returning, setReturning] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [deciding, setDeciding] = useState<'ACCEPT' | 'CLAIM_SUPPLIER' | null>(null);
  const [reason, setReason] = useState('');
  const canConfirm = usePermission(
    'receipts.confirm',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  const canDecide = usePermission(
    'receipts.decide_shortage',
    doc ? { factoryId: doc.factoryId } : undefined,
  );
  const canReverse = usePermission(
    'receipts.reverse',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  const canPrintAsCreator = usePermission(
    'receipts.create',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  const canPrintAsConfirmer = canConfirm;
  const canPrintAsViewer = usePermission(
    'stock.view',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  // Only the person who wrote it can finish a draft, or correct one that was sent back.
  const canEdit =
    canPrintAsCreator &&
    !!doc &&
    ['DRAFT', 'RETURNED'].includes(doc.status) &&
    doc.createdById === user?.id;
  const canPrint = canPrintAsCreator || canPrintAsConfirmer || canPrintAsViewer;
  const canPrintLabels = usePermission(
    'labels.print',
    doc ? { factoryId: doc.factoryId, warehouseId: doc.warehouseId } : undefined,
  );
  const printPdf = useMutation({
    mutationFn: async () =>
      openBlob(await fetchBlob(`/receipts/${id}/pdf`), `${doc?.docNo ?? id}.pdf`),
  });
  const rollIds =
    doc?.lines.flatMap((l) => l.rolls.map((r) => r.rollId).filter((x): x is string => !!x)) ?? [];
  const printLabels = useMutation({
    mutationFn: async () => openBlob(await fetchBlob(`/labels/rolls?ids=${rollIds.join(',')}`)),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['receipts'] });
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

  const reasonBox = (placeholder: string) => (
    <textarea
      className="ds-input"
      rows={3}
      value={reason}
      placeholder={placeholder}
      onChange={(e) => setReason(e.target.value)}
    />
  );

  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={doc.docNo ?? m().newReceipt}
        chip={<StatusChip type="RECEIPT" status={doc.status} />}
        footer={
          <>
            {canEdit && (
              <button
                type="button"
                className="ds-btn primary"
                onClick={() => navigate(`/receipts/${doc.id}/edit`)}
              >
                {S.common.edit}
              </button>
            )}
            {canPrint && (
              <button
                type="button"
                className="ds-btn"
                disabled={printPdf.isPending}
                onClick={() => printPdf.mutate()}
              >
                {m().printReceipt}
              </button>
            )}
            {canPrintLabels && rollIds.length > 0 && (
              <button
                type="button"
                className="ds-btn"
                disabled={printLabels.isPending}
                onClick={() => printLabels.mutate()}
              >
                {m().printRollLabels}
              </button>
            )}
            {doc.status === 'PENDING_CONFIRM' && canConfirm && (
              <>
                <button
                  type="button"
                  className="ds-btn ok"
                  onClick={() => run(() => confirmReceipt(doc.id), m().confirmReceipt)}
                >
                  {m().confirmReceipt}
                </button>
                <button type="button" className="ds-btn ghost" onClick={() => setReturning(true)}>
                  {m().returnToKeeper}
                </button>
              </>
            )}
            {doc.status === 'SHORTAGE_PENDING' && canDecide && (
              <>
                <button type="button" className="ds-btn ok" onClick={() => setDeciding('ACCEPT')}>
                  {m().acceptDiff}
                </button>
                <button
                  type="button"
                  className="ds-btn warn"
                  onClick={() => setDeciding('CLAIM_SUPPLIER')}
                >
                  {m().claimSupplier}
                </button>
              </>
            )}
            {['POSTED', 'SHORTAGE_PENDING', 'CLOSED'].includes(doc.status) && canReverse && (
              <button type="button" className="ds-btn ghost" onClick={() => setReversing(true)}>
                {S.ds.rc.reverse}
              </button>
            )}
          </>
        }
      >
        <InfoGrid
          items={[
            {
              label: doc.customer ? m().customer : m().supplier,
              value: name(doc.supplier ?? doc.customer),
            },
            { label: m().invoice, value: <Ltr>{doc.supplierInvoiceNo ?? ''}</Ltr> },
            { label: m().warehouse, value: name(doc.warehouse) },
            { label: S.ds.cols.date, value: formatDateTime(doc.createdAt) },
            { label: m().receivedBy, value: name(doc.createdBy) },
            ...(doc.confirmedBy
              ? [{ label: m().confirmReceipt2, value: name(doc.confirmedBy) }]
              : []),
            ...(doc.returnedReason ? [{ label: m().reason, value: doc.returnedReason }] : []),
          ]}
        />
        {doc.lines.map((l) => {
          const isRoll = l.rolls.length > 0;
          return (
            <div key={l.id} style={{ marginBottom: 12 }}>
              <ItemCell
                name={itemName(l.item)}
                code={l.item.code}
                owner={ownerLabel(l.item)}
                hex={l.item.colorHex ?? '#8a93a3'}
                kind={itemKind(l.item.base.category.code)}
              />
              {isRoll ? (
                <div className="ds-tbl short" style={{ marginTop: 6 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>{m().lot}</th>
                        <th className="num">{m().supplierLen}</th>
                        <th className="num">{m().actual}</th>
                        <th className="num">{m().diff}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {l.rolls.map((r) => {
                        const diff =
                          r.supplierLength && r.actualLength
                            ? Number(r.actualLength) - Number(r.supplierLength)
                            : null;
                        return (
                          <tr key={r.id}>
                            <td>{r.lot ? <Ltr>{r.lot}</Ltr> : ''}</td>
                            <td className="num">
                              {r.supplierLength ? formatQty(r.supplierLength) : ''}
                            </td>
                            <td className="num">
                              {r.actualLength
                                ? formatQty(r.actualLength)
                                : r.weightKg && S.cyc.kg.pending}
                              {r.weightKg && (
                                <small className="ds-muted">
                                  {' '}
                                  {formatQty(r.weightKg)} {S.cyc.kg.kg}
                                </small>
                              )}
                            </td>
                            <td className={`num${diff && diff < 0 ? ' ds-neg' : ''}`}>
                              {diff ? <Ltr>{formatQty(String(diff))}</Ltr> : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="ds-row" style={{ marginTop: 6 }}>
                  <span>
                    {m().invoice}: {formatQty(l.qtyInvoicedPurchaseUnit ?? '0')}
                  </span>
                  <span>
                    {m().actual}: {formatQty(l.qtyActualPurchaseUnit ?? '0')}
                  </span>
                </div>
              )}
            </div>
          );
        })}
        {doc.shortageDecision && (
          <InfoGrid
            items={[
              {
                label: S.ds.rc.shortageDecisionLabel,
                value:
                  doc.shortageDecision.decision === 'ACCEPT' ? m().acceptDiff : m().claimSupplier,
              },
              ...(doc.shortageDecision.claimNote
                ? [{ label: m().reason, value: doc.shortageDecision.claimNote }]
                : []),
            ]}
          />
        )}
        <Attachments
          documentId={doc.id}
          addKeys={['receipts.create']}
          scope={{ factoryId: doc.factoryId, warehouseId: doc.warehouseId }}
        />
      </SideDrawer>
      <ConfirmDialog
        open={returning}
        onClose={() => setReturning(false)}
        title={m().returnToKeeper}
        message={
          <>
            {S.ds.rc.returnReasonPrompt}
            {reasonBox(m().reason)}
          </>
        }
        confirmLabel={m().returnToKeeper}
        ready={!!reason.trim()}
        onConfirm={() => {
          void run(() => returnReceipt(doc.id, reason), m().returnToKeeper);
          setReason('');
        }}
      />
      <ConfirmDialog
        open={reversing}
        onClose={() => setReversing(false)}
        title={S.ds.rc.reverse}
        message={
          <>
            {S.ds.rc.reverseReasonPrompt}
            {reasonBox(m().reason)}
          </>
        }
        confirmLabel={S.ds.rc.reverse}
        danger
        ready={!!reason.trim()}
        onConfirm={() => {
          void run(() => reverseReceipt(doc.id, reason), S.ds.rc.reverse);
          setReason('');
        }}
      />
      <ConfirmDialog
        open={!!deciding}
        onClose={() => setDeciding(null)}
        title={deciding === 'ACCEPT' ? m().acceptDiff : m().claimSupplier}
        message={
          deciding === 'CLAIM_SUPPLIER' ? (
            <>
              {S.ds.rc.claimPrompt}
              {reasonBox(m().reason)}
            </>
          ) : (
            S.ds.rc.shortageAcceptPrompt
          )
        }
        confirmLabel={deciding === 'ACCEPT' ? m().acceptDiff : m().claimSupplier}
        danger={false}
        onConfirm={() => {
          const decision = deciding!;
          void run(
            () => decideShortage(doc.id, { decision, claimNote: reason || undefined }),
            S.ds.rc.shortageDecided,
          );
          setReason('');
        }}
      />
    </>
  );
}
