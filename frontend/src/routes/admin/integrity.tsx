import { useMutation } from '@tanstack/react-query';
import { DataTable, type Col } from '../../components/data-table';
import { Ltr } from '../../components/doc-no';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { formatDateTime, formatNumber, formatQty } from '../../lib/format';
import { useTree } from '../../lib/master-data';
import { useName } from '../../lib/name';

const t = S.cyc.integrity;

interface Difference {
  kind: 'BALANCE' | 'ROLL' | 'LAYER' | 'TRANSIT';
  itemId: string;
  warehouseId: string | null;
  rollCode?: string;
  layerId?: string;
  documentId?: string;
  stored: string;
  expected: string;
}
interface Result {
  checkedAt: string;
  ok: boolean;
  differences: Difference[];
}

/** فحص المخزون: every stored balance against the sum of its movements. It reads and changes nothing. */
export function IntegrityRoute() {
  const name = useName();
  const { data: tree } = useTree('all');
  const check = useMutation({
    mutationFn: () => api<Result>('/stock/integrity/check', { method: 'POST', json: {} }),
  });
  const warehouses = (tree?.factories ?? []).flatMap((f) => f.warehouses);
  const cols: Col<Difference>[] = [
    { id: 'kind', header: S.ds.cols.type, cell: (d) => t.kind[d.kind] },
    {
      id: 'what',
      header: S.ds.cols.item,
      cell: (d) => <Ltr>{d.rollCode ?? d.documentId ?? d.itemId}</Ltr>,
    },
    {
      id: 'wh',
      header: S.ds.cols.warehouse,
      cell: (d) => name(warehouses.find((w) => w.id === d.warehouseId)) || '—',
    },
    { id: 'stored', header: t.stored, num: true, cell: (d) => <Ltr>{formatQty(d.stored)}</Ltr> },
    {
      id: 'expected',
      header: t.expected,
      num: true,
      cell: (d) => <Ltr>{formatQty(d.expected)}</Ltr>,
    },
  ];
  const r = check.data;
  return (
    <>
      <PageHeader
        title={S.cyc.pages.integrity[0]}
        subtitle={S.cyc.pages.integrity[1]}
        actions={
          <button
            type="button"
            className="ds-btn primary"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {check.isPending ? t.running : t.run}
          </button>
        }
      />
      {r && (
        <div className="ds-panel" role="status">
          <b className={r.ok ? undefined : 'ds-neg'}>
            {r.ok ? t.clean : t.bad(formatNumber(r.differences.length))}
          </b>
          <p className="ds-muted">
            {t.at}: {formatDateTime(r.checkedAt)}
          </p>
        </div>
      )}
      {r && !r.ok && (
        <DataTable
          columns={cols}
          rows={r.differences}
          rowKey={(d) =>
            [d.kind, d.itemId, d.warehouseId, d.rollCode, d.layerId, d.documentId].join('|')
          }
        />
      )}
    </>
  );
}
