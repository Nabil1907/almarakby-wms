import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApproveRejectBar } from '../components/approve-reject-bar';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { DocNo, Ltr } from '../components/doc-no';
import { EmptyState } from '../components/empty-state';
import { FilterToolbar } from '../components/filter-toolbar';
import { Field, FormPage } from '../components/form-page';
import { InfoGrid } from '../components/info-grid';
import { ItemCell, Swatch } from '../components/item-cell';
import { ItemPickerPanel } from '../components/item-picker-panel';
import { KpiCard, KpiRow } from '../components/kpi';
import { PageHeader } from '../components/page-header';
import { PaperDocument } from '../components/paper-document';
import { PermissionMatrix } from '../components/permission-matrix';
import { QtyInput } from '../components/qty-input';
import { RollInputTable, type RollRow } from '../components/roll-input-table';
import { RollPicker } from '../components/roll-picker';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { Timeline } from '../components/timeline';
import { useDirection } from '@mantine/core';
import { S, both } from '../i18n';
import { BiText, labelled } from '../components/bilingual';
import { applyLang, useLang } from '../lib/lang';
import { L } from '../mock/en';
import { formatDate, formatEgp, formatQty } from '../lib/format';
import { notifyError, notifyOk } from '../lib/notify';
import * as M from '../mock/data';

