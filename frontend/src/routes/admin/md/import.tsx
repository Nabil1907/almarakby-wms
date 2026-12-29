import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { DataTable, type Col } from '../../../components/data-table';
import { PageHeader } from '../../../components/page-header';
import { StatusChip } from '../../../components/status-chip';
import { S } from '../../../i18n';
import { api, apiBlob } from '../../../lib/api';
import { formatDateTime, formatNumber } from '../../../lib/format';
import { MD_KEY } from '../../../lib/master-data';
import { notifyOk } from '../../../lib/notify';
import { usePermission } from '../../../lib/permissions';

const t = S.md.import;
type Type = 'items' | 'customers' | 'suppliers' | 'workshops';
interface RowError {
  row: number;
  column: string;
  message: string;
}
interface Job {
  id: string;
  type: string;
  fileName: string;
  status: 'VALIDATED' | 'COMMITTED' | 'FAILED';
  totalRows: number;
  validRows: number;
  errors: RowError[];
  createdAt: string;
}

/** الاستيراد من إكسيل: pick a type, download the template, upload, see the result, commit. */
export function ImportRoute() {
  const qc = useQueryClient();
  const canItems = usePermission('items.manage');
  const canParties = usePermission('parties.manage');
  const types = (
    [
      ['items', canItems],
      ['customers', canParties],
      ['suppliers', canParties],
      ['workshops', canParties],
    ] as const
  )
    .filter(([, ok]) => ok)
    .map(([k]) => k);
  const [type, setType] = useState<Type>(types[0] ?? 'items');
  const [job, setJob] = useState<Job | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { data: past } = useQuery({
    queryKey: ['md', 'import-jobs'],
    queryFn: () => api<Job[]>('/import/jobs'),
  });

  const download = async () => {
    const blob = await apiBlob(`/import/${type}/template`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `template-${type}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const validate = useMutation({
    mutationFn: async (f: File) => {
      const form = new FormData();
      form.append('file', f);
      return api<Job>(`/import/${type}/validate`, { method: 'POST', form });
    },
    onSuccess: async (j) => {
      setJob(j);
      await qc.invalidateQueries({ queryKey: ['md', 'import-jobs'] });
    },
  });
  const commit = useMutation({
    mutationFn: () => api(`/import/${job!.id}/commit`, { method: 'POST' }),
    onSuccess: async () => {
      notifyOk(t.committed);
      setJob(null);
      await qc.invalidateQueries({ queryKey: MD_KEY });
    },
  });
  const errCols: Col<RowError>[] = [
    {
      id: 'row',
      header: t.row,
      num: true,
      sortValue: (e) => e.row,
      cell: (e) => formatNumber(e.row),
    },
    { id: 'col', header: t.column, cell: (e) => e.column },
    { id: 'msg', header: t.problem, cell: (e) => e.message },
  ];
  const pastCols: Col<Job>[] = [
    {
      id: 'when',
      header: t.when,
      sortValue: (j) => j.createdAt,
      cell: (j) => formatDateTime(j.createdAt),
    },
    { id: 'file', header: t.file, cell: (j) => j.fileName },
    {
      id: 'rows',
      header: t.rows,
      num: true,
      cell: (j) => `${formatNumber(j.validRows)} / ${formatNumber(j.totalRows)}`,
    },
    {
      id: 'st',
      header: t.status,
      cell: (j) => (
        <StatusChip
          tone={j.status === 'COMMITTED' ? 'ok' : j.status === 'FAILED' ? 'warn' : 'tape'}
          label={t[j.status]}
        />
      ),
    },
  ];
  return (
    <>
      <PageHeader title={S.ds.admin.import[0]} subtitle={S.ds.admin.import[1]} />
      <section className="ds-panel">
        <div className="ds-tabs" role="tablist" aria-label={t.type}>
          {types.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={type === k}
              className={type === k ? 'on' : ''}
              onClick={() => {
                setType(k);
                setJob(null);
              }}
            >
              {t[k]}
            </button>
          ))}
        </div>
        <div className="ds-row">
          <button type="button" className="ds-btn" onClick={() => void download()}>
            {t.template}
          </button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".xlsx"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) validate.mutate(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="ds-btn primary"
            disabled={validate.isPending}
            onClick={() => file.current?.click()}
          >
            {t.upload}
          </button>
        </div>
      </section>
      {job && (
        <section className="ds-sec">
          <div className="ds-sech">
            <h2>
              {t.good(formatNumber(job.validRows))}
              {job.errors.length > 0 &&
                ` · ${t.bad(formatNumber(new Set(job.errors.map((e) => e.row)).size))}`}
            </h2>
            <button
              type="button"
              className="ds-btn primary"
              disabled={commit.isPending || job.validRows === 0}
              onClick={() => commit.mutate()}
            >
              {t.commit}
            </button>
          </div>
          {job.errors.length > 0 && (
            <>
              <p className="ds-muted">{t.onlyGood}</p>
              <DataTable
                columns={errCols}
                rows={job.errors}
                rowKey={(e) => `${e.row}-${e.column}`}
              />
            </>
          )}
        </section>
      )}
      <section className="ds-sec">
        <div className="ds-sech">
          <h2>{t.past}</h2>
        </div>
        <DataTable columns={pastCols} rows={past ?? []} rowKey={(j) => j.id} />
      </section>
    </>
  );
}
