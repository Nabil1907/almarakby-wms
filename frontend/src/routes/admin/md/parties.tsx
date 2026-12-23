import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable, type Col } from '../../../components/data-table';
import { Ltr } from '../../../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../../../components/filter-toolbar';
import { SelectField, TextField } from '../../../components/form-fields';
import { PageHeader } from '../../../components/page-header';
import { SideDrawer } from '../../../components/side-drawer';
import { StatusChip } from '../../../components/status-chip';
import { S } from '../../../i18n';
import { ApiError, api } from '../../../lib/api';
import {
  MD_KEY,
  customerTypeLabel,
  useCurrencies,
  usePaged,
  type Party,
} from '../../../lib/master-data';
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
const tp = t.parties;
type Kind = 'customers' | 'suppliers' | 'workshops';
const typeOptions = () =>
  (['WHOLESALE', 'RETAIL', 'CORPORATE'] as const).map((v) => ({
    value: v,
    label: customerTypeLabel(v),
  }));

/** العملاء / الموردين / الورش: three tabs, each a table with search and filters, and a drawer. */
export function AdminPartiesRoute() {
  const [kind, setKind] = useState<Kind>('customers');
  const name = useName();
  const [open, setOpen] = useState<Party | 'new' | null>(null);
  const f = useUrlFilters();
  const { data, isLoading, error } = usePaged<Party>(kind, `/${kind}`, {
    q: f.get('q'),
    active: f.get('active') || 'true',
  });
  const can = usePermission('parties.manage');
  const cols: Col<Party>[] = [
    { id: 'name', header: t.name, sortValue: (p) => name(p), cell: (p) => <b>{name(p)}</b> },
    ...(kind === 'customers'
      ? [
          {
            id: 'type',
            header: tp.type,
            sortValue: (p: Party) => p.type ?? '',
            cell: (p: Party) => customerTypeLabel(p.type),
          },
        ]
      : []),
    ...(kind === 'customers'
      ? [
          {
            id: 'fabricCode',
            header: tp.fabricCode,
            sortValue: (p: Party) => p.fabricCode ?? '',
            cell: (p: Party) => (p.fabricCode ? <Ltr>{p.fabricCode}</Ltr> : '—'),
          },
        ]
      : []),
    ...(kind === 'suppliers'
      ? [
          {
            id: 'country',
            header: tp.country,
            sortValue: (p: Party) => p.country ?? '',
            cell: (p: Party) => p.country ?? '',
          },
          { id: 'cur', header: tp.currency, cell: (p: Party) => <Ltr>{p.currencyCode}</Ltr> },
        ]
      : []),
    ...(kind === 'workshops'
      ? [
          {
            id: 'job',
            header: tp.jobType,
            sortValue: (p: Party) => p.jobType ?? '',
            cell: (p: Party) => p.jobType ?? '',
          },
        ]
      : []),
    { id: 'phone', header: t.phone, cell: (p) => (p.phone ? <Ltr>{p.phone}</Ltr> : null) },
    {
      id: 'st',
      header: t.active,
      cell: (p) => (p.isActive ? null : <StatusChip tone="muted" label={t.inactive} />),
    },
  ];
  return (
    <>
      <PageHeader
        title={S.ds.admin.parties[0]}
        subtitle={S.ds.admin.parties[1]}
        actions={
          can ? (
            <button className="ds-btn primary" onClick={() => setOpen('new')}>
              {t.add}
            </button>
          ) : undefined
        }
      />
      <div className="ds-tabs" role="tablist">
        {(['customers', 'suppliers', 'workshops'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            className={kind === k ? 'on' : ''}
            onClick={() => setKind(k)}
          >
            {tp[k]}
          </button>
        ))}
      </div>
      <FilterToolbar
        filters={[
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
        rowKey={(p) => p.id}
        loading={isLoading}
        error={error}
        onOpen={(p) => setOpen(p)}
      />
      {open && (
        <PartyDrawer
          key={open === 'new' ? 'new' : open.id}
          kind={kind}
          party={open === 'new' ? null : open}
          canEdit={can}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

export function PartyDrawer({
  kind,
  party,
  canEdit,
  onClose,
}: {
  kind: Kind;
  party: Party | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: currencies } = useCurrencies();
  const [v, setV] = useState({
    phone: party?.phone ?? '',
    notes: party?.notes ?? '',
    type: party?.type ?? 'RETAIL',
    country: party?.country ?? '',
    currencyCode: party?.currencyCode ?? 'USD',
    jobType: party?.jobType ?? '',
  });
  const [names, setNames] = useState<NamePair>(initNames(party));
  const name = useName();
  const [dups, setDups] = useState<
    (Named & { id: string; phone: string | null; isActive: boolean })[] | null
  >(null);
  const set = (k: keyof typeof v) => (x: string) => setV((s) => ({ ...s, [k]: x }));
  const body = (force: boolean) => ({
    ...nameBody(names, 'name'),
    phone: v.phone,
    notes: v.notes,
    ...(force ? { force: true } : {}),
    ...(kind === 'customers' ? { type: v.type } : {}),
    ...(kind === 'suppliers' ? { country: v.country, currencyCode: v.currencyCode } : {}),
    ...(kind === 'workshops' ? { jobType: v.jobType } : {}),
  });
  const save = useMutation({
    mutationFn: (force: boolean) =>
      api(party ? `/${kind}/${party.id}` : `/${kind}`, {
        method: party ? 'PATCH' : 'POST',
        json: body(force),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
      onClose();
    },
    // The server answers 409 POSSIBLE_DUPLICATE with the matches: show them and ask before saving anyway.
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'POSSIBLE_DUPLICATE')
        setDups((e.details as { duplicates: NonNullable<typeof dups> }).duplicates);
    },
    meta: { silent: true },
  });
  const toggle = useMutation({
    mutationFn: () =>
      api(`/${kind}/${party!.id}/${party!.isActive ? 'deactivate' : 'activate'}`, {
        method: 'POST',
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      onClose();
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={party ? name(party) : t.add}
      footer={
        canEdit && (
          <>
            {party && (
              <button type="button" className="ds-btn ghost" onClick={() => toggle.mutate()}>
                {party.isActive ? t.deactivate : t.activate}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !namesOk(names, { enRequired: false })}
              onClick={() => save.mutate(false)}
            >
              {t.save}
            </button>
          </>
        )
      }
    >
      {dups && (
        <div className="ds-warnline" role="alert">
          <b>{tp.sameParty}</b>
          <p>{tp.duplicates}</p>
          <ul>
            {dups.map((d) => (
              <li key={d.id}>
                {name(d)} {d.phone && <Ltr>· {d.phone}</Ltr>}
              </li>
            ))}
          </ul>
          <div className="ds-row">
            <button type="button" className="ds-btn sm" onClick={onClose}>
              {tp.cancel}
            </button>
            <button type="button" className="ds-btn sm primary" onClick={() => save.mutate(true)}>
              {tp.saveAnyway}
            </button>
          </div>
        </div>
      )}
      <NameFields value={names} onChange={setNames} enRequired={false} disabled={!canEdit} />
      {kind === 'customers' && (
        <SelectField
          label={tp.type}
          value={v.type}
          options={typeOptions()}
          onChange={set('type')}
          disabled={!canEdit}
        />
      )}
      {kind === 'suppliers' && (
        <>
          <TextField
            label={tp.country}
            value={v.country}
            onChange={set('country')}
            disabled={!canEdit}
          />
          <SelectField
            label={tp.currency}
            value={v.currencyCode}
            options={(currencies ?? []).map((c) => ({
              value: c.code,
              label: `${name(c)} (${c.code})`,
            }))}
            onChange={set('currencyCode')}
            disabled={!canEdit}
          />
        </>
      )}
      {kind === 'workshops' && (
        <TextField
          label={tp.jobType}
          value={v.jobType}
          onChange={set('jobType')}
          disabled={!canEdit}
        />
      )}
      <TextField label={t.phone} value={v.phone} ltr onChange={set('phone')} disabled={!canEdit} />
      <TextField label={t.notes} value={v.notes} onChange={set('notes')} disabled={!canEdit} />
    </SideDrawer>
  );
}
