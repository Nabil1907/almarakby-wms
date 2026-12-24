import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { Field } from '../components/form-fields';
import { ItemCell } from '../components/item-cell';
import { KpiCard, KpiRow } from '../components/kpi';
import { PageHeader } from '../components/page-header';
import { WarehousePicker } from '../components/pickers';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { api } from '../lib/api';
import { formatDate, formatEgp, formatNumber, formatQty } from '../lib/format';
import { useLang } from '../lib/lang';
import { useUrlFilters } from '../components/filter-toolbar';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import {
  fetchBlob,
  itemKind,
  openBlob,
  uploadFile,
  useRefName,
  type ItemRef,
  type RefName,
} from '../lib/stock';
import type { Named } from '../lib/name';
import { useWarehouse } from '../lib/warehouses';

const t = () => S.stk.ob;
const KINDS = ['FABRIC', 'ACCESSORY', 'WIP', 'FINISHED', 'SHOWROOM'];

interface UploadError {
  sheet: string;
  row: number;
  column: string;
  columnAr: string;
  columnEn: string;
  messageAr: string;
  messageEn: string;
}
interface DraftLine {
  id: string;
  lineNo: number;
  kind: 'ROLL' | 'QUANTITY';
  item: ItemRef;
  location: RefName | null;
  rollCount?: number;
  totalLength?: string;
  rolls?: {
    id: string;
    lot: string | null;
    /** Null: weighed, and its length is still pending. */
    actualLength: string | null;
    weightKg?: string | null;
    location: RefName | null;
    rollCode: string | null;
  }[];
  qty?: string;
  unitCostEgp?: string;
}
interface Draft {
  id: string;
  status: 'DRAFT' | 'POSTED';
  docNo: string | null;
  warehouse: RefName & { liveFrom: string | null };
  createdAt: string;
  postedAt: string | null;
  totals: {
    items: number;
    lines: number;
    rolls: number;
    totalLength: string;
    totalQty: string;
    pendingRolls?: number;
    pendingKg?: string;
  };
  byItem: { item: ItemRef; rolls: number; totalLength: string; qty: string }[];
  lines: DraftLine[];
}
interface DraftSummary {
  id: string;
  status: 'DRAFT' | 'POSTED';
  docNo: string | null;
  createdAt: string;
  postedAt: string | null;
  totals: Draft['totals'];
}

