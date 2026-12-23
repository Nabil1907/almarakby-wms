import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApproveRejectBar } from '../../components/approve-reject-bar';
import { Can } from '../../components/can';
import { DataTable, type Col } from '../../components/data-table';
import { Ltr } from '../../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../../components/filter-toolbar';
import { InfoGrid } from '../../components/info-grid';
import { ItemCell } from '../../components/item-cell';
import { KpiCard, KpiRow } from '../../components/kpi';
import { PageHeader } from '../../components/page-header';
import { SideDrawer } from '../../components/side-drawer';
import { StatusChip } from '../../components/status-chip';
import { Timeline } from '../../components/timeline';
import { S } from '../../i18n';
import { formatDateTime, formatNumber, formatQty } from '../../lib/format';
import { normalizeSearch } from '../../lib/search';
import * as M from '../../mock/data';
import { notifyOk } from '../../lib/notify';
import { Signed, docNo } from './shared';

const t = S.ds;
const m = S.ds.m;
const match = (q: string, ...parts: (string | undefined)[]) =>
  normalizeSearch(parts.filter(Boolean).join(' ')).includes(normalizeSearch(q));
const MockNote = () => <p className="ds-muted ds-small">{S.ds.mockNote}</p>;
const docLink = (d: string) => <b><Ltr>{d}</Ltr></b>;

