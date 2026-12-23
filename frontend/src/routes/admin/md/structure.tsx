import { IconLock } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../../../components/confirm-dialog';
import { Ltr } from '../../../components/doc-no';
import { EmptyState } from '../../../components/empty-state';
import { SelectField, TextField } from '../../../components/form-fields';
import { PageHeader } from '../../../components/page-header';
import { SideDrawer } from '../../../components/side-drawer';
import { StatusChip } from '../../../components/status-chip';
import { S } from '../../../i18n';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-store';
import {
  MD_KEY,
  kindLabel,
  kindTone,
  useTree,
  useUsed,
  type TreeFactory,
  type TreeLocation,
  type TreeWarehouse,
} from '../../../lib/master-data';
import { NameFields } from '../../../components/name-fields';
import { initNames, nameBody, namesOk, useName, type NamePair } from '../../../lib/name';
import { notifyOk } from '../../../lib/notify';
import { SCOPES_QUERY_KEY, usePermission } from '../../../lib/permissions';

const t = S.md;
const kindOptions = () =>
  ['FABRIC', 'ACCESSORY', 'WIP', 'FINISHED', 'SHOWROOM', 'CUSTOMER_MATERIAL'].map((k) => ({
    value: k,
    label: kindLabel(k),
  }));

type Sel =
  | { kind: 'factory'; factory: TreeFactory }
  | { kind: 'warehouse'; warehouse: TreeWarehouse }
  | { kind: 'location'; location: TreeLocation; warehouse: TreeWarehouse }
  | { kind: 'new-factory' }
  | { kind: 'new-warehouse'; factory: TreeFactory }
  | { kind: 'new-location'; warehouse: TreeWarehouse };

const Lock = ({ why }: { why: string }) => (
  <IconLock size={14} aria-label={why} role="img" style={{ marginInlineStart: 6 }}>
    <title>{why}</title>
  </IconLock>
);

/** المصانع والمخازن: a tree, a drawer per node. */
export function StructureRoute() {
  const { data, isLoading } = useTree('all');
  const [sel, setSel] = useState<Sel | null>(null);
  const isSuper = !!useAuth().user?.isSuperAdmin;
  return (
    <>
      <PageHeader
        title={S.ds.admin.structure[0]}
        subtitle={S.ds.admin.structure[1]}
        actions={
          isSuper ? (
            <button className="ds-btn primary" onClick={() => setSel({ kind: 'new-factory' })}>
              {t.structure.addFactory}
            </button>
          ) : undefined
        }
      />
      {isLoading && <div className="ds-skel" style={{ height: 160 }} />}
      {data?.factories.length === 0 && <EmptyState>{t.nothing}</EmptyState>}
      {data?.factories.map((f) => (
        <FactoryNode key={f.id} f={f} onSelect={setSel} />
      ))}
      <StructureDrawer sel={sel} onClose={() => setSel(null)} />
    </>
  );
}

