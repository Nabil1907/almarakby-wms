import { IconX } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { PaperDrawer, seriesNo, useFabricRefresh, usePaperCols } from '../components/fabric-paper';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { Field, FormPage } from '../components/form-page';
import { ItemCell } from '../components/item-cell';
import { PageHeader } from '../components/page-header';
import { WarehousePicker } from '../components/pickers';
import { QtyInput } from '../components/qty-input';
import { S } from '../i18n';
import { createPaper, paperTotal, usePapers, type Paper } from '../lib/fabric';
import { useSeries, useSeriesList } from '../lib/finished';
import { formatQty } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useTree } from '../lib/master-data';
import { useItemName, useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { itemKind } from '../lib/stock';
import { MATERIAL_KINDS, useWarehouse } from '../lib/warehouses';

const t = S.fab;
const m = S.fab.m;

/** رجوع من القص: the leftovers that came back, each against the series it was cut for. */
export function CuttingReturnsRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = usePapers('cutting-returns', {
    factoryId: f.get('factoryId'),
  });
  const cols: Col<Paper>[] = usePaperCols<Paper>('CUTTING_RETURN', [
    {
      id: 'series',
      header: m.series,
      cell: (r) => (r.series ? <Ltr>{seriesNo(r.series)}</Ltr> : '—'),
    },
    {
      id: 'total',
      header: m.total,
      num: true,
      cell: (r) => paperTotal(r),
    },
  ]);
  return (
    <>
      <PageHeader
        title={t.pages.cuttingReturns[0]}
        subtitle={t.pages.cuttingReturns[1]}
        actions={
          <button
            type="button"
            className="ds-btn primary"
            onClick={() => navigate('/fabric/cutting-returns/new')}
          >
            {m.newCuttingReturn}
          </button>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'factoryId',
            label: m.factory,
            options: (tree?.factories ?? []).map((x) => ({ value: x.id, label: name(x) })),
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => setOpen(r.id)}
      />
      {open && (
        <PaperDrawer<Paper>
          path="cutting-returns"
          type="CUTTING_RETURN"
          id={open}
          onClose={() => setOpen(null)}
          pdfKey="fabric.return_from_cutting"
          reverseKey="fabric.return_from_cutting"
          facts={(d) =>
            d.series ? [{ label: m.series, value: <Ltr>{seriesNo(d.series)}</Ltr> }] : []
          }
        />
      )}
    </>
  );
}

interface Piece {
  lot: string;
  length: string;
}
const NO_PIECES: Piece[] = [];

