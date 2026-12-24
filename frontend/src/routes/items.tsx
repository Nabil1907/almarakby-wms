import { useState } from 'react';
import { Attachments } from '../components/attachments';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { InfoGrid } from '../components/info-grid';
import { ItemEditorsLocations } from './items-locations';
import { ItemCell } from '../components/item-cell';
import { DrawerPending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { formatNumber } from '../lib/format';
import { useItemName, useName } from '../lib/name';
import { useCategories, useItemFilterOrigins, usePaged, type ItemRow } from '../lib/master-data';
import { originText } from '../lib/stock';
import { MinLevelsEditor, useItemDetail } from '../components/item-editors';
import { usePermission } from '../lib/permissions';

const t = S.md;
const KIND: Record<
  string,
  'fabric' | 'lining' | 'button' | 'thread' | 'zipper' | 'padding' | 'packing' | 'finished'
> = {
  FABRIC: 'fabric',
  LINING: 'lining',
  BUTTON: 'button',
  THREAD: 'thread',
  ZIPPER: 'zipper',
  PADDING: 'padding',
  PACKING: 'packing',
  FINISHED: 'finished',
};

/** الأصناف (للقراءة): anyone with stock.view; no quantities yet. */
export function ItemsRoute() {
  const f = useUrlFilters();
  const name = useName();
  const itemName = useItemName();
  const { data: cats } = useCategories();
  const origins = useItemFilterOrigins();
  const { data, isLoading, error } = usePaged<ItemRow>('items', '/items', {
    q: f.get('q'),
    categoryId: f.get('categoryId'),
    origin: f.get('origin'),
  });
  const [open, setOpen] = useState<string | null>(null);
  const cols: Col<ItemRow>[] = [
    {
      id: 'code',
      header: t.code,
      sortValue: (i) => i.code,
      cell: (i) => (
        <b>
          <Ltr>{i.code}</Ltr>
        </b>
      ),
    },
    {
      id: 'name',
      header: t.name,
      sortValue: (i) => itemName(i),
      cell: (i) => (
        <ItemCell
          name={itemName(i)}
          hex={i.colorHex ?? '#8a93a3'}
          kind={KIND[i.base.category.code] ?? 'fabric'}
        />
      ),
    },
    { id: 'cat', header: t.items.category, cell: (i) => name(i.base.category) },
    { id: 'origin', header: t.items.origin, cell: (i) => originText(i.base.origin) },
    { id: 'unit', header: t.items.stockUnit, cell: (i) => name(i.base.stockUnit) },
  ];
  return (
    <>
      <PageHeader title={S.nav.items} subtitle={t.opItems.subtitle} />
      <FilterToolbar
        searchPlaceholder={t.pickers.searchItem}
        filters={[
          {
            key: 'categoryId',
            label: t.items.category,
            allLabel: t.items.all,
            options: (cats ?? []).map((c) => ({ value: c.id, label: name(c) })),
          },
          {
            key: 'origin',
            label: t.items.origin,
            options: origins.map((o) => ({ value: o, label: originText(o) })),
          },
        ]}
      />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(i) => i.id}
        loading={isLoading}
        error={error}
        onOpen={(i) => setOpen(i.id)}
      />
      {open && <ItemDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ItemDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: item, error } = useItemDetail(id);
  const name = useName();
  const itemName = useItemName();
  const canMin = usePermission('items.edit_min');
  if (!item) return <DrawerPending onClose={onClose} error={error} />;
  const b = item.base;
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={itemName(item)}
      subtitle={<Ltr>{item.code}</Ltr>}
      chip={item.isActive ? undefined : <StatusChip tone="muted" label={t.inactive} />}
    >
      <InfoGrid
        items={[
          { label: t.items.category, value: name(b.category) },
          { label: t.items.origin, value: originText(b.origin) || '—' },
          { label: t.items.stockUnit, value: name(b.stockUnit) },
          {
            label: t.items.purchaseUnit,
            value:
              Number(b.purchaseFactor) !== 1
                ? t.items.conversion(
                    name(b.purchaseUnit),
                    formatNumber(b.purchaseFactor),
                    name(b.stockUnit),
                  )
                : name(b.purchaseUnit),
          },
        ]}
      />
      <Attachments
        owner="items"
        documentId={item.id}
        title={S.fab.m.samplePhoto}
        addKeys={['items.manage', 'fabric_orders.manage', 'receipts.create']}
      />
      <p className="ds-muted">{t.items.qtyPlaceholder}</p>
      <ItemEditorsLocations item={item} />
      {canMin && <MinLevelsEditor item={item} />}
    </SideDrawer>
  );
}
