import { S } from '../i18n';
import { formatDateTime, formatQty } from '../lib/format';
import { useName } from '../lib/name';
import { MOVE_TONE, itemKind, moveTypeLabel, useRefName, type MoveRow } from '../lib/stock';
import type { Col } from './data-table';
import { Ltr } from './doc-no';
import { ItemCell } from './item-cell';
import { StatusChip } from './status-chip';

const t = () => S.stk;

/** Ledger columns, for the movements page and the dashboard. */
export function useMoveCols(): Col<MoveRow>[] {
  const name = useName();
  const refName = useRefName();
  return [
    {
      id: 'at',
      header: t().cols.date,
      sortValue: (m) => m.occurredAt,
      cell: (m) => formatDateTime(m.occurredAt),
    },
    {
      id: 'type',
      header: t().cols.type,
      cell: (m) => <StatusChip tone={MOVE_TONE[m.type] ?? 'muted'} label={moveTypeLabel(m.type)} />,
    },
    { id: 'doc', header: t().cols.doc, cell: (m) => <Ltr>{m.document.docNo ?? ''}</Ltr> },
    {
      id: 'item',
      header: t().cols.item,
      sortValue: (m) => refName(m.item),
      cell: (m) => (
        <ItemCell
          name={refName(m.item)}
          hex={m.item.colorHex ?? '#8a93a3'}
          kind={itemKind(m.item.category.code)}
        />
      ),
    },
    { id: 'wh', header: t().cols.warehouse, cell: (m) => name(m.warehouse) },
    {
      id: 'qty',
      header: t().cols.qty,
      num: true,
      sortValue: (m) => Number(m.qty),
      cell: (m) => (
        <>
          <small>{name(m.unit)} </small>
          <b className={Number(m.qty) < 0 ? 'ds-neg' : 'ds-pos'}>
            <Ltr>
              {Number(m.qty) > 0 ? '+' : ''}
              {formatQty(m.qty)}
            </Ltr>
          </b>
        </>
      ),
    },
    {
      id: 'party',
      header: t().cols.party,
      cell: (m) => (m.party ? name(m.party) : m.ownerCustomer ? name(m.ownerCustomer) : ''),
    },
    { id: 'user', header: t().cols.user, cell: (m) => name(m.user) },
  ];
}