export function CuttingReturnNewRoute() {
  const [from] = useSearchParams();
  const navigate = useNavigate();
  const name = useName();
  const itemName = useItemName();
  const refresh = useFabricRefresh();
  const [warehouseId, setWarehouseId] = useState('');
  const [seriesId, setSeriesId] = useState(from.get('seriesId') ?? '');
  const [notes, setNotes] = useState('');
  /** Pieces per item (one unlabelled "piece" for an item counted by quantity). */
  const [pieces, setPieces] = useState<Record<string, Piece[]>>({});
  const warehouse = useWarehouse(warehouseId);
  const { data: rows } = useSeriesList({ status: 'open' });
  const series = (rows ?? []).filter((s) => !warehouse || s.factoryId === warehouse.factoryId);
  const picked = series.find((s) => s.id === seriesId);
  const { data: detail } = useSeries(picked?.id);
  const floor = (detail?.fabric ?? []).filter((x) => Number(x.outstanding) > 0);
  const of = (itemId: string) => pieces[itemId] ?? NO_PIECES;
  const sum = (itemId: string) => of(itemId).reduce((s, p) => s + Number(p.length || 0), 0);
  const filled = (itemId: string) => of(itemId).filter((p) => Number(p.length) > 0);
  const over = floor.some((x) => sum(x.itemId) > Number(x.outstanding) + 0.0005);
  const wrong = floor.some((x) => of(x.itemId).some((p) => Number.isNaN(Number(p.length))));
  const lines = floor.filter((x) => filled(x.itemId).length > 0);
  const save = useMutation({
    mutationFn: () =>
      createPaper<Paper>('cutting-returns', {
        factoryId: warehouse!.factoryId,
        warehouseId,
        seriesId,
        notes,
        lines: lines.map((x) =>
          x.item?.base.category.trackingMode === 'QUANTITY'
            ? { itemId: x.itemId, qty: String(sum(x.itemId)) }
            : {
                itemId: x.itemId,
                rolls: filled(x.itemId).map((p) => ({ lot: p.lot, actualLength: p.length })),
              },
        ),
      }),
    onSuccess: async (doc) => {
      notifyOk(`${doc.docNo}: ${m.saved}`);
      await refresh();
      navigate('/fabric/cutting-returns');
    },
  });
  return (
    <>
      <PageHeader title={t.pages.cuttingReturnNew[0]} subtitle={t.pages.cuttingReturnNew[1]} />
      <FormPage
        header={
          <div className="ds-three">
            <Field label={m.series}>
              <select
                className="ds-input"
                value={picked ? seriesId : ''}
                onChange={(e) => {
                  setSeriesId(e.target.value);
                  setPieces({});
                }}
              >
                <option value="" />
                {series.map((s) => (
                  <option key={s.id} value={s.id}>
                    {[s.displayNo, name(s.customer)].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </Field>
            <WarehousePicker
              label={m.warehouse}
              kind={MATERIAL_KINDS}
              value={warehouseId}
              onChange={setWarehouseId}
            />
            <Field label={`${m.notes} (${m.optional})`}>
              <input
                className="ds-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </div>
        }
        lines={
          !picked ? (
            <p className="ds-muted">{m.pickSeries}</p>
          ) : detail && floor.length === 0 ? (
            <p className="ds-muted">{m.floorEmpty}</p>
          ) : (
            floor.map((x) => {
              const unit = name(x.item?.base.stockUnit);
              const byQty = x.item?.base.category.trackingMode === 'QUANTITY';
              const list = of(x.itemId).length > 0 ? of(x.itemId) : [{ lot: '', length: '' }];
              const set = (next: Piece[]) => setPieces({ ...pieces, [x.itemId]: next });
              const patch = (i: number, p: Partial<Piece>) =>
                set(list.map((q, n) => (n === i ? { ...q, ...p } : q)));
              return (
                <div className="ds-fline" key={x.itemId} style={{ marginTop: 10 }}>
                  <div className="ds-flh">
                    {x.item && (
                      <ItemCell
                        name={itemName(x.item)}
                        code={x.item.code}
                        owner={ownerLabel(x.item)}
                        hex={x.item.colorHex ?? '#8a93a3'}
                        kind={itemKind(x.item.base.category.code)}
                      />
                    )}
                    <span className={sum(x.itemId) > Number(x.outstanding) ? 'ds-neg' : 'ds-muted'}>
                      {m.onFloor}: {formatQty(x.outstanding)} {unit}
                    </span>
                  </div>
                  {list.map((p, i) => (
                    <div className="ds-row" key={i} style={{ marginTop: 6, alignItems: 'end' }}>
                      <QtyInput
                        label={byQty ? m.total : m.pieceLength}
                        unit={unit}
                        value={p.length}
                        onChange={(length) => patch(i, { length })}
                      />
                      {!byQty && (
                        <>
                          <Field label={`${m.lot} (${m.optional})`}>
                            <input
                              className="ds-input"
                              dir="ltr"
                              value={p.lot}
                              onChange={(e) => patch(i, { lot: e.target.value })}
                            />
                          </Field>
                          {list.length > 1 && (
                            <button
                              type="button"
                              className="ds-x"
                              aria-label={S.common.remove}
                              onClick={() => set(list.filter((_, n) => n !== i))}
                            >
                              <IconX size={16} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                  {!byQty && (
                    <button
                      type="button"
                      className="ds-btn ghost sm"
                      style={{ marginTop: 6 }}
                      onClick={() => set([...list, { lot: list[list.length - 1].lot, length: '' }])}
                    >
                      {m.addPiece}
                    </button>
                  )}
                </div>
              );
            })
          )
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !warehouse || lines.length === 0 || over || wrong}
              onClick={() => save.mutate()}
            >
              {m.save}
            </button>
            <button
              type="button"
              className="ds-btn"
              onClick={() => navigate('/fabric/cutting-returns')}
            >
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
