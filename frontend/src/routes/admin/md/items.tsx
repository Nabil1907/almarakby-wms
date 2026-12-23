import { IconLock } from '@tabler/icons-react';
import Decimal from 'decimal.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../../../components/confirm-dialog';
import { DataTable, type Col } from '../../../components/data-table';
import { Ltr } from '../../../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../../../components/filter-toolbar';
import { Field, SelectField, TextField } from '../../../components/form-fields';
import {
  ItemLocationsEditor,
  MinLevelsEditor,
  useItemDetail,
} from '../../../components/item-editors';
import { ItemCell, Swatch } from '../../../components/item-cell';
import { DrawerPending } from '../../../components/load-error';
import { PageHeader } from '../../../components/page-header';
import { PartyPicker } from '../../../components/pickers';
import { SideDrawer } from '../../../components/side-drawer';
import { StatusChip } from '../../../components/status-chip';
import { S } from '../../../i18n';
import { api } from '../../../lib/api';
import { designNo, useDesigns } from '../../../lib/fabric';
import { formatNumber } from '../../../lib/format';
import {
  MD_KEY,
  useCategories,
  useUnits,
  usePaged,
  type BaseDetail,
  type BaseRow,
} from '../../../lib/master-data';
import { NameFields } from '../../../components/name-fields';
import { initNames, nameBody, namesOk, useName, type NamePair } from '../../../lib/name';
import { notifyOk } from '../../../lib/notify';
import { usePermission } from '../../../lib/permissions';

const t = S.md;
const ti = t.items;

