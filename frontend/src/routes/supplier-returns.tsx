import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataTable, type Col } from '../components/data-table';
import { PaperDrawer, useFabricRefresh, usePaperCols } from '../components/fabric-paper';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { Field, FormPage } from '../components/form-page';
import { PageHeader } from '../components/page-header';
import { PartyPicker, WarehousePicker } from '../components/pickers';
import { StockLines, linesReady, linesToDto, type StockLine } from '../components/stock-lines';
import { S } from '../i18n';
import {
  RETURN_REASONS,
  createPaper,
  paperTotal,
  usePapers,
  type SupplierReturn,
} from '../lib/fabric';
import { formatNumber } from '../lib/format';
import { useOpenDoc } from '../lib/open-doc';
import { useTree } from '../lib/master-data';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { useStatusMap } from '../lib/statuses';
import { useWarehouse } from '../lib/warehouses';

const t = S.fab;
const m = S.fab.m;

/** مرتجعات الموردين: fabric going back to a supplier, with approval and the printed paper. */
export function SupplierReturnsRoute() {
  const f = useUrlFilters();
  const navigate = useNavigate();
  const name = useName();
  const status = useStatusMap();
  const { data: tree } = useTree('true');
  const [open, setOpen] = useOpenDoc();
  const { data, isLoading, error } = usePapers<SupplierReturn>('supplier-returns', {
    status: f.get('status'),
    factoryId: f.get('factoryId'),
  });
  const cols: Col<SupplierReturn>[] = usePaperCols<SupplierReturn>('SUPPLIER_RETURN', [
    { id: 'supplier', header: m.supplier, cell: (r) => name(r.supplier) },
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
        title={t.pages.supplierReturns[0]}
        subtitle={t.pages.supplierReturns[1]}
        actions={
          <button
            type="button"
            className="ds-btn primary"
            onClick={() => navigate('/fabric/supplier-returns/new')}
          >
            {m.newReturn}
          </button>
        }
      />
      <FilterToolbar
        searchKey={null}
        filters={[
          {
            key: 'status',
            label: S.ds.cols.status,
            options: ['PENDING_APPROVAL', 'POSTED', 'CANCELLED'].map((s) => ({
              value: s,
              label: status('SUPPLIER_RETURN', s).label,
            })),
          },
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
        <PaperDrawer<SupplierReturn>
          path="supplier-returns"
          type="SUPPLIER_RETURN"
          id={open}
          onClose={() => setOpen(null)}
          approveKey="supplier_returns.approve"
          pdfKey="supplier_returns.create"
          facts={(d) => [{ label: m.supplier, value: name(d.supplier) }]}
        />
      )}
    </>
  );
}

const COMPANY = ['none'];

export function SupplierReturnNewRoute() {
  const navigate = useNavigate();
  const refresh = useFabricRefresh();
  const [warehouseId, setWarehouseId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockLine[]>([]);
  const warehouse = useWarehouse(warehouseId);
  const save = useMutation({
    mutationFn: () =>
      createPaper<SupplierReturn>('supplier-returns', {
        factoryId: warehouse!.factoryId,
        warehouseId,
        supplierId,
        notes,
        lines: linesToDto(lines),
      }),
    onSuccess: async (doc) => {
      notifyOk(`${doc.docNo}: ${doc.status === 'PENDING_APPROVAL' ? m.sentForApproval : m.saved}`);
      await refresh();
      navigate('/fabric/supplier-returns');
    },
  });
  return (
    <>
      <PageHeader title={t.pages.supplierReturnNew[0]} subtitle={t.pages.supplierReturnNew[1]} />
      <FormPage
        header={
          <div className="ds-three">
            <WarehousePicker
              label={m.warehouse}
              kind={['FABRIC', 'LINING', 'ACCESSORY']}
              value={warehouseId}
              onChange={(id) => {
                setWarehouseId(id);
                setLines(lines.map((l) => ({ ...l, rolls: [] })));
              }}
            />
            <PartyPicker
              type="supplier"
              label={m.supplier}
              value={supplierId}
              onChange={setSupplierId}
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
          <StockLines
            lines={lines}
            onChange={setLines}
            warehouseId={warehouseId}
            warehouseKind={warehouse?.kind}
            owners={COMPANY}
            extra={(l, patch) => (
              <Field label={m.reason}>
                <select
                  className="ds-input"
                  value={l.reason ?? ''}
                  onChange={(e) => patch({ reason: e.target.value })}
                >
                  <option value="" />
                  {RETURN_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {t.returnReason[r]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          />
        }
        summary={
          <span>
            {m.rolls}: {formatNumber(lines.reduce((n, l) => n + l.rolls.length, 0))}
          </span>
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={
                save.isPending ||
                !warehouse ||
                !supplierId ||
                !linesReady(lines) ||
                lines.some((l) => !l.reason)
              }
              onClick={() => save.mutate()}
            >
              {m.save}
            </button>
            <button
              type="button"
              className="ds-btn"
              onClick={() => navigate('/fabric/supplier-returns')}
            >
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
