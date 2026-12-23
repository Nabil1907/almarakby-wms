import { useMutation, useQueryClient } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { useState } from 'react';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { Pager } from '../components/pager';
import { convertQty } from '../components/qty-input';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { formatDateTime, formatEgp, formatQty } from '../lib/format';
import { useOpenDoc } from '../lib/open-doc';
import { useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { useAnyPermission, usePermission } from '../lib/permissions';
import {
  cancelInvoice,
  createInvoice,
  markDeliveryNoteSigned,
  uploadDeliveryNotePhoto,
  useInvoice,
  useInvoiceDraft,
  useInvoices,
  useIssuesToInvoice,
  type InvoiceDraft,
  type InvoiceRow,
  type WaitingIssue,
} from '../lib/sales';
import { fetchBlob, openBlob } from '../lib/stock';

const m = () => S.fin.m;

export function InvoicesRoute() {
  const f = useUrlFilters();
  const name = useName();
  const tab = f.get('tab') || 'all';
  const [open, setOpen] = useOpenDoc();
  const page = Number(f.get('page') || 1);
  const { data, isLoading, error } = useInvoices({
    status: tab === 'all' ? undefined : 'POSTED',
    page,
  });
  const canInvoice = usePermission('sales.invoice');
  const {
    data: waiting,
    isLoading: waitingLoading,
    error: waitingError,
  } = useIssuesToInvoice(canInvoice && tab === 'waiting');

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
  const issueCols: Col<WaitingIssue>[] = [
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
    { id: 'customer', header: m().customer, cell: (r) => name(r.customer) },
    { id: 'kind', header: S.cyc.inv.kind, cell: (r) => S.cyc.inv[r.type] },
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
          rows={waiting ?? []}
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
      {tab !== 'waiting' && <Pager total={data?.total ?? 0} />}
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
            ...(inv.orderDocNo ? [{ label: m().orderNo, value: <Ltr>{inv.orderDocNo}</Ltr> }] : []),
            ...(inv.cancelReason ? [{ label: m().reason, value: inv.cancelReason }] : []),
          ]}
        />
        <div className="ds-tbl short" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>{S.ds.m.item}</th>
                <th className="num">{S.ds.m.qty}</th>
                <th className="num">{S.cyc.inv.unitPrice}</th>
                <th className="num">{m().lineTotal}</th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l) => (
                <tr key={l.id}>
                  <td>{name(l)}</td>
                  <td className="num">
                    {formatQty(l.qty ?? l.pieces ?? 0)}{' '}
                    <small>{l.unit ? name(l.unit) : m().pieces}</small>
                  </td>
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
  const name = useName();
  const { data: draft, error } = useInvoiceDraft(issueDocumentId);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const priceOf = (l: InvoiceDraft['lines'][number]) => typed[l.itemId] ?? l.suggestedPrice ?? '';
  const save = useMutation({
    mutationFn: () =>
      createInvoice({
        issueDocumentId,
        lines: draft!.lines.map((l) => ({ itemId: l.itemId, unitPrice: priceOf(l).trim() })),
      }),
    onSuccess: async () => {
      notifyOk(m().createInvoice);
      await Promise.all(
        [['invoices'], ['finished-issues'], ['fabric-issues'], ['me', 'tasks']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      onClose();
    },
  });
  if (!draft) return <DrawerPending onClose={onClose} error={error} />;
  const total = draft.lines.reduce(
    (s, l) => s.plus(convertQty(priceOf(l), l.quantity) ?? 0),
    new Decimal(0),
  );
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
          disabled={save.isPending || draft.lines.some((l) => !(Number(priceOf(l)) > 0))}
          onClick={() => save.mutate()}
        >
          {S.common.save}
        </button>
      }
    >
      <InfoGrid
        items={[
          { label: m().customer, value: name(draft.customer) },
          { label: m().issueNo, value: <Ltr>{draft.issueDocNo ?? '—'}</Ltr> },
        ]}
      />
      {draft.lines.map((l) => (
        <label key={l.itemId} className="ds-fsel" style={{ marginBottom: 8 }}>
          <span>
            {name(l)} · {formatQty(l.quantity)} {l.unit ? name(l.unit) : m().pieces}
          </span>
          <input
            className="ds-input"
            dir="ltr"
            inputMode="decimal"
            value={priceOf(l)}
            onChange={(e) => setTyped((p) => ({ ...p, [l.itemId]: e.target.value }))}
            placeholder={l.unit ? S.cyc.inv.unitPrice : m().unitPrice}
          />
        </label>
      ))}
      <p>
        {m().total}: <b>{formatEgp(total.toNumber())}</b>
      </p>
    </SideDrawer>
  );
}
