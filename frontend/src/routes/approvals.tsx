import { useNavigate } from 'react-router-dom';
import { DataTable, type Col } from '../components/data-table';
import { PageHeader } from '../components/page-header';
import { S } from '../i18n';
import { formatDateTime, formatEgp } from '../lib/format';
import { usePermission } from '../lib/permissions';
import { useMyTasks, type MyTask } from '../lib/receipts';

const t = S.ds;

/** Where "review" sends you for each task type — the real screen that can decide it. */
const ROUTE_FOR_TYPE: Record<string, string> = {
  'receipt.confirm': '/receipts',
  'receipt.returned': '/receipts',
  'receipt.shortage': '/receipts',
  'approval.transfer': '/transfers',
  'transfer.difference': '/transfers',
  'finished_issue.invoice': '/invoices?tab=waiting',
  'approval.finished_receipt': '/finished/receipts',
  'approval.finished_issue': '/orders',
  'approval.count': '/counts',
  'approval.outwork': '/outwork',
};
const routeFor = (type: string) => ROUTE_FOR_TYPE[type] ?? '/';

/** Every module's "waiting for you" item in one list — receipts, transfers, and any other
 *  document type with an open approval, via GET /me/tasks (ApprovalTaskProvider + module providers). */
export function ApprovalsRoute() {
  const navigate = useNavigate();
  const { data: tasks, isLoading, error } = useMyTasks();
  const canSeeValue = usePermission('prices.view');
  const rows = tasks ?? [];
  const cols: Col<MyTask>[] = [
    {
      id: 'title',
      header: t.cols.required,
      sortValue: (x) => x.titleAr,
      cell: (x) => <b>{x.titleAr}</b>,
    },
    { id: 'doc', header: t.cols.doc, cell: (x) => x.docNo },
    {
      id: 'at',
      header: t.cols.since,
      sortValue: (x) => x.since,
      cell: (x) => formatDateTime(x.since),
    },
    ...(canSeeValue
      ? [
          {
            id: 'v',
            header: t.cols.value,
            cell: (x: MyTask) => (x.value ? formatEgp(x.value) : ''),
          } as Col<MyTask>,
        ]
      : []),
    { id: 'go', header: '', cell: () => <span className="ds-go">{t.review} ‹</span> },
  ];
  return (
    <>
      <PageHeader title={t.pages.approvals[0]} subtitle={t.pages.approvals[1]} />
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={(x) => `${x.type}:${x.documentId}`}
        loading={isLoading}
        error={error}
        onOpen={(x) => navigate(routeFor(x.type))}
      />
    </>
  );
}
