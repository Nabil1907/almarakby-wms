import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CartelaPhoto } from '../components/cartela-photo';
import { DataTable, type Col } from '../components/data-table';
import { useUrlFilters } from '../components/filter-toolbar';
import { SelectField, TextField } from '../components/form-fields';
import { ItemCell } from '../components/item-cell';
import { NameFields } from '../components/name-fields';
import { PageHeader } from '../components/page-header';
import { ItemPicker } from '../components/pickers';
import { SideDrawer } from '../components/side-drawer';
import { S } from '../i18n';
import { completeCartela, linkCartela, useCartelas, type Cartela } from '../lib/cartelas';
import { formatDate, formatNumber } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useColors, usePaged, type BaseRow, type ItemRow } from '../lib/master-data';
import { initNames, nameBody, namesOk, useItemName, useName, type NamePair } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { itemKind } from '../lib/stock';

const t = S.cart;

/** الكارتلات: the swatch cards the store received on, waiting for somebody to say which fabric each one is. */
export function CartelasRoute() {
  const f = useUrlFilters();
  const name = useName();
  const itemName = useItemName();
  const done = f.get('tab') === 'done';
  const { data, isLoading, error } = useCartelas(done ? 'done' : 'waiting');
  const [open, setOpen] = useState<Cartela | null>(null);
  const cols: Col<Cartela>[] = [
    {
      id: 'photo',
      header: t.photo,
      cell: (c) => <CartelaPhoto photoId={c.photoId} code={c.code} />,
    },
    { id: 'code', header: t.code, sortValue: (c) => c.code, cell: (c) => <b>{c.code}</b> },
    ...(done
      ? [
          {
            id: 'item',
            header: S.fab.m.item,
            sortValue: (c: Cartela) => itemName(c.item),
            cell: (c: Cartela) => (
              <ItemCell
                name={itemName(c.item)}
                code={c.item.code}
                owner={ownerLabel(c.item)}
                hex={c.item.colorHex ?? '#8a93a3'}
                kind={itemKind(c.item.base.category.code)}
              />
            ),
          },
        ]
      : []),
    { id: 'by', header: t.addedBy, cell: (c) => name(c.createdBy) },
    {
      id: 'at',
      header: t.addedAt,
      sortValue: (c) => c.createdAt,
      cell: (c) => formatDate(c.createdAt),
    },
  ];
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className="ds-tabs" role="tablist">
        {[false, true].map((d) => (
          <button
            key={String(d)}
            type="button"
            role="tab"
            aria-selected={done === d}
            className={done === d ? 'on' : ''}
            onClick={() => f.set('tab', d ? 'done' : '')}
          >
            {d ? t.tabDone : t.tabWaiting}
            {done === d && data ? ` (${formatNumber(data.length)})` : ''}
          </button>
        ))}
      </div>
      <DataTable
        columns={cols}
        rows={data ?? []}
        rowKey={(c) => c.id}
        loading={isLoading}
        error={error}
        onOpen={done ? undefined : setOpen}
      />
      {open && <Settle card={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Which fabric is it: a new item, or one that is there. */
function Settle({ card, onClose }: { card: Cartela; onClose: () => void }) {
  const qc = useQueryClient();
  const name = useName();
  const itemName = useItemName();
  const [there, setThere] = useState(false);
  const [target, setTarget] = useState<ItemRow | null>(null);
  const [baseId, setBaseId] = useState('');
  const [colorId, setColorId] = useState('');
  const [names, setNames] = useState<NamePair>(initNames());
  const [code, setCode] = useState('');
  const { data: bases } = usePaged<BaseRow>('bases', '/item-bases', { pageSize: 200 });
  const { data: colors } = useColors();

  const save = useMutation({
    mutationFn: async () => {
      if (there) return (await linkCartela(card.id, target!.id)).papers;
      await completeCartela(card.id, {
        baseId,
        ...nameBody(names, 'variantName'),
        colorHex: colors?.find((c) => c.id === colorId)?.hex ?? null,
        ...(code.trim() ? { code } : {}),
      });
      return [];
    },
    onSuccess: async (papers) => {
      const waiting = papers.filter((p) => p.status === 'PENDING_APPROVAL');
      notifyOk(waiting.length ? t.linkedPapers(waiting.map((p) => p.docNo).join('، ')) : t.settled);
      // The item changed its name, or its rolls moved: every list may show it.
      await qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={t.cardNo(card.code)}
      subtitle={t.settleHint}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={save.isPending || (there ? !target : !baseId || !namesOk(names))}
          onClick={() => save.mutate()}
        >
          {S.fab.m.save}
        </button>
      }
    >
      <CartelaPhoto photoId={card.photoId} code={card.code} size={200} />
      <div className="ds-row" style={{ marginBlock: 14 }}>
        {[false, true].map((v) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={there === v}
            className={`ds-chipbtn${there === v ? ' on' : ''}`}
            onClick={() => setThere(v)}
          >
            {v ? t.existingItem : t.newItem}
          </button>
        ))}
      </div>
      {there ? (
        <>
          <ItemPicker trackingMode="ROLL" placeholder={S.fab.m.pickItem} onPick={setTarget} />
          {target && (
            <div style={{ marginTop: 10 }}>
              <ItemCell
                name={itemName(target)}
                code={target.code}
                owner={ownerLabel(target)}
                hex={target.colorHex ?? '#8a93a3'}
                kind={itemKind(target.base.category.code)}
              />
            </div>
          )}
          <p className="ds-muted ds-small">{t.linkHint}</p>
        </>
      ) : (
        <>
          <SelectField
            label={t.base}
            value={baseId}
            placeholder=""
            options={(bases?.items ?? [])
              .filter((b) => b.categoryId === card.item.base.categoryId && b.code !== 'CRT')
              .map((b) => ({ value: b.id, label: name(b) }))}
            onChange={setBaseId}
          />
          <SelectField
            label={`${t.color} (${S.fab.m.optional})`}
            value={colorId}
            placeholder=""
            options={(colors ?? []).map((c) => ({ value: c.id, label: name(c) }))}
            onChange={(id) => {
              setColorId(id);
              const color = colors?.find((c) => c.id === id);
              if (color) setNames(initNames(color));
            }}
          />
          <NameFields value={names} onChange={setNames} />
          <TextField
            label={`${t.itemCode} (${S.fab.m.optional})`}
            hint={t.itemCodeHint}
            value={code}
            ltr
            onChange={(v) => setCode(v.toUpperCase())}
          />
          <p className="ds-muted ds-small">{t.completeHint}</p>
        </>
      )}
    </SideDrawer>
  );
}
