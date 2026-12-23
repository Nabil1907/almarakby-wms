import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { useFinishedIssue, useFinishedIssues, type FinishedIssueRow } from '../lib/finished';
import { formatDateTime, formatQty } from '../lib/format';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { useAnyPermission, usePermission } from '../lib/permissions';
import {
  cancelInvoice,
  createInvoice,
  markDeliveryNoteSigned,
  uploadDeliveryNotePhoto,
  useInvoice,
  useInvoices,
  useOrder,
  usePriceSuggestion,
  type InvoiceRow,
} from '../lib/sales';
import { fetchBlob, openBlob } from '../lib/stock';

const m = () => S.fin.m;

export function InvoicesRoute() {
  const f = useUrlFilters();
  const name = useName();
  const tab = f.get('tab') || 'all';
  const [open, setOpen] = useState<string | null>(null);
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useInvoices({
    status: tab === 'all' ? undefined : 'POSTED',
    page,
  });
  const canInvoice = usePermission('sales.invoice');
  const {
    data: waitingIssues,
    isLoading: waitingLoading,
    error: waitingError,
  } = useFinishedIssues({ page: 1 }, tab === 'waiting');
  const waiting =
    tab === 'waiting'
      ? (waitingIssues?.items ?? []).filter(
          (d) => d.status === 'POSTED' && (!d.invoice || d.invoice.status === 'CANCELLED'),
        )
      : [];

  const cols: Col<InvoiceRow>[] = [
    {
      id: 'no',
      header: S.ds.cols.doc,
      cell: (r) => (
        <b>
          <Ltr>{r.docNo}</Ltr>
        </b>
      ),
    },
    {
      id: 'at',
      header: S.ds.cols.date,
      sortValue: (r) => r.date,
      cell: (r) => formatDateTime(r.date),
    },
    { id: 'customer', header: m().customer, cell: (r) => name(r.customer) },
    { id: 'issue', header: m().issueNo, cell: (r) => <Ltr>{r.issueDocNo ?? '—'}</Ltr> },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => (
        <StatusChip
          tone={r.status === 'CANCELLED' ? 'muted' : 'ok'}
          label={m().invoiceStatus[r.status]}
        />
      ),
    },
    {
      id: 'total',
      header: m().total,
      num: true,
      cell: (r) => (r.totalEgp ? formatQty(r.totalEgp) : '—'),
    },
  ];
  const issueCols: Col<FinishedIssueRow>[] = [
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
    { id: 'customer', header: m().customer, cell: (r) => name(r.salesOrder.customer) },
    { id: 'factory', header: m().factory, cell: (r) => name(r.factory) },
  ];

  return (
    <>
      <PageHeader title={S.fin.pages.invoices[0]} subtitle={S.fin.pages.invoices[1]} />
      {canInvoice && (
        <FilterToolbar
          searchKey={null}
          filters={[
            {
              key: 'tab',
              label: S.ds.cols.status,
              allLabel: m().allInvoices,
              options: [{ value: 'waiting', label: m().waitingInvoice }],
            },
          ]}
        />
      )}
      {tab === 'waiting' ? (
        <DataTable
          columns={issueCols}
          rows={waiting}
          rowKey={(r) => r.id}
          loading={waitingLoading}
          error={waitingError}
          onOpen={(r) => setOpen(`new:${r.id}`)}
        />
      ) : (
        <DataTable
          columns={cols}
          rows={data?.items ?? []}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error}
          onOpen={(r) => setOpen(r.id)}
        />
      )}
      {open?.startsWith('new:') && (
        <NewInvoice issueDocumentId={open.slice(4)} onClose={() => setOpen(null)} />
      )}
      {open && !open.startsWith('new:') && (
        <InvoiceDrawer id={open} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function InvoiceDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const { data: inv, error } = useInvoice(id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const canCancel = usePermission('invoices.cancel');
  const canSignNote = usePermission('delivery_note.print');
  const canPrintNote = useAnyPermission(['delivery_note.print', 'invoices.view']);
  const printPdf = useMutation({
    mutationFn: async () =>
      openBlob(await fetchBlob(`/invoices/${id}/pdf`), `${inv?.docNo ?? id}.pdf`),
  });
  const printNote = useMutation({
    mutationFn: async () =>
      openBlob(
        await fetchBlob(`/invoices/${id}/delivery-note/pdf`),
        `${inv?.docNo ?? id}-delivery.pdf`,
      ),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['invoices'] });

  if (!inv) return <DrawerPending onClose={onClose} error={error} />;

  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={inv.docNo}
        chip={
          <StatusChip
            tone={inv.status === 'CANCELLED' ? 'muted' : 'ok'}
            label={m().invoiceStatus[inv.status]}
          />
        }
        footer={
          <>
            <button type="button" className="ds-btn" onClick={() => printPdf.mutate()}>
              {m().printInvoice}
            </button>
            {canPrintNote && inv.status === 'POSTED' && (
              <>
                <button type="button" className="ds-btn" onClick={() => printNote.mutate()}>
                  {m().printDeliveryNote}
                </button>
                {canSignNote && (
                  <>
                    <button
                      type="button"
                      className="ds-btn ghost"
                      onClick={async () => {
                        try {
                          await markDeliveryNoteSigned(inv.id);
                          notifyOk(m().markSigned);
                        } catch (e) {
                          notifyError(e);
                        }
                      }}
                    >
                      {m().markSigned}
                    </button>
                    <label className="ds-btn ghost" style={{ cursor: 'pointer' }}>
                      {m().uploadPhoto}
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            await uploadDeliveryNotePhoto(inv.id, file);
                            notifyOk(m().uploadPhoto);
                          } catch (err) {
                            notifyError(err);
                          }
                        }}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            {canCancel && inv.status === 'POSTED' && (
              <button type="button" className="ds-btn danger" onClick={() => setCancelling(true)}>
                {m().cancelInvoice}
              </button>
            )}
          </>
        }
      >
        <InfoGrid
          items={[
            { label: m().customer, value: name(inv.customer) },
            { label: S.ds.cols.date, value: formatDateTime(inv.date) },
            { label: m().issueNo, value: <Ltr>{inv.issueDocNo ?? '—'}</Ltr> },
            { label: m().orderNo, value: <Ltr>{inv.orderDocNo}</Ltr> },
            ...(inv.cancelReason ? [{ label: m().reason, value: inv.cancelReason }] : []),
          ]}
        />
        <div className="ds-tbl short" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{S.ds.m.item}</th>
                <th className="num">{m().pieces}</th>
                <th className="num">{m().unitPrice}</th>
                <th className="num">{m().lineTotal}</th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l) => (
                <tr key={l.id}>
                  <td>{name(l)}</td>
                  <td className="num">{l.pieces}</td>
                  <td className="num">{l.unitPrice ? formatQty(l.unitPrice) : '—'}</td>
                  <td className="num">{l.lineTotal ? formatQty(l.lineTotal) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SideDrawer>
      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={m().cancelInvoice}
        message={
          <textarea
            className="ds-input"
            rows={3}
            value={reason}
            placeholder={m().reason}
            onChange={(e) => setReason(e.target.value)}
          />
        }
        confirmLabel={m().cancelInvoice}
        onConfirm={async () => {
          try {
            await cancelInvoice(inv.id, reason);
            notifyOk(m().cancelInvoice);
            setReason('');
            await refresh();
            onClose();
          } catch (e) {
            notifyError(e);
          }
        }}
      />
    </>
  );
}

function NewInvoice({
  issueDocumentId,
  onClose,
}: {
  issueDocumentId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const itemName = useItemName();
  const { data: issue, error: issueError } = useFinishedIssue(issueDocumentId);
  const { data: order, error: orderError } = useOrder(issue?.salesOrderId);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const styleColorIds = [
    ...new Set(
      (issue?.lines ?? []).map((l) => l.item.parentItemId).filter((x): x is string => !!x),
    ),
  ];

  const save = async () => {
    const lines = styleColorIds
      .filter((id) => prices[id])
      .map((id) => ({ itemId: id, unitPrice: prices[id] }));
    if (lines.length === 0) return;
    setSaving(true);
    try {
      await createInvoice({ issueDocumentId, lines });
      notifyOk(m().createInvoice);
      await qc.invalidateQueries({ queryKey: ['invoices'] });
      await qc.invalidateQueries({ queryKey: ['finished-issues'] });
      onClose();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  if (!issue || !order) return <DrawerPending onClose={onClose} error={issueError ?? orderError} />;

  const labelOf = (id: string) => {
    const lines = issue.lines.filter((l) => l.item.parentItemId === id);
    const pieces = lines.reduce((s, l) => s + Number(l.qtyActual), 0);
    // The style as it was ordered; the issue's own lines are single sizes.
    const style = order?.lines.find((l) => l.itemId === id)?.item ?? lines[0]?.item;
    return `${style ? itemName(style) : ''} · ${formatQty(String(pieces))} ${m().pieces}`;
  };

  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={m().createInvoice}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {S.common.save}
        </button>
      }
    >
      {styleColorIds.map((itemId) => (
        <PriceRow
          key={itemId}
          itemId={itemId}
          label={labelOf(itemId)}
          customerId={order.customerId}
          value={prices[itemId] ?? ''}
          onChange={(v) => setPrices((p) => ({ ...p, [itemId]: v }))}
        />
      ))}
    </SideDrawer>
  );
}

function PriceRow({
  itemId,
  label,
  customerId,
  value,
  onChange,
}: {
  itemId: string;
  label: string;
  customerId: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { data: suggestion } = usePriceSuggestion(itemId, customerId);
  useEffect(() => {
    if (!value && suggestion?.unitPrice) onChange(suggestion.unitPrice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion?.unitPrice]);
  return (
    <label className="ds-fsel" style={{ marginBottom: 8 }}>
      <span>{label}</span>
      <input
        className="ds-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={m().unitPrice}
      />
    </label>
  );
}
