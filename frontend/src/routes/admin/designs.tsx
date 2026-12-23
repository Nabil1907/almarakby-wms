import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable, type Col } from '../../components/data-table';
import { Ltr } from '../../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../../components/filter-toolbar';
import { TextField } from '../../components/form-fields';
import { PageHeader } from '../../components/page-header';
import { PartyPicker } from '../../components/pickers';
import { SideDrawer } from '../../components/side-drawer';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { designNo, useDesigns, type DesignRow } from '../../lib/fabric';
import { formatNumber } from '../../lib/format';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';

const t = S.fab;
const m = S.fab.m;

/** سجل التصميمات: the supplier's design number and the serial we write in our fabric codes. */
export function DesignsRoute() {
  const f = useUrlFilters();
  const name = useName();
  const [open, setOpen] = useState<DesignRow | null>(null);
  const [adding, setAdding] = useState(false);
  const { data, isLoading, error } = useDesigns({ q: f.get('q'), pageSize: 200 });
  const cols: Col<DesignRow>[] = [
    {
      id: 'no',
      header: m.ourNo,
      sortValue: (d) => d.serialNo,
      cell: (d) => (
        <b>
          <Ltr>{designNo(d.serialNo)}</Ltr>
        </b>
      ),
    },
    {
      id: 'sup',
      header: m.supplierNo,
      sortValue: (d) => d.supplierDesignNo,
      cell: (d) => <Ltr>{d.supplierDesignNo}</Ltr>,
    },
    { id: 'supplier', header: m.supplier, cell: (d) => name(d.supplier) || '—' },
    {
      id: 'mpk',
      header: m.metersPerKg,
      num: true,
      cell: (d) => (d.metersPerKg ? Number(d.metersPerKg) : '—'),
    },
    { id: 'used', header: m.usedBy, num: true, cell: (d) => formatNumber(d.itemsUsing) },
  ];
  return (
    <>
      <PageHeader
        title={t.pages.designs[0]}
        subtitle={t.pages.designs[1]}
        actions={
          <button type="button" className="ds-btn primary" onClick={() => setAdding(true)}>
            {m.addDesign}
          </button>
        }
      />
      <FilterToolbar searchPlaceholder={m.searchDesign} />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(d) => d.id}
        loading={isLoading}
        error={error}
        onOpen={setOpen}
      />
      {open && <EditDesign design={open} onClose={() => setOpen(null)} />}
      {adding && <NewDesign onClose={() => setAdding(false)} />}
    </>
  );
}

function NewDesign({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [supplierDesignNo, setNo] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const save = useMutation({
    // A number that is already registered answers with the serial it has.
    mutationFn: () =>
      api<DesignRow>('/designs/resolve', {
        method: 'POST',
        json: { supplierDesignNo, supplierId: supplierId || undefined },
      }),
    onSuccess: async (d) => {
      notifyOk(m.designSaved(designNo(d.serialNo)));
      await qc.invalidateQueries({ queryKey: ['designs'] });
      onClose();
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={m.addDesign}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={save.isPending || !supplierDesignNo.trim()}
          onClick={() => save.mutate()}
        >
          {m.save}
        </button>
      }
    >
      <TextField label={m.supplierNo} value={supplierDesignNo} ltr onChange={setNo} />
      <PartyPicker
        type="supplier"
        label={`${m.supplier} (${m.optional})`}
        value={supplierId}
        onChange={setSupplierId}
      />
    </SideDrawer>
  );
}

function EditDesign({ design, onClose }: { design: DesignRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [metersPerKg, setMpk] = useState(design.metersPerKg ? String(+design.metersPerKg) : '');
  const [notes, setNotes] = useState(design.notes ?? '');
  const save = useMutation({
    mutationFn: () =>
      api<{ lengthsFilled?: number }>(`/designs/${design.id}`, {
        method: 'PATCH',
        json: { metersPerKg: metersPerKg.trim() || null, notes },
      }),
    onSuccess: async ({ lengthsFilled }) => {
      notifyOk(lengthsFilled ? S.cyc.kg.filled(formatNumber(lengthsFilled)) : m.saved);
      await qc.invalidateQueries({ queryKey: ['designs'] });
      if (lengthsFilled) await qc.invalidateQueries({ queryKey: ['stk'] });
      onClose();
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={designNo(design.serialNo)}
      subtitle={design.supplierDesignNo}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {m.save}
        </button>
      }
    >
      <TextField label={m.metersPerKg} value={metersPerKg} ltr onChange={setMpk} />
      <TextField label={m.notes} value={notes} onChange={setNotes} />
    </SideDrawer>
  );
}
