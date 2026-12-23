import { useNavigate } from 'react-router-dom';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { PageHeader } from '../components/page-header';
import { S } from '../i18n';
import { formatDateTime, formatEgp } from '../lib/format';
import { useName } from '../lib/name';
import { useScopes } from '../lib/permissions';
import { useApprovalRules, useMyTasks, type MyTask } from '../lib/receipts';
import { taskKey, taskRoute, taskTitle } from '../lib/tasks';
import { joinList } from '../lib/lang';

const t = S.ds;

/** What needs an approval under the current rules; a type without a screen of its own is left out. */
function rulesText(docTypes: string[]) {
  const types: Record<string, string> = t.approvalRules.types;
  const list = docTypes.map((d) => types[d]).filter(Boolean);
  return list.length > 0 ? t.approvalRules.needs(joinList(list)) : t.approvalRules.none;
}

/** Every module's "waiting for you" item in one list — receipts, transfers, and any other
 *  document type with an open approval, via GET /me/tasks (ApprovalTaskProvider + module providers). */
export function ApprovalsRoute() {
  const navigate = useNavigate();
  const { data: tasks, isLoading, error } = useMyTasks();
  const { data: rules } = useApprovalRules();
  const rows = tasks ?? [];
  const name = useName();
  const { data: scopes } = useScopes();
  // Only a few task types carry a value, and only for whoever may see prices.
  const hasValue = rows.some((x) => x.value);
  const cols: Col<MyTask>[] = [
    {
      id: 'title',
      header: t.cols.required,
      sortValue: (x) => taskTitle(x),
      cell: (x) => <b>{taskTitle(x)}</b>,
    },
    { id: 'doc', header: t.cols.doc, cell: (x) => <Ltr>{x.docNo}</Ltr> },
    {
      id: 'factory',
      header: t.m.factory,
      cell: (x) => name(scopes?.factories.find((f) => f.id === x.factoryId)),
    },
    {
      id: 'at',
      header: t.cols.since,
      sortValue: (x) => x.since,
      cell: (x) => formatDateTime(x.since),
    },
    ...(hasValue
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
      <PageHeader
        title={t.pages.approvals[0]}
        subtitle={rules ? rulesText(rules.docTypes) : t.pages.approvals[1]}
      />
      <DataTable
        columns={cols}
        rows={rows}
        rowKey={taskKey}
        loading={isLoading}
        error={error}
        onOpen={(x) => navigate(taskRoute(x.type))}
      />
    </>
  );
}