/** الرصيد الافتتاحي: warehouse → template → upload → errors or draft with totals → approve and post. */
export function OpeningBalanceRoute() {
  const qc = useQueryClient();
  const lang = useLang();
  const f = useUrlFilters();
  const name = useName();
  const refName = useRefName();
  const warehouseId = f.get('warehouseId');
  const file = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<UploadError[] | null>(null);
  const [confirmPost, setConfirmPost] = useState(false);
  const [removal, setRemoval] = useState<{ line: string; roll?: string } | null>(null);
  const canPost = usePermission(
    'stock.opening_balance.post',
    warehouseId ? { warehouseId } : undefined,
  );
  const canLabels = usePermission('labels.print', warehouseId ? { warehouseId } : undefined);

  const drafts = useQuery({
    queryKey: ['stk', 'ob-list', warehouseId],
    queryFn: () => api<DraftSummary[]>(`/opening-balance?warehouseId=${warehouseId}`),
    enabled: !!warehouseId,
  });
  const current = (drafts.data ?? []).find((d) => d.status === 'DRAFT') ?? (drafts.data ?? [])[0];
  const draft = useQuery({
    queryKey: ['stk', 'ob', current?.id],
    queryFn: () => api<Draft>(`/opening-balance/${current!.id}`),
    enabled: !!current,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['stk'] });

  const upload = useMutation({
    mutationFn: (f: File) =>
      uploadFile<{ accepted: boolean; errors?: UploadError[]; rowsAdded?: number }>(
        `/opening-balance/upload?warehouseId=${warehouseId}`,
        f,
      ),
    onSuccess: async (r) => {
      if (r.accepted) {
        setErrors(null);
        notifyOk(t().accepted(formatNumber(r.rowsAdded ?? 0)));
        await refresh();
      } else setErrors(r.errors ?? []);
    },
  });
  const remove = useMutation({
    mutationFn: ({ line, roll }: { line: string; roll?: string }) =>
      api(`/opening-balance/${current!.id}/lines/${line}${roll ? `/rolls/${roll}` : ''}`, {
        method: 'DELETE',
      }),
    onSuccess: refresh,
  });
  const post = useMutation({
    mutationFn: () => api(`/opening-balance/${current!.id}/post`, { method: 'POST' }),
    onSuccess: async () => {
      await refresh();
      await qc.invalidateQueries({ queryKey: ['md'] });
    },
  });
  const [live, setLive] = useState('');
  const warehouse = useWarehouse(warehouseId);
  const liveFrom = warehouse?.liveFrom;
  const setLiveFrom = useMutation({
    mutationFn: (v: string | null) =>
      api(`/warehouses/${warehouseId}/live-from`, {
        method: 'PATCH',
        json: { liveFrom: v ? new Date(`${v}T00:00:00`).toISOString() : null },
      }),
    onSuccess: async () => {
      notifyOk(S.md.saved);
      await qc.invalidateQueries();
    },
  });
  const d = draft.data;
  const isDraft = d?.status === 'DRAFT';
  const errCols: Col<UploadError>[] = [
    { id: 'sheet', header: t().sheet, cell: (e) => e.sheet },
    {
      id: 'row',
      header: t().row,
      num: true,
      sortValue: (e) => e.row,
      cell: (e) => formatNumber(e.row),
    },
    { id: 'col', header: t().column, cell: (e) => (lang === 'en' ? e.columnEn : e.columnAr) },
    { id: 'msg', header: t().problem, cell: (e) => (lang === 'en' ? e.messageEn : e.messageAr) },
  ];
  const lineCols: Col<DraftLine>[] = [
    {
      id: 'item',
      header: S.stk.cols.item,
      cell: (l) => (
        <ItemCell
          name={refName(l.item)}
          code={l.item.code}
          hex={l.item.colorHex ?? '#8a93a3'}
          kind={itemKind(l.item.category.code)}
        />
      ),
    },
    { id: 'kind', header: S.stk.cols.type, cell: (l) => t().lineKind[l.kind] },
    { id: 'loc', header: S.stk.cols.location, cell: (l) => (l.location ? name(l.location) : '') },
    {
      id: 'n',
      header: l_n(),
      num: true,
      cell: (l) => (l.kind === 'ROLL' ? formatNumber(l.rollCount ?? 0) : formatQty(l.qty ?? 0)),
    },
    {
      id: 'len',
      header: S.stk.ob.totalLength,
      num: true,
      cell: (l) => (l.kind === 'ROLL' ? formatQty(l.totalLength ?? 0) : ''),
    },
    ...(d?.lines.some((l) => l.unitCostEgp != null)
      ? [
          {
            id: 'cost',
            header: t().cost,
            num: true,
            cell: (l: DraftLine) => (l.unitCostEgp != null ? formatEgp(Number(l.unitCostEgp)) : ''),
          } as Col<DraftLine>,
        ]
      : []),
    {
      id: 'x',
      header: '',
      cell: (l) =>
        isDraft && (
          <button
            type="button"
            className="ds-btn sm ghost"
            onClick={(e) => {
              e.stopPropagation();
              setRemoval({ line: l.id });
            }}
          >
            {t().removeLine}
          </button>
        ),
    },
  ];
  return (
    <>
      <PageHeader title={S.stk.pages.opening[0]} subtitle={S.stk.pages.opening[1]} />
      <section className="ds-panel">
        <div className="ds-two">
          <WarehousePicker
            label={t().pickWarehouse}
            placeholder=""
            // Customers' fabric has no opening balance, it is received in their name; its start date is set here.
            kind={canPost ? [...KINDS, 'CUSTOMER_MATERIAL'] : KINDS}
            value={warehouseId}
            onChange={(id) => {
              f.set('warehouseId', id);
              setErrors(null);
              setLive('');
            }}
          />
          {warehouse?.kind !== 'CUSTOMER_MATERIAL' && (
            <div className="ds-row" style={{ alignItems: 'flex-end' }}>
              <button
                type="button"
                className="ds-btn"
                disabled={!warehouseId}
                onClick={async () =>
                  openBlob(
                    await fetchBlob(`/opening-balance/template?warehouseId=${warehouseId}`),
                    'opening-balance-template.xlsx',
                  )
                }
              >
                {t().template}
              </button>
              <input
                ref={file}
                type="file"
                hidden
                accept=".xlsx"
                onChange={(e) => {
                  const x = e.target.files?.[0];
                  if (x) upload.mutate(x);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="ds-btn primary"
                disabled={!warehouseId || upload.isPending}
                onClick={() => file.current?.click()}
              >
                {t().upload}
              </button>
            </div>
          )}
        </div>
        {canPost && warehouseId && (
          <div className="ds-row" style={{ marginTop: 12, alignItems: 'flex-end' }}>
            <Field label={t().liveFrom} hint={t().liveFromHint}>
              <input
                className="ds-input"
                type="date"
                dir="ltr"
                value={live || (liveFrom ? new Date(liveFrom).toLocaleDateString('en-CA') : '')}
                onChange={(e) => setLive(e.target.value)}
              />
            </Field>
            <button
              type="button"
              className="ds-btn"
              disabled={!live || setLiveFrom.isPending}
              onClick={() => setLiveFrom.mutate(live)}
            >
              {t().setLive}
            </button>
            <button
              type="button"
              className="ds-btn ghost"
              disabled={setLiveFrom.isPending}
              onClick={() => {
                setLive('');
                setLiveFrom.mutate(null);
              }}
            >
              {t().clearLive}
            </button>
            <span className="ds-muted">{liveFrom ? formatDate(liveFrom) : t().notLive}</span>
          </div>
        )}
      </section>
      {errors && (
        <section className="ds-sec">
          <div className="ds-sech">
            <h2 className="ds-warnline">{t().errorsTitle}</h2>
          </div>
          <DataTable
            columns={errCols}
            rows={errors}
            rowKey={(e) => `${e.sheet}-${e.row}-${e.column}`}
          />
        </section>
      )}
      {warehouseId && (
        <section className="ds-sec">
          <div className="ds-sech">
            <h2>
              {t().draft}{' '}
              {d && (
                <StatusChip
                  tone={d.status === 'POSTED' ? 'ok' : 'tape'}
                  label={t().status[d.status]}
                />
              )}
            </h2>
            <div className="ds-row">
              {d?.status === 'POSTED' && d.docNo && (
                <b>
                  {t().posted} <Ltr>{d.docNo}</Ltr>
                </b>
              )}
              {d?.status === 'POSTED' && canLabels && (
                <button
                  type="button"
                  className="ds-btn"
                  onClick={async () => openBlob(await fetchBlob(`/labels/document/${d.id}`))}
                >
                  {t().printLabels}
                </button>
              )}
              {isDraft && canPost && (
                <button
                  type="button"
                  className="ds-btn primary"
                  disabled={post.isPending || d!.lines.length === 0}
                  onClick={() => setConfirmPost(true)}
                >
                  {t().post}
                </button>
              )}
            </div>
          </div>
          {!d && !drafts.isLoading && <p className="ds-muted">{t().noDraft}</p>}
          {d && (
            <>
              <KpiRow>
                <KpiCard label={t().items} value={formatNumber(d.totals.items)} />
                <KpiCard label={t().rolls} value={formatNumber(d.totals.rolls)} />
                <KpiCard label={t().totalLength} value={formatQty(d.totals.totalLength)} />
                <KpiCard label={t().totalQty} value={formatQty(d.totals.totalQty)} />
                {!!d.totals.pendingRolls && (
                  <KpiCard
                    label={S.cyc.kg.onlyPending}
                    value={`${formatNumber(d.totals.pendingRolls)} · ${formatQty(d.totals.pendingKg ?? 0)} ${S.cyc.kg.kg}`}
                  />
                )}
              </KpiRow>
              <DataTable columns={lineCols} rows={d.lines} rowKey={(l) => l.id} />
              {isDraft &&
                d.lines
                  .filter((l) => l.kind === 'ROLL')
                  .map((l) => (
                    <details key={l.id} style={{ marginTop: 8 }}>
                      <summary>
                        {refName(l.item)} · {S.stk.cols.rolls} {formatNumber(l.rollCount ?? 0)}
                      </summary>
                      <div className="ds-tbl">
                        <table>
                          <thead>
                            <tr>
                              <th>{t().lot}</th>
                              <th className="num">{S.stk.cols.remaining}</th>
                              <th>{S.stk.cols.location}</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {(l.rolls ?? []).map((r) => (
                              <tr key={r.id}>
                                <td>{r.lot ? <Ltr>{r.lot}</Ltr> : ''}</td>
                                <td className="num">
                                  {r.actualLength
                                    ? formatQty(r.actualLength)
                                    : `${formatQty(r.weightKg ?? 0)} ${S.cyc.kg.kg} · ${S.cyc.kg.pending}`}
                                </td>
                                <td>{r.location ? name(r.location as Named) : ''}</td>
                                <td>
                                  <button
                                    type="button"
                                    className="ds-btn sm ghost"
                                    onClick={() => setRemoval({ line: l.id, roll: r.id })}
                                  >
                                    {t().removeRoll}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  ))}
            </>
          )}
        </section>
      )}
      <ConfirmDialog
        open={confirmPost}
        onClose={() => setConfirmPost(false)}
        title={t().confirmPostTitle}
        message={t().confirmPostText}
        confirmLabel={t().confirmPost}
        danger={false}
        onConfirm={() => post.mutate()}
      />
      <ConfirmDialog
        open={!!removal}
        onClose={() => setRemoval(null)}
        title={removal?.roll ? t().removeRoll : t().removeLine}
        confirmLabel={t().confirmRemove}
        onConfirm={() => {
          if (removal) remove.mutate(removal);
        }}
      />
    </>
  );
}
const l_n = () => `${S.stk.cols.rolls} / ${S.stk.cols.balance}`;
