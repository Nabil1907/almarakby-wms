import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { TextField } from '../../../components/form-fields';
import { PageHeader } from '../../../components/page-header';
import { S } from '../../../i18n';
import { api } from '../../../lib/api';
import { MD_KEY, useTree } from '../../../lib/master-data';
import { useName } from '../../../lib/name';
import { notifyOk } from '../../../lib/notify';
import { usePermission } from '../../../lib/permissions';

const t = S.md;
const ts = t.settings;
interface Settings {
  'numbering.resetYearly': boolean;
  'notifications.dailySummaryTime': string;
  'approvals.escalateAfterHours': number;
  'company.nameAr': string;
  'company.taxId': string;
  'company.commercialRegister': string;
  'customerAccounts.enabled': boolean;
}

/** الإعدادات: a typed form (no raw JSON) plus the print header per factory. */
export function SettingsRoute() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['md', 'settings'],
    queryFn: () => api<Settings>('/settings'),
  });
  const { data: tree } = useTree('true');
  const name = useName();
  const [v, setV] = useState<Settings | null>(null);
  useEffect(() => data && setV(data), [data]);
  const save = useMutation({
    mutationFn: () => {
      // Only what was changed here: the server also returns settings this page does not own, and refuses them.
      const body = Object.fromEntries(
        Object.entries(v!).filter(([k, x]) => x !== data?.[k as keyof Settings]),
      );
      return api('/settings', { method: 'PUT', json: body });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      notifyOk(t.saved);
    },
  });
  if (!v) return <div className="ds-skel" style={{ height: 240 }} />;
  const set = <K extends keyof Settings>(k: K, x: Settings[K]) => setV({ ...v, [k]: x });
  return (
    <>
      <PageHeader title={S.ds.admin.settings[0]} subtitle={S.ds.admin.settings[1]} />
      <section className="ds-panel">
        <label className="ds-row">
          <input
            type="checkbox"
            className="ds-check"
            checked={v['numbering.resetYearly']}
            disabled
            readOnly
          />{' '}
          {ts.numbering}
        </label>
        <label className="ds-row">
          <input
            type="checkbox"
            className="ds-check"
            checked={v['customerAccounts.enabled']}
            onChange={(e) => set('customerAccounts.enabled', e.target.checked)}
          />{' '}
          {ts.customerAccounts}
        </label>
        <div className="ds-two">
          <TextField
            label={ts.summaryTime}
            value={v['notifications.dailySummaryTime']}
            ltr
            placeholder="20:00"
            onChange={(x) => set('notifications.dailySummaryTime', x)}
          />
          <TextField
            label={ts.escalate}
            value={String(v['approvals.escalateAfterHours'])}
            ltr
            inputMode="numeric"
            onChange={(x) => set('approvals.escalateAfterHours', Number(x.replace(/\D/g, '')) || 0)}
          />
          <TextField
            label={ts.companyName}
            value={v['company.nameAr']}
            onChange={(x) => set('company.nameAr', x)}
          />
          <TextField
            label={ts.taxId}
            value={v['company.taxId']}
            ltr
            onChange={(x) => set('company.taxId', x)}
          />
          <TextField
            label={ts.register}
            value={v['company.commercialRegister']}
            ltr
            onChange={(x) => set('company.commercialRegister', x)}
          />
        </div>
        <button
          type="button"
          className="ds-btn primary"
          style={{ marginTop: 14 }}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          {t.save}
        </button>
      </section>
      <section className="ds-sec">
        <div className="ds-sech">
          <h2>{ts.printHeaders}</h2>
        </div>
        {(tree?.factories ?? []).map((f) => (
          <PrintHeader key={f.id} id={f.id} name={name(f)} value={f.printHeaderAr ?? ''} />
        ))}
      </section>
    </>
  );
}

function PrintHeader({ id, name, value }: { id: string; name: string; value: string }) {
  const qc = useQueryClient();
  const can = usePermission('warehouses.manage', { factoryId: id });
  const [text, setText] = useState(value);
  const save = useMutation({
    mutationFn: () => api(`/factories/${id}`, { method: 'PATCH', json: { printHeaderAr: text } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
    },
  });
  return (
    <div className="ds-panel" style={{ marginBottom: 10 }}>
      <TextField label={name} value={text} disabled={!can} onChange={setText} />
      {can && (
        <button
          type="button"
          className="ds-btn sm primary"
          style={{ marginTop: 8 }}
          disabled={text === value || save.isPending}
          onClick={() => save.mutate()}
        >
          {t.save}
        </button>
      )}
    </div>
  );
}