interface Row {
  id: string;
  code: string;
  qty: number;
  grp: string;
}
const rows: Row[] = [
  { id: '1', code: 'TW-01', qty: 883.5, grp: 'TW' },
  { id: '2', code: 'TW-02', qty: 530.3, grp: 'TW' },
  { id: '3', code: 'LS-02', qty: 77.7, grp: 'LS' },
];

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ds-sec">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Every component of the design system, so a change can be checked in one place. */
function Gallery() {
  const [drawer, setDrawer] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [qty, setQty] = useState('20');
  const [rolls, setRolls] = useState<RollRow[]>([
    { lot: 'B-301', supplierLength: '52.0', measured: '52.0' },
    { lot: 'B-301', supplierLength: '50.5', measured: '49.1' },
  ]);
  const [sel, setSel] = useState(['T-0033']);
  const [matrix, setMatrix] = useState<Record<string, string[]>>({ keeper: ['stock.view'] });
  const g = S.ds.g;
  const cols: Col<Row>[] = [
    {
      id: 'name',
      header: S.ds.cols.item,
      sortValue: (r) => M.itemName(r.code),
      cell: (r) => M.itemName(r.code),
    },
    {
      id: 'qty',
      header: S.ds.cols.qty,
      num: true,
      sortValue: (r) => r.qty,
      cell: (r) => formatQty(r.qty),
    },
  ];
  const pickerItems = M.items
    .slice(0, 6)
    .map((i) => ({
      code: i.code,
      name: M.itemName(i.code),
      hex: i.hex,
      kind: M.itemKind(i.code),
      available: 12,
      unit: g.roll,
    }));
  return (
    <>
      <PageHeader
        title={S.ds.gallery}
        subtitle={S.ds.galleryNote}
        actions={
          <button type="button" className="ds-btn primary">
            {S.common.save}
          </button>
        }
      />
      <Block title="KpiRow">
        <KpiRow>
          <KpiCard label={S.ds.dash.stockValue1} value={formatEgp(1450337)} />
          <KpiCard
            label={S.ds.dash.waitingDecision}
            value="7"
            tone="hot"
            onClick={() => notifyOk(S.ds.open)}
          />
          <KpiCard label={S.ds.dash.lowStock} value="2" tone="warn" note="note" />
        </KpiRow>
      </Block>
      <Block title="FilterToolbar">
        <FilterToolbar
          filters={[
            {
              key: 'k',
              label: S.md.items.category,
              options: [{ value: 'a', label: M.CATEGORIES.fab.name }],
            },
          ]}
          onExport={() => notifyOk(S.ds.exportXlsx)}
        />
      </Block>
      <Block title="DataTable + StatusChip + ItemCell">
        <DataTable
          columns={cols}
          rows={rows}
          rowKey={(r) => r.id}
          onOpen={() => setDrawer(true)}
          totals={{ name: 'Σ', qty: formatQty(1491.5) }}
          groupBy={{ key: (r) => r.grp, label: (k) => <b>{k}</b> }}
        />
        <div className="ds-row wrap" style={{ marginTop: 12 }}>
          <StatusChip type="SALE" status="PENDING_APPROVAL" />
          <StatusChip type="SALE" status="APPROVED" />
          <StatusChip type="SALE" status="DELIVERED" />
          <StatusChip type="SALE" status="REJECTED" />
          <StatusChip type="SALE" status="CANCELLED" />
        </div>
        <div className="ds-row wrap" style={{ marginTop: 12 }}>
          <ItemCell name={M.itemName('TW-01')} code="TW-01" hex="#1F2A44" kind="fabric" />
          <ItemCell name={M.itemName('BH-01')} code="BH-01" hex="#5C3A21" kind="button" />
          <Swatch hex="#C9961F" kind="thread" big />
        </div>
      </Block>
      <Block title="EmptyState">
        <EmptyState />
      </Block>
      <Block title="SideDrawer / InfoGrid / ApproveRejectBar / Timeline">
        <div className="ds-row wrap">
          <button type="button" className="ds-btn" onClick={() => setDrawer(true)}>
            SideDrawer
          </button>
          <button type="button" className="ds-btn danger" onClick={() => setConfirm(true)}>
            ConfirmDialog
          </button>
          <button type="button" className="ds-btn" onClick={() => notifyOk(S.ds.synced)}>
            Toast
          </button>
          <button type="button" className="ds-btn" onClick={() => notifyError(new Error('x'))}>
            Toast (error)
          </button>
        </div>
        <div className="ds-panel" style={{ marginTop: 12 }}>
          <InfoGrid
            items={[
              { label: S.ds.m.supplier, value: L('مصنع الأمل للزراير') },
              { label: S.ds.m.invoice, value: <Ltr>903</Ltr> },
            ]}
          />
          <Timeline events={[{ at: Date.now(), text: g.inReceipt('F1-R-26/1') }]} />
          <div className="ds-row">
            <ApproveRejectBar onApprove={() => undefined} onReject={() => undefined} />
          </div>
        </div>
      </Block>
      <Block title="QtyInput / DocNo">
        <div className="ds-panel">
          <QtyInput
            label={S.ds.m.qty}
            value={qty}
            onChange={setQty}
            unit={g.gross}
            stockUnit={g.pcs}
            factor={144}
          />
          <p>
            <DocNo no="F1-R-26/4" /> · <Ltr>-1.4</Ltr> · <Ltr>01001234567</Ltr>
          </p>
        </div>
      </Block>
      <Block title="RollInputTable">
        <div className="ds-panel">
          <RollInputTable rows={rolls} onChange={setRolls} />
        </div>
      </Block>
      <Block title="RollPicker">
        <div className="ds-panel">
          <RollPicker
            rolls={[
              { id: 'T-0037', code: 'T-0037', lot: 'B-204', remaining: 57.9 },
              { id: 'T-0033', code: 'T-0033', lot: 'B-204', remaining: 57.4 },
              { id: 'T-0041', code: 'T-0041', lot: 'B-207', remaining: 47.6, partial: true },
            ]}
            selected={sel}
            onToggle={(id) =>
              setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
            }
          />
        </div>
      </Block>
      <Block title="ItemPickerPanel">
        <div className="ds-panel">
          <ItemPickerPanel items={pickerItems} added={['TW-01']} onAdd={() => undefined} />
        </div>
      </Block>
      <Block title="FormPage">
        <div className="ds-demo">
          <FormPage
            header={
              <div className="ds-two">
                <Field label={S.ds.m.supplier}>
                  <input className="ds-input" />
                </Field>
                <Field label={S.ds.m.invoice}>
                  <input className="ds-input" />
                </Field>
              </div>
            }
            lines={<EmptyState>{S.ds.emptyRows}</EmptyState>}
            picker={
              <ItemPickerPanel items={pickerItems.slice(0, 3)} added={[]} onAdd={() => undefined} />
            }
            summary={<span>1</span>}
            actions={
              <button type="button" className="ds-btn primary">
                {S.common.save}
              </button>
            }
          />
        </div>
      </Block>
      <Block title="PermissionMatrix">
        <PermissionMatrix
          roles={[
            { key: 'owner', label: S.ds.matrixOwnerCol, readOnly: true },
            { key: 'keeper', label: g.keeper },
          ]}
          groups={[
            {
              label: S.nav.stock,
              rows: [
                { key: 'stock.view', label: g.viewStock },
                { key: 'rolls.view', label: g.viewRolls },
              ],
            },
          ]}
          value={matrix}
          onToggle={(r, p, on) =>
            setMatrix((m) => ({
              ...m,
              [r]: on ? [...(m[r] ?? []), p] : (m[r] ?? []).filter((x) => x !== p),
            }))
          }
        />
      </Block>
      <Block title="PaperDocument">
        <PaperDocument
          company={both((d) => d.ds.m.companyName)}
          factory={M.factoryBi('F1')}
          title={both((d) => d.ds.paperGateTitle)}
          no="F1-G-26/1"
          date={formatDate(new Date('2026-11-26T09:00:00Z'))}
          meta={[
            <BiText
              key="f"
              {...labelled(
                both((d) => d.ds.m.from2),
                M.whBi('F1-FAB'),
              )}
            />,
            <BiText
              key="t"
              {...labelled(
                both((d) => d.ds.m.to2),
                M.strBi('محل النور للأقمشة، الموسكي'),
              )}
            />,
          ]}
          columns={[both((d) => d.ds.m.item), both((d) => d.ds.m.rolls), both((d) => d.ds.m.qty)]}
          rows={[[<BiText key="n" {...M.itemNameBi('TW-02')} />, 'T-0026, T-0027', '100.1']]}
        />
      </Block>
      <SideDrawer
        open={drawer}
        onClose={() => setDrawer(false)}
        title="F1-R-26/6"
        chip={<StatusChip type="RECEIPT" status="PENDING_APPROVAL" />}
        footer={
          <ApproveRejectBar onApprove={() => setDrawer(false)} onReject={() => setDrawer(false)} />
        }
      >
        <InfoGrid items={[{ label: S.ds.m.supplier, value: L('مصنع الأمل للزراير') }]} />
      </SideDrawer>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => void notifyOk(g.done)}
        title={g.closeTitle}
        message={g.closeMessage}
        confirmLabel={g.closeConfirm}
      />
    </>
  );
}