/** Items table inside a drawer: item with swatch, then numeric columns. */
function LinesTable({ head, rows }: { head: string[]; rows: (string | number | JSX.Element)[][] }) {
  return (
    <div className="ds-tbl short" style={{ marginBottom: 12 }}>
      <table>
        <thead>
          <tr>{head.map((h, i) => <th key={h} className={i ? 'num' : undefined}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={j ? 'num' : undefined}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────────── receipts / pricing ─────────────────────────────

const rcStatus = (r: M.MockReceipt) => (r.status === 'confirm' ? 'PENDING_APPROVAL' : r.status === 'diff' ? 'PENDING_SHORTAGE_DECISION' : r.status === 'returned' ? 'REJECTED' : 'POSTED');

export function ReceiptsRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const [open, setOpen] = useState<M.MockReceipt | null>(null);
  const rows = useMemo(
    () => M.receipts.filter((r) => (!f.get('wh') || r.wh === f.get('wh')) && (!f.get('q') || match(f.get('q'), r.supplier, r.inv, ...r.lines.map((l) => M.itemName(l.code))))),
    [f],
  );
  const cols: Col<M.MockReceipt>[] = [
    { id: 'no', header: t.cols.doc, sortValue: (r) => r.no, cell: (r) => docLink(docNo('R', r.f, r.no)) },
    { id: 'at', header: t.cols.date, sortValue: (r) => r.at, cell: (r) => formatDateTime(r.at) },
    { id: 'sup', header: t.cols.supplier, sortValue: (r) => r.supplier ?? '', cell: (r) => r.supplier },
    { id: 'inv', header: t.cols.invoice, cell: (r) => <Ltr>{r.inv}</Ltr> },
    { id: 'wh', header: t.cols.warehouse, sortValue: (r) => r.wh, cell: (r) => M.whFull(r.wh) },
    { id: 'st', header: t.cols.status, cell: (r) => <StatusChip type="RECEIPT" status={rcStatus(r)} /> },
  ];
  return (
    <>
      <PageHeader
        title={t.pages.receipts[0]}
        subtitle={t.pages.receipts[1]}
        actions={<Can perm="receipts.create"><button type="button" className="ds-btn primary" onClick={() => navigate('/receipts/new')}>{m.newReceipt}</button></Can>}
      />
      <FilterToolbar
        searchPlaceholder={`${m.supplier}، ${m.invoice}، ${m.item}`}
        filters={[{ key: 'wh', label: m.warehouse, allLabel: m.allWarehouses, options: M.warehouses.map((w) => ({ value: w.id, label: M.whFull(w.id) })) }]}
      />
      <DataTable columns={cols} rows={rows} rowKey={(r) => r.id} onOpen={setOpen} />
      <SideDrawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={open ? docNo('R', open.f, open.no) : ''}
        chip={open && <StatusChip type="RECEIPT" status={rcStatus(open)} />}
        footer={
          open?.status === 'confirm' && (
            <Can perm="receipts.confirm">
              <button type="button" className="ds-btn ok" onClick={() => { notifyOk(m.confirmReceipt); setOpen(null); }}>{m.confirmReceipt}</button>
              <button type="button" className="ds-btn ghost" onClick={() => setOpen(null)}>{m.returnToKeeper}</button>
            </Can>
          )
        }
      >
        {open && (
          <>
            <InfoGrid items={[{ label: m.supplier, value: open.supplier }, { label: m.invoice, value: <Ltr>{open.inv}</Ltr> }, { label: m.warehouse, value: M.whFull(open.wh) }, { label: m.receivedBy, value: formatDateTime(open.at) }]} />
            {open.lines.map((l) => (
              <div key={l.code} style={{ marginBottom: 12 }}>
                <ItemCell name={M.itemName(l.code)} code={l.code} hex={M.itemHex(l.code)} kind={M.itemKind(l.code)} />
                {l.kind === 'roll' && (
                  <LinesTable
                    head={[S.ds.cols.roll, m.lot, m.supplierLen, m.actual, m.diff]}
                    rows={(l.rolls ?? []).map((r) => [<Ltr key="i">{r.id}</Ltr>, <Ltr key="l">{r.lot}</Ltr>, formatQty(r.sup), formatQty(r.act), r.act === r.sup ? '—' : <Signed key="d" value={r.act - r.sup} />])}
                  />
                )}
              </div>
            ))}
          </>
        )}
      </SideDrawer>
    </>
  );
}

export function PricingRoute() {
  const [tab, setTab] = useState(0);
  const [open, setOpen] = useState<M.MockReceipt | null>(null);
  const [cur, setCur] = useState('USD');
  const tabs = [m.awaitingPrice, m.pricedWaitPay, m.partPaid, m.paidAll];
  const rows = tab === 0 ? M.receipts.filter((r) => r.status !== 'confirm').slice(0, 3) : [];
  const cols: Col<M.MockReceipt>[] = [
    { id: 'no', header: t.cols.doc, cell: (r) => docLink(docNo('R', r.f, r.no)) },
    { id: 'at', header: t.cols.date, sortValue: (r) => r.at, cell: (r) => formatDateTime(r.at) },
    { id: 'sup', header: t.cols.supplier, cell: (r) => r.supplier },
    { id: 'inv', header: t.cols.invoice, cell: (r) => <Ltr>{r.inv}</Ltr> },
    { id: 'wh', header: t.cols.warehouse, cell: (r) => M.whFull(r.wh) },
  ];
  return (
    <>
      <PageHeader title={t.pages.pricing[0]} subtitle={t.pages.pricing[1]} />
      <div className="ds-tabs" role="tablist">
        {tabs.map((x, i) => (
          <button key={x} type="button" role="tab" aria-selected={tab === i} className={tab === i ? 'on' : ''} onClick={() => setTab(i)}>{x}</button>
        ))}
      </div>
      <DataTable columns={cols} rows={rows} rowKey={(r) => r.id} onOpen={setOpen} />
      <SideDrawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={open ? docNo('R', open.f, open.no) : ''}
        chip={<StatusChip tone="tape" label={m.awaitingPrice} />}
        footer={<button type="button" className="ds-btn primary" onClick={() => { notifyOk(m.savePricing); setOpen(null); }}>{m.savePricing}</button>}
      >
        <h2>{m.invoiceCurrency}</h2>
        <div className="ds-row wrap" style={{ margin: '10px 0' }}>
          {Object.entries(M.CURRENCY_NAMES).map(([code, name]) => (
            <button key={code} type="button" className={`ds-chipbtn${cur === code ? ' on' : ''}`} onClick={() => setCur(code)}>{name}</button>
          ))}
        </div>
        <label className="ds-lbl">
          {m.pricePerUnit}
          <input className="ds-input" inputMode="decimal" dir="ltr" defaultValue="5.8" />
        </label>
        <MockNote />
      </SideDrawer>
    </>
  );
}

// ───────────────────────────── counts ─────────────────────────────

export function CountsRoute() {
  const navigate = useNavigate();
  const [open, setOpen] = useState<M.MockCount | null>(null);
  const cols: Col<M.MockCount>[] = [
    { id: 'no', header: t.cols.doc, cell: (x) => docLink(docNo('C', x.f, x.no)) },
    { id: 'at', header: t.cols.date, sortValue: (x) => x.at, cell: (x) => formatDateTime(x.at) },
    { id: 'wh', header: t.cols.warehouse, cell: (x) => M.whFull(x.wh) },
    { id: 'st', header: t.cols.status, cell: (x) => <StatusChip type="COUNT" status={x.status === 'review' ? 'SUBMITTED' : 'POSTED'} /> },
  ];
  return (
    <>
      <PageHeader title={t.pages.counts[0]} subtitle={t.pages.counts[1]} actions={<Can perm="counts.create"><button type="button" className="ds-btn primary" onClick={() => navigate('/counts/new')}>{m.newCount}</button></Can>} />
      <DataTable columns={cols} rows={M.counts} rowKey={(x) => x.id} onOpen={setOpen} />
      <SideDrawer
        open={!!open}
        onClose={() => setOpen(null)}
        title={open ? docNo('C', open.f, open.no) : ''}
        chip={open && <StatusChip type="COUNT" status="SUBMITTED" />}
        footer={open?.status === 'review' && <Can perm="counts.approve"><ApproveRejectBar approveLabel={m.approveDiffs} onApprove={() => { notifyOk(m.approveDiffs); setOpen(null); }} onReject={() => setOpen(null)} /></Can>}
      >
        {open && (
          <LinesTable
            head={[m.item, m.system, m.counted, m.diff]}
            rows={open.lines.map((l) => [<ItemCell key="i" name={M.itemName(l.code)} hex={M.itemHex(l.code)} kind={M.itemKind(l.code)} />, formatNumber(l.sys), formatNumber(l.cnt), l.cnt === l.sys ? '—' : <Signed key="d" value={l.cnt - l.sys} />])}
          />
        )}
      </SideDrawer>
    </>
  );
}

// ───────────────────────────── outwork / items / parties ─────────────────────────────

export function OutworkRoute() {
  const [open, setOpen] = useState<M.MockJob | null>(null);
  const back = (j: M.MockJob) => j.rets.reduce((a, r) => a + r.qty, 0);
  const cols: Col<M.MockJob>[] = [
    { id: 'no', header: t.cols.doc, cell: (j) => docLink(docNo('W', j.f, j.no)) },
    { id: 'at', header: t.cols.date, sortValue: (j) => j.at, cell: (j) => formatDateTime(j.at) },
    { id: 'ws', header: t.cols.workshop, cell: (j) => M.WORKSHOPS[j.ws]?.name },
    { id: 'order', header: m.orderShort, cell: (j) => <Ltr>{j.order}</Ltr> },
    { id: 'job', header: t.cols.job, cell: (j) => j.desc },
    { id: 'out', header: t.cols.out, num: true, cell: (j) => formatNumber(j.qty) },
    { id: 'back', header: t.cols.back, num: true, cell: (j) => formatNumber(back(j)) },
    { id: 'at2', header: t.cols.at, num: true, cell: (j) => <b>{formatNumber(j.qty - back(j))}</b> },
    { id: 'st', header: t.cols.status, cell: (j) => <StatusChip type="OUTWORK" status={j.status === 'out' ? 'DISPATCHED' : 'RETURNED'} /> },
  ];
  return (
    <>
      <PageHeader title={t.pages.outwork[0]} subtitle={t.pages.outwork[1]} actions={<Can perm="outwork.dispatch"><button type="button" className="ds-btn primary">{m.newWorkshop}</button></Can>} />
      <KpiRow>
        {Object.entries(M.WORKSHOPS).map(([id, w]) => (
          <KpiCard key={id} label={w.name} value={`${formatNumber(M.jobs.filter((j) => j.ws === id).reduce((a, j) => a + j.qty - back(j), 0))} ${m.piece}`} note={w.job} />
        ))}
      </KpiRow>
      <DataTable columns={cols} rows={M.jobs} rowKey={(j) => j.id} onOpen={setOpen} />
      <SideDrawer open={!!open} onClose={() => setOpen(null)} title={open ? docNo('W', open.f, open.no) : ''} chip={open && <StatusChip type="OUTWORK" status={open.status === 'out' ? 'DISPATCHED' : 'RETURNED'} />}>
        {open && (
          <>
            <InfoGrid items={[{ label: t.cols.workshop, value: M.WORKSHOPS[open.ws]?.name }, { label: t.cols.job, value: open.desc }]} />
            <Timeline events={open.rets.map((r) => ({ at: r.at, text: m.returnedPieces(formatNumber(r.qty)) }))} />
          </>
        )}
      </SideDrawer>
    </>
  );
}


