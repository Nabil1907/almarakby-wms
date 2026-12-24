import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable, type Col } from '../../../components/data-table';
import { Ltr } from '../../../components/doc-no';
import { TextField } from '../../../components/form-fields';
import { PageHeader } from '../../../components/page-header';
import { SideDrawer } from '../../../components/side-drawer';
import { StatusChip } from '../../../components/status-chip';
import { S } from '../../../i18n';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { MD_KEY, useCurrencies, type Currency } from '../../../lib/master-data';
import { NameFields } from '../../../components/name-fields';
import {
  initNames,
  nameBody,
  namesOk,
  useName,
  type Named,
  type NamePair,
} from '../../../lib/name';
import { notifyOk } from '../../../lib/notify';
import { usePermission } from '../../../lib/permissions';

const t = S.md;
const tc = t.currencies;

/** العملات: default rate, and a history button. EGP is fixed. */
export function CurrenciesRoute() {
  const name = useName();
  const { data, isLoading, error } = useCurrencies('all');
  const can = usePermission('settings.manage');
  const [edit, setEdit] = useState<Currency | 'new' | null>(null);
  const [hist, setHist] = useState<string | null>(null);
  const cols: Col<Currency>[] = [
    {
      id: 'code',
      header: t.code,
      sortValue: (c) => c.code,
      cell: (c) => (
        <b>
          <Ltr>{c.code}</Ltr>
        </b>
      ),
    },
    { id: 'name', header: t.name, cell: (c) => name(c) },
    {
      id: 'rate',
      header: tc.rate,
      num: true,
      sortValue: (c) => Number(c.defaultRate),
      cell: (c) => <Ltr>{Number(c.defaultRate)}</Ltr>,
    },
    {
      id: 'st',
      header: t.active,
      cell: (c) => (c.isActive ? null : <StatusChip tone="muted" label={t.inactive} />),
    },
    {
      id: 'act',
      header: '',
      cell: (c) => (
        <button
          type="button"
          className="ds-btn sm ghost"
          onClick={(e) => {
            e.stopPropagation();
            setHist(c.code);
          }}
        >
          {tc.history}
        </button>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        title={S.ds.admin.currencies[0]}
        subtitle={tc.note}
        actions={
          can ? (
            <button className="ds-btn primary" onClick={() => setEdit('new')}>
              {tc.newCurrency}
            </button>
          ) : undefined
        }
      />
      <DataTable
        columns={cols}
        rows={data ?? []}
        rowKey={(c) => c.code}
        loading={isLoading}
        error={error}
        onOpen={(c) => setEdit(c)}
      />
      {edit && (
        <CurrencyDrawer
          key={edit === 'new' ? 'new' : edit.code}
          cur={edit === 'new' ? null : edit}
          canEdit={can}
          onClose={() => setEdit(null)}
        />
      )}
      {hist && <History code={hist} onClose={() => setHist(null)} />}
    </>
  );
}

function CurrencyDrawer({
  cur,
  canEdit,
  onClose,
}: {
  cur: Currency | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const name = useName();
  const [names, setNames] = useState<NamePair>(initNames(cur));
  const [rate, setRate] = useState(cur ? String(Number(cur.defaultRate)) : '');
  const fixed = cur?.code === 'EGP';
  const done = async () => {
    await qc.invalidateQueries({ queryKey: MD_KEY });
    notifyOk(t.saved);
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      cur
        ? api(`/currencies/${cur.code}`, {
            method: 'PATCH',
            json: { ...nameBody(names), defaultRate: rate },
          })
        : api('/currencies', {
            method: 'POST',
            json: { code, ...nameBody(names), defaultRate: rate },
          }),
    onSuccess: done,
  });
  const toggle = useMutation({
    mutationFn: () =>
      api(`/currencies/${cur!.code}/${cur!.isActive ? 'deactivate' : 'activate'}`, {
        method: 'POST',
      }),
    onSuccess: done,
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={cur ? name(cur) : tc.newCurrency}
      footer={
        canEdit &&
        !fixed && (
          <>
            {cur && (
              <button type="button" className="ds-btn ghost" onClick={() => toggle.mutate()}>
                {cur.isActive ? t.deactivate : t.activate}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !namesOk(names) || !rate || (!cur && code.length !== 3)}
              onClick={() => save.mutate()}
            >
              {t.save}
            </button>
          </>
        )
      }
    >
      {fixed && <p className="ds-muted">{tc.baseFixed}</p>}
      {cur ? (
        <TextField label={t.code} value={cur.code} ltr disabled onChange={() => undefined} />
      ) : (
        <TextField
          label={t.code}
          value={code}
          ltr
          maxLength={3}
          hint="SAR"
          onChange={(v) => setCode(v.toUpperCase())}
        />
      )}
      <NameFields value={names} onChange={setNames} disabled={fixed || !canEdit} />
      <TextField
        label={tc.rate}
        value={rate}
        ltr
        inputMode="decimal"
        disabled={fixed || !canEdit}
        onChange={setRate}
      />
    </SideDrawer>
  );
}

function History({ code, onClose }: { code: string; onClose: () => void }) {
  const name = useName();
  const { data } = useQuery({
    queryKey: ['md', 'rate-history', code],
    queryFn: () =>
      api<{ id: string; rate: string; effectiveFrom: string; createdBy: Named | null }[]>(
        `/currencies/${code}/history`,
      ),
  });
  return (
    <SideDrawer open onClose={onClose} title={`${tc.history} ${code}`}>
      <div className="ds-tbl">
        <table>
          <thead>
            <tr>
              <th>{tc.when}</th>
              <th>{tc.rate}</th>
              <th>{tc.by}</th>
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((h) => (
              <tr key={h.id}>
                <td>{formatDateTime(h.effectiveFrom)}</td>
                <td>
                  <Ltr>{Number(h.rate)}</Ltr>
                </td>
                <td>{name(h.createdBy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SideDrawer>
  );
}