/**
 * /dev/ui. Light and dark are rendered side by side (each panel pins its own theme; ?theme=light|dark shows one), so one screenshot
 * proves both. Hidden in production (the route only exists when import.meta.env.DEV).
 */
export function DevUiRoute() {
  const [params] = useSearchParams();
  const only = params.get('theme');
  const lang = useLang();
  const { dir: direction, setDirection } = useDirection();
  const themes = only === 'light' || only === 'dark' ? [only] : (['light', 'dark'] as const);
  const setDir = (d: 'rtl' | 'ltr') => {
    document.documentElement.setAttribute('dir', d);
    setDirection(d);
  };
  return (
    <>
      <div
        className="ds-row wrap"
        style={{ padding: '8px 24px' }}
        role="toolbar"
        aria-label="gallery"
      >
        <span>{S.ds.g.langLabel}</span>
        {(['ar', 'en'] as const).map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={lang === l}
            className={`ds-chipbtn${lang === l ? ' on' : ''}`}
            onClick={() => applyLang(l)}
          >
            {S.lang[l]}
          </button>
        ))}
        <span>{S.ds.g.dirLabel}</span>
        {(['rtl', 'ltr'] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={direction === d}
            className={`ds-chipbtn${direction === d ? ' on' : ''}`}
            onClick={() => setDir(d)}
          >
            {d.toUpperCase()}
          </button>
        ))}
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fit, minmax(${themes.length === 1 ? '100%' : '640px'}, 1fr))`,
        }}
      >
        {themes.map((theme) => (
          <div
            key={theme}
            data-theme={theme}
            style={{
              background: 'var(--bg)',
              color: 'var(--ink)',
              padding: 24,
              colorScheme: theme,
            }}
          >
            <Gallery />
          </div>
        ))}
      </div>
    </>
  );
}