function FactoryNode({ f, onSelect }: { f: TreeFactory; onSelect: (s: Sel) => void }) {
  const name = useName();
  const canWh = usePermission('warehouses.manage', { factoryId: f.id });
  return (
    <section className="ds-panel" style={{ marginBottom: 14 }}>
      <div className="ds-sech">
        <h2>
          <button
            type="button"
            className="ds-btn ghost"
            onClick={() => onSelect({ kind: 'factory', factory: f })}
          >
            <Ltr>{f.code}</Ltr> · {name(f)}{' '}
            {!f.isActive && <StatusChip tone="muted" label={t.inactive} />}
          </button>
        </h2>
        {canWh && f.isActive && (
          <button
            type="button"
            className="ds-btn sm"
            onClick={() => onSelect({ kind: 'new-warehouse', factory: f })}
          >
            {t.structure.addWarehouse}
          </button>
        )}
      </div>
      {f.warehouses.map((w) => (
        <div key={w.id} style={{ marginInlineStart: 18, marginBottom: 12 }}>
          <div className="ds-row">
            <button
              type="button"
              className="ds-btn ghost"
              onClick={() => onSelect({ kind: 'warehouse', warehouse: w })}
            >
              <Ltr>{w.code}</Ltr> · {name(w)}
            </button>
            <StatusChip tone={kindTone(w.kind)} label={kindLabel(w.kind)} />
            {w.isDamaged && <StatusChip tone="warn" label={S.cyc.damagedShort} />}
            {!w.isActive && <StatusChip tone="muted" label={t.inactive} />}
            {w.isActive && (
              <button
                type="button"
                className="ds-btn sm ghost"
                onClick={() => onSelect({ kind: 'new-location', warehouse: w })}
              >
                {t.structure.addLocation}
              </button>
            )}
          </div>
          <div className="ds-row" style={{ marginInlineStart: 18, flexWrap: 'wrap' }}>
            {w.locations.map((l) => (
              <button
                key={l.id}
                type="button"
                className="ds-chipbtn"
                style={l.isActive ? undefined : { opacity: 0.5, textDecoration: 'line-through' }}
                onClick={() => onSelect({ kind: 'location', location: l, warehouse: w })}
              >
                {name(l)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function StructureDrawer({ sel, onClose }: { sel: Sel | null; onClose: () => void }) {
  if (!sel) return null;
  if (sel.kind === 'factory' || sel.kind === 'new-factory')
    return <FactoryForm sel={sel} onClose={onClose} />;
  if (sel.kind === 'warehouse' || sel.kind === 'new-warehouse')
    return <WarehouseForm sel={sel} onClose={onClose} />;
  return <LocationForm sel={sel} onClose={onClose} />;
}

function useSave(onClose: () => void) {
  const qc = useQueryClient();
  return (fn: () => Promise<unknown>) => ({
    mutationFn: fn,
    onSuccess: async () => {
      // The factory and warehouse pickers (users, filters) read the scopes, not the tree.
      await Promise.all(
        [MD_KEY, SCOPES_QUERY_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
      notifyOk(t.saved);
      onClose();
    },
  });
}

function FactoryForm({
  sel,
  onClose,
}: {
  sel: Extract<Sel, { kind: 'factory' | 'new-factory' }>;
  onClose: () => void;
}) {
  const f = sel.kind === 'factory' ? sel.factory : null;
  const [code, setCode] = useState('');
  const name = useName();
  const [names, setNames] = useState<NamePair>(initNames(f));
  const [addressAr, setAddress] = useState(f?.addressAr ?? '');
  const [phone, setPhone] = useState(f?.phone ?? '');
  const [header, setHeader] = useState(f?.printHeaderAr ?? '');
  const [seriesPrefix, setSeriesPrefix] = useState(f?.seriesPrefix ?? '');
  const [seriesNextNo, setSeriesNextNo] = useState(String(f?.seriesNextNo ?? 1));
  const [confirm, setConfirm] = useState(false);
  const canEdit = usePermission('warehouses.manage', f ? { factoryId: f.id } : undefined) || !f;
  const wrap = useSave(onClose);
  const body = {
    ...nameBody(names),
    addressAr,
    phone,
    printHeaderAr: header,
    seriesPrefix,
    seriesNextNo: Number(seriesNextNo) || 1,
  };
  const save = useMutation(
    wrap(() =>
      f
        ? api(`/factories/${f.id}`, { method: 'PATCH', json: body })
        : api('/factories', { method: 'POST', json: { code, ...body } }),
    ),
  );
  const toggle = useMutation(
    wrap(() =>
      api(`/factories/${f!.id}/${f!.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }),
    ),
  );
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={f ? name(f) : t.structure.factoryNew}
      chip={f && !f.isActive ? <StatusChip tone="muted" label={t.inactive} /> : undefined}
      footer={
        canEdit && (
          <>
            {f && (
              <button
                type="button"
                className="ds-btn ghost"
                onClick={() => (f.isActive ? setConfirm(true) : toggle.mutate())}
              >
                {f.isActive ? t.deactivate : t.activate}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !namesOk(names) || (!f && !code)}
              onClick={() => save.mutate()}
            >
              {t.save}
            </button>
          </>
        )
      }
    >
      {!f && (
        <TextField
          label={t.code}
          value={code}
          ltr
          onChange={(v) => setCode(v.toUpperCase())}
          hint="F3"
        />
      )}
      {f && <TextField label={t.code} value={f.code} ltr disabled onChange={() => undefined} />}
      <NameFields value={names} onChange={setNames} />
      <TextField label={t.structure.address} value={addressAr} onChange={setAddress} />
      <TextField label={t.phone} value={phone} ltr onChange={setPhone} />
      <TextField label={t.structure.printHeader} value={header} onChange={setHeader} />
      <TextField
        label={t.structure.seriesPrefix}
        value={seriesPrefix}
        ltr
        onChange={(v) => setSeriesPrefix(v.toUpperCase())}
        hint="S"
      />
      <TextField
        label={t.structure.seriesNextNo}
        value={seriesNextNo}
        ltr
        type="number"
        min={1}
        onChange={setSeriesNextNo}
      />
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t.structure.deactivateFactory}
        message={t.structure.confirmDeactivate}
        confirmLabel={t.structure.deactivateFactory}
        onConfirm={() => toggle.mutate()}
      />
    </SideDrawer>
  );
}

function WarehouseForm({
  sel,
  onClose,
}: {
  sel: Extract<Sel, { kind: 'warehouse' | 'new-warehouse' }>;
  onClose: () => void;
}) {
  const w = sel.kind === 'warehouse' ? sel.warehouse : null;
  const factoryId = w ? w.factoryId : (sel as { factory: TreeFactory }).factory.id;
  const locked = useUsed('warehouse', w?.id);
  const [code, setCode] = useState('');
  const name = useName();
  const [names, setNames] = useState<NamePair>(initNames(w));
  const [kind, setKind] = useState(w?.kind ?? 'FABRIC');
  const [isDamaged, setDamaged] = useState(!!w?.isDamaged);
  const [confirm, setConfirm] = useState(false);
  const canEdit = usePermission('warehouses.manage', { factoryId });
  const wrap = useSave(onClose);
  const save = useMutation(
    wrap(() =>
      w
        ? api(`/warehouses/${w.id}`, {
            method: 'PATCH',
            json: { ...nameBody(names), ...(kind !== w.kind ? { kind } : {}), isDamaged },
          })
        : api('/warehouses', {
            method: 'POST',
            json: { factoryId, code, ...nameBody(names), kind, isDamaged },
          }),
    ),
  );
  const toggle = useMutation(
    wrap(() =>
      api(`/warehouses/${w!.id}/${w!.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }),
    ),
  );
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={w ? name(w) : t.structure.warehouseNew}
      chip={w && <StatusChip tone={kindTone(w.kind)} label={kindLabel(w.kind)} />}
      footer={
        canEdit && (
          <>
            {w && (
              <button
                type="button"
                className="ds-btn ghost"
                onClick={() => (w.isActive ? setConfirm(true) : toggle.mutate())}
              >
                {w.isActive ? t.deactivate : t.activate}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !namesOk(names) || (!w && !code)}
              onClick={() => save.mutate()}
            >
              {t.save}
            </button>
          </>
        )
      }
    >
      {w ? (
        <TextField label={t.code} value={w.code} ltr disabled onChange={() => undefined} />
      ) : (
        <TextField
          label={t.code}
          value={code}
          ltr
          onChange={(v) => setCode(v.toUpperCase())}
          hint="F1-FAB"
        />
      )}
      <NameFields value={names} onChange={setNames} />
      <SelectField
        label={t.kind}
        value={kind}
        options={kindOptions()}
        disabled={locked}
        onChange={setKind}
        hint={
          locked ? (
            <>
              <Lock why={t.lockedHint} /> {t.lockedHint}
            </>
          ) : undefined
        }
      />
      <label className="ds-row">
        <input type="checkbox" checked={isDamaged} onChange={(e) => setDamaged(e.target.checked)} />
        {S.cyc.damaged}
      </label>
      <small className="ds-muted">{S.cyc.damagedHint}</small>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t.structure.deactivateWarehouse}
        message={t.structure.confirmDeactivate}
        confirmLabel={t.structure.deactivateWarehouse}
        onConfirm={() => toggle.mutate()}
      />
    </SideDrawer>
  );
}

function LocationForm({
  sel,
  onClose,
}: {
  sel: Extract<Sel, { kind: 'location' | 'new-location' }>;
  onClose: () => void;
}) {
  const l = sel.kind === 'location' ? sel.location : null;
  const wh = sel.warehouse;
  const canManage = usePermission('warehouses.manage', {
    warehouseId: wh.id,
    factoryId: wh.factoryId,
  });
  const canLoc = usePermission('items.edit_location', {
    warehouseId: wh.id,
    factoryId: wh.factoryId,
  });
  const [code, setCode] = useState('');
  const name = useName();
  const [names, setNames] = useState<NamePair>(initNames(l));
  const [confirm, setConfirm] = useState(false);
  const wrap = useSave(onClose);
  const save = useMutation(
    wrap(() =>
      l
        ? api(`/locations/${l.id}`, { method: 'PATCH', json: nameBody(names) })
        : api('/locations', {
            method: 'POST',
            json: { warehouseId: wh.id, code, ...nameBody(names) },
          }),
    ),
  );
  const toggle = useMutation(
    wrap(() =>
      api(`/locations/${l!.id}/${l!.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }),
    ),
  );
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={l ? name(l) : t.structure.locationNew}
      subtitle={name(wh)}
      footer={
        (canManage || canLoc) && (
          <>
            {l && (
              <button
                type="button"
                className="ds-btn ghost"
                onClick={() => (l.isActive ? setConfirm(true) : toggle.mutate())}
              >
                {l.isActive ? t.deactivate : t.activate}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !namesOk(names) || (!l && !code)}
              onClick={() => save.mutate()}
            >
              {t.save}
            </button>
          </>
        )
      }
    >
      {l ? (
        <TextField label={t.code} value={l.code} ltr disabled onChange={() => undefined} />
      ) : (
        <TextField
          label={t.code}
          value={code}
          ltr
          onChange={(v) => setCode(v.toUpperCase())}
          hint="A-6"
        />
      )}
      <NameFields value={names} onChange={setNames} />
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t.structure.deactivateLocation}
        message={t.structure.confirmDeactivate}
        confirmLabel={t.structure.deactivateLocation}
        onConfirm={() => toggle.mutate()}
      />
    </SideDrawer>
  );
}