/** الأصناف: bases with their variants, drawers to edit them. */
export function AdminItemsRoute() {
  const f = useUrlFilters();
  const name = useName();
  const { data: cats } = useCategories('all');
  const { data, isLoading, error } = usePaged<BaseRow>('bases', '/item-bases', {
    q: f.get('q'),
    categoryId: f.get('categoryId'),
    active: f.get('active') || 'all',
  });
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const canManage = usePermission('items.manage');
  const cols: Col<BaseRow>[] = [
    {
      id: 'code',
      header: t.code,
      sortValue: (b) => b.code,
      cell: (b) => (
        <b>
          <Ltr>{b.code}</Ltr>
        </b>
      ),
    },
    {
      id: 'name',
      header: t.name,
      sortValue: (b) => name(b),
      cell: (b) => <ItemCell name={name(b)} hex="#8a93a3" kind="fabric" />,
    },
    {
      id: 'cat',
      header: ti.category,
      sortValue: (b) => name(b.category),
      cell: (b) => name(b.category),
    },
    {
      id: 'n',
      header: ti.variantsCount,
      num: true,
      sortValue: (b) => b._count?.items ?? 0,
      cell: (b) => formatNumber(b._count?.items ?? 0),
    },
    {
      id: 'u',
      header: ti.stockUnit,
      cell: (b) =>
        Number(b.purchaseFactor) !== 1
          ? ti.conversion(name(b.purchaseUnit), formatNumber(b.purchaseFactor), name(b.stockUnit))
          : name(b.stockUnit),
    },
    {
      id: 's',
      header: t.active,
      cell: (b) => (b.isActive ? null : <StatusChip tone="muted" label={t.inactive} />),
    },
  ];
  return (
    <>
      <PageHeader
        title={S.ds.admin.items[0]}
        subtitle={S.ds.admin.items[1]}
        actions={
          canManage ? (
            <button className="ds-btn primary" onClick={() => setOpen('new')}>
              {ti.newBase}
            </button>
          ) : undefined
        }
      />
      <FilterToolbar
        filters={[
          {
            key: 'categoryId',
            label: ti.category,
            allLabel: ti.all,
            options: (cats ?? []).map((c) => ({ value: c.id, label: name(c) })),
          },
          {
            key: 'active',
            label: t.active,
            allLabel: S.ds.all,
            options: [
              { value: 'true', label: t.active },
              { value: 'false', label: t.inactive },
            ],
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(b) => b.id}
        loading={isLoading}
        error={error}
        onOpen={(b) => setOpen(b.id)}
      />
      {open && <BaseDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function BaseDrawer({ id, onClose }: { id: string | 'new'; onClose: () => void }) {
  const isNew = id === 'new';
  const { data: detail, error } = useQuery({
    queryKey: ['md', 'base', id],
    queryFn: () => api<BaseDetail>(`/item-bases/${id}`),
    enabled: !isNew,
  });
  if (!isNew && !detail) return <DrawerPending onClose={onClose} error={error} />;
  return <BaseForm key={detail?.id ?? 'new'} base={detail} onClose={onClose} />;
}

function BaseForm({ base, onClose }: { base?: BaseDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const { data: cats } = useCategories();
  const { data: units } = useUnits();
  const canManage = usePermission('items.manage');
  const [code, setCode] = useState('');
  const [names, setNames] = useState<NamePair>(initNames(base));
  const [categoryId, setCategoryId] = useState(base?.categoryId ?? '');
  const [origin, setOrigin] = useState(base?.origin ?? '');
  const [spec, setSpec] = useState(base?.spec ?? '');
  const [stockUnitId, setStock] = useState(base?.stockUnitId ?? '');
  const [purchaseUnitId, setPurchase] = useState(base?.purchaseUnitId ?? '');
  const [factor, setFactor] = useState(base ? String(Number(base.purchaseFactor)) : '1');
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const locked = !!base?.locked;
  const unitName = (uid: string) => name(units?.find((u) => u.id === uid));
  const same = stockUnitId && stockUnitId === purchaseUnitId;
  const factorValid =
    /^\d+(\.\d{1,3})?$/.test(factor) &&
    new Decimal(factor).gt(0) &&
    (!same || new Decimal(factor).eq(1));
  const done = async () => {
    await qc.invalidateQueries({ queryKey: MD_KEY });
    notifyOk(t.saved);
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...nameBody(names),
        categoryId,
        origin,
        spec,
        stockUnitId,
        purchaseUnitId,
        purchaseFactor: factor,
      };
      return base
        ? api(`/item-bases/${base.id}`, { method: 'PATCH', json: body })
        : api('/item-bases', { method: 'POST', json: { code, ...body } });
    },
    onSuccess: async () => {
      await done();
      if (!base) onClose();
    },
  });
  const toggle = useMutation({
    mutationFn: () =>
      api(`/item-bases/${base!.id}/${base!.isActive ? 'deactivate' : 'activate'}`, {
        method: 'POST',
      }),
    onSuccess: async () => {
      await done();
      onClose();
    },
  });
  const lockedHint = locked ? (
    <>
      <IconLock size={14} aria-hidden /> {t.lockedHint}
    </>
  ) : undefined;
  const unitOpts = (units ?? []).map((u) => ({ value: u.id, label: name(u) }));
  return (
    <SideDrawer
      open
      wide
      onClose={onClose}
      title={base ? name(base) : ti.newBase}
      subtitle={base && <Ltr>{base.code}</Ltr>}
      chip={base && !base.isActive ? <StatusChip tone="muted" label={t.inactive} /> : undefined}
      footer={
        canManage && (
          <>
            {base && (
              <button
                type="button"
                className="ds-btn ghost"
                onClick={() => (base.isActive ? setConfirm(true) : toggle.mutate())}
              >
                {base.isActive ? t.deactivate : t.activate}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={
                save.isPending ||
                !namesOk(names) ||
                !categoryId ||
                !stockUnitId ||
                !purchaseUnitId ||
                !factorValid ||
                (!base && code.length < 2)
              }
              onClick={() => save.mutate()}
            >
              {t.save}
            </button>
          </>
        )
      }
    >
      <NameFields value={names} onChange={setNames} />
      <div className="ds-two">
        {base ? (
          <TextField label={t.code} value={base.code} ltr disabled onChange={() => undefined} />
        ) : (
          <TextField
            label={t.code}
            value={code}
            ltr
            maxLength={3}
            hint="TW"
            onChange={(v) => setCode(v.toUpperCase())}
          />
        )}
        <SelectField
          label={ti.category}
          value={categoryId}
          placeholder=""
          disabled={locked}
          hint={lockedHint}
          options={(cats ?? []).map((c) => ({ value: c.id, label: name(c) }))}
          onChange={setCategoryId}
        />
        <TextField label={ti.origin} value={origin} onChange={setOrigin} />
        <SelectField
          label={ti.stockUnit}
          value={stockUnitId}
          placeholder=""
          disabled={locked}
          options={unitOpts}
          onChange={setStock}
        />
        <SelectField
          label={ti.purchaseUnit}
          value={purchaseUnitId}
          placeholder=""
          disabled={locked}
          options={unitOpts}
          onChange={setPurchase}
        />
        <TextField
          label={ti.factor}
          value={factor}
          ltr
          disabled={locked}
          inputMode="decimal"
          onChange={setFactor}
        />
        <TextField label={ti.spec} value={spec} onChange={setSpec} />
      </div>
      {stockUnitId && purchaseUnitId && factorValid && (
        <p aria-live="polite" data-conversion>
          <b>
            {ti.conversion(unitName(purchaseUnitId), formatNumber(factor), unitName(stockUnitId))}
          </b>
        </p>
      )}
      {same && !factorValid && <p className="ds-warnline">{S.md.items.factor}: 1</p>}

      {base && (
        <div className="ds-dsec">
          <div className="ds-sech">
            <h3>{ti.variants}</h3>
            {canManage && (
              <button type="button" className="ds-btn sm" onClick={() => setSelected('new')}>
                {ti.newVariant}
              </button>
            )}
          </div>
          {base.items
            .filter((v) => !v.parentItemId)
            .map((v) => (
              <button
                key={v.id}
                type="button"
                className="ds-btn ghost"
                style={{ width: '100%', justifyContent: 'flex-start' }}
                onClick={() => setSelected(v.id)}
              >
                <Swatch hex={v.colorHex ?? '#8a93a3'} kind="fabric" />{' '}
                <span style={{ marginInline: 8 }}>{name(v)}</span>{' '}
                <Ltr className="ds-muted">{v.code}</Ltr>
                {!v.isActive && <StatusChip tone="muted" label={t.inactive} />}
              </button>
            ))}
          {selected === 'new' && <NewVariant base={base} onDone={() => setSelected(null)} />}
          {selected && selected !== 'new' && (
            <VariantPanel key={selected} id={selected} canManage={canManage} base={base} />
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t.deactivate}
        message={t.structure.confirmDeactivate}
        confirmLabel={`${t.deactivate} ${name(base)}`}
        onConfirm={() => toggle.mutate()}
      />
    </SideDrawer>
  );
}

function NewVariant({ base, onDone }: { base: BaseDetail; onDone: () => void }) {
  const qc = useQueryClient();
  const [names, setNames] = useState<NamePair>({ nameAr: '', nameEn: '' });
  const [hex, setHex] = useState('#3b4a7a');
  const isFabric = base.category.trackingMode === 'ROLL';
  const [code, setCode] = useState('');
  const [designId, setDesignId] = useState('');
  // '' the factory, not said where from; an origin; or 'CUSTOMER' with the customer beside it.
  const [owner, setOwner] = useState('');
  const [customerId, setCustomerId] = useState('');
  const add = useMutation({
    mutationFn: () =>
      api(`/item-bases/${base.id}/items`, {
        method: 'POST',
        json: {
          ...nameBody(names, 'variantName'),
          colorHex: hex,
          ...(code.trim() ? { code: code.trim() } : {}),
          ...(isFabric && designId ? { designId } : {}),
          ...(isFabric && owner === 'CUSTOMER' ? { customerId } : {}),
          ...(isFabric && owner && owner !== 'CUSTOMER' ? { fabricOrigin: owner } : {}),
        },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
      onDone();
    },
  });
  return (
    <div className="ds-panel" style={{ marginTop: 10 }}>
      <NameFields value={names} onChange={setNames} />
      <Field label={ti.color}>
        <input
          type="color"
          className="ds-input"
          value={hex}
          onChange={(e) => setHex(e.target.value)}
          aria-label={ti.color}
          style={{ maxWidth: 90, padding: 4 }}
        />
      </Field>
      {isFabric && (
        <div className="ds-two">
          <DesignField value={designId} onChange={setDesignId} />
          <SelectField
            label={S.cyc.item.owner}
            value={owner}
            options={[
              { value: '', label: S.cyc.item.company },
              ...ORIGINS.map((o) => ({
                value: o,
                label: `${S.cyc.item.company}: ${S.stk.fabricOwner[o]}`,
              })),
              { value: 'CUSTOMER', label: S.stk.fabricOwner.customer },
            ]}
            onChange={setOwner}
          />
          {owner === 'CUSTOMER' && (
            <PartyPicker
              type="customer"
              label={S.stk.fabricOwner.customer}
              value={customerId}
              onChange={setCustomerId}
            />
          )}
        </div>
      )}
      <TextField
        label={t.code}
        hint={
          <>
            {S.cyc.item.codeHint}: <Ltr>{base.nextVariantCode}</Ltr>
          </>
        }
        value={code}
        ltr
        onChange={(v) => setCode(v.toUpperCase())}
      />
      <button
        type="button"
        className="ds-btn primary"
        disabled={add.isPending || !namesOk(names) || (owner === 'CUSTOMER' && !customerId)}
        onClick={() => add.mutate()}
      >
        {t.save}
      </button>
    </div>
  );
}

/** Customer, or the factory with the country it bought from. */
const ORIGINS = ['EGYPTIAN', 'TURKISH', 'CHINESE'] as const;

function DesignField({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { data } = useDesigns({ pageSize: 200 });
  return (
    <SelectField
      label={S.cyc.item.design}
      value={value}
      placeholder=""
      hint={S.cyc.item.designHint}
      options={(data?.items ?? []).map((d) => ({
        value: d.id,
        label: `${designNo(d.serialNo)} · ${d.supplierDesignNo}`,
      }))}
      onChange={onChange}
    />
  );
}

/** The sizes a finished style and colour is made in: the pieces themselves are received and sold by size. */
function SizesEditor({ styleId, base }: { styleId: string; base: BaseDetail }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const sizes = base.items.filter((i) => i.parentItemId === styleId);
  const typed = text.split(/[\s,،]+/).filter(Boolean);
  const add = useMutation({
    mutationFn: () => api(`/items/${styleId}/sizes`, { method: 'POST', json: { sizes: typed } }),
    onSuccess: async () => {
      setText('');
      notifyOk(t.saved);
      await Promise.all(
        [MD_KEY, ['finished']].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
  });
  return (
    <div className="ds-dsec">
      <h3>{S.cyc.item.sizes}</h3>
      {sizes.length === 0 ? (
        <p className="ds-warnline">{S.cyc.item.noSizes}</p>
      ) : (
        <div className="ds-row" style={{ flexWrap: 'wrap' }}>
          {sizes.map((s) => (
            <StatusChip key={s.id} tone={s.isActive ? 'navy' : 'muted'} label={s.size ?? s.code} />
          ))}
        </div>
      )}
      <div className="ds-row" style={{ alignItems: 'flex-end' }}>
        <TextField
          label={S.cyc.item.addSizes}
          hint={S.cyc.item.sizesHint}
          value={text}
          ltr
          onChange={setText}
        />
        <button
          type="button"
          className="ds-btn"
          disabled={add.isPending || typed.length === 0}
          onClick={() => add.mutate()}
        >
          {t.save}
        </button>
      </div>
    </div>
  );
}

function VariantPanel({
  id,
  canManage,
  base,
}: {
  id: string;
  canManage: boolean;
  base: BaseDetail;
}) {
  const qc = useQueryClient();
  const { data: item } = useItemDetail(id);
  const canMin = usePermission('items.edit_min');
  const [names, setNames] = useState<NamePair | null>(null);
  const [hex, setHex] = useState<string | null>(null);
  const own = base.items.find((i) => i.id === id);
  const isFabric = base.category.trackingMode === 'ROLL';
  const [designId, setDesignId] = useState(own?.designId ?? '');
  const save = useMutation({
    mutationFn: () =>
      api(`/items/${id}`, {
        method: 'PATCH',
        json: {
          ...nameBody(names ?? initNames(item), 'variantName'),
          colorHex: hex ?? item!.colorHex,
          ...(isFabric ? { designId: designId || null } : {}),
        },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
    },
  });
  const toggle = useMutation({
    mutationFn: () =>
      api(`/items/${id}/${item!.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: MD_KEY }),
  });
  if (!item) return <div className="ds-skel" style={{ height: 80 }} />;
  return (
    <div className="ds-panel" style={{ marginTop: 10 }}>
      <h3>
        <Ltr>{item.code}</Ltr>
      </h3>
      {canManage && (
        <div className="ds-row">
          <NameFields value={names ?? initNames(item)} onChange={setNames} />
          <Field label={ti.color}>
            <input
              type="color"
              className="ds-input"
              value={hex ?? item.colorHex ?? '#8a93a3'}
              onChange={(e) => setHex(e.target.value)}
              aria-label={ti.color}
              style={{ maxWidth: 90, padding: 4 }}
            />
          </Field>
          {isFabric && <DesignField value={designId} onChange={setDesignId} />}
          <button
            type="button"
            className="ds-btn primary"
            disabled={save.isPending || !namesOk(names ?? initNames(item))}
            onClick={() => save.mutate()}
          >
            {t.save}
          </button>
          <button type="button" className="ds-btn ghost" onClick={() => toggle.mutate()}>
            {item.isActive ? t.deactivate : t.activate}
          </button>
        </div>
      )}
      {canManage && base.category.code === 'FINISHED' && <SizesEditor styleId={id} base={base} />}
      {canMin && <MinLevelsEditor item={item} />}
      <ItemLocationsEditor item={item} />
    </div>
  );
}
