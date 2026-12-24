import { IconLock } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Ltr } from '../../../components/doc-no';
import { PageHeader } from '../../../components/page-header';
import { StatusChip } from '../../../components/status-chip';
import { S } from '../../../i18n';
import { api } from '../../../lib/api';
import {
  MD_KEY,
  useCategories,
  useUnits,
  useUsed,
  type Category,
  type Unit,
} from '../../../lib/master-data';
import { NameFields } from '../../../components/name-fields';
import { initNames, nameBody, namesOk, type NamePair } from '../../../lib/name';
import { notifyOk } from '../../../lib/notify';
import { usePermission } from '../../../lib/permissions';

const t = S.md;

function useWrite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      method,
      json,
    }: {
      path: string;
      method: 'POST' | 'PATCH';
      json?: unknown;
    }) => api(path, { method, json }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MD_KEY });
      notifyOk(t.saved);
    },
  });
}

/** الأنواع والوحدات: two small tables with inline edit. */
export function UnitsRoute() {
  const { data: cats } = useCategories('all');
  const { data: units } = useUnits('all');
  const can = usePermission('items.manage');
  return (
    <>
      <PageHeader title={S.ds.admin.units[0]} subtitle={S.ds.admin.units[1]} />
      <section className="ds-sec">
        <div className="ds-sech">
          <h2>{t.units.categories}</h2>
        </div>
        <div className="ds-tbl">
          <table>
            <thead>
              <tr>
                <th>{t.code}</th>
                <th>{t.name}</th>
                <th>{t.units.tracking}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(cats ?? []).map((c) => (
                <CategoryRow key={c.id} c={c} can={can} />
              ))}
              {can && <NewRow kind="category" />}
            </tbody>
          </table>
        </div>
      </section>
      <section className="ds-sec">
        <div className="ds-sech">
          <h2>{t.units.units}</h2>
        </div>
        <div className="ds-tbl">
          <table>
            <thead>
              <tr>
                <th>{t.code}</th>
                <th>{t.name}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(units ?? []).map((u) => (
                <UnitRow key={u.id} u={u} can={can} />
              ))}
              {can && <NewRow kind="unit" />}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function CategoryRow({ c, can }: { c: Category; can: boolean }) {
  const [names, setNames] = useState<NamePair>(initNames(c));
  const [mode, setMode] = useState(c.trackingMode);
  const locked = useUsed('category', c.id);
  const w = useWrite();
  const dirty =
    (JSON.stringify(names) !== JSON.stringify(initNames(c)) || mode !== c.trackingMode) &&
    namesOk(names);
  return (
    <tr>
      <td>
        <Ltr>{c.code}</Ltr>
      </td>
      <td>
        <NameFields inline value={names} onChange={setNames} disabled={!can} />
      </td>
      <td>
        <select
          className="ds-input"
          aria-label={t.units.tracking}
          value={mode}
          disabled={!can || locked}
          onChange={(e) => setMode(e.target.value as Category['trackingMode'])}
        >
          <option value="ROLL">{t.units.roll}</option>
          <option value="QUANTITY">{t.units.quantity}</option>
        </select>
        {locked && (
          <IconLock size={14} role="img" aria-label={t.lockedHint}>
            <title>{t.lockedHint}</title>
          </IconLock>
        )}
      </td>
      <td>
        {can && (
          <div className="ds-row">
            <button
              type="button"
              className="ds-btn sm primary"
              disabled={!dirty || w.isPending}
              onClick={() =>
                w.mutate({
                  path: `/categories/${c.id}`,
                  method: 'PATCH',
                  json: {
                    ...nameBody(names),
                    ...(mode !== c.trackingMode ? { trackingMode: mode } : {}),
                  },
                })
              }
            >
              {t.save}
            </button>
            <button
              type="button"
              className="ds-btn sm ghost"
              onClick={() =>
                w.mutate({
                  path: `/categories/${c.id}/${c.isActive ? 'deactivate' : 'activate'}`,
                  method: 'POST',
                })
              }
            >
              {c.isActive ? t.deactivate : t.activate}
            </button>
            {!c.isActive && <StatusChip tone="muted" label={t.inactive} />}
          </div>
        )}
      </td>
    </tr>
  );
}

function UnitRow({ u, can }: { u: Unit; can: boolean }) {
  const [names, setNames] = useState<NamePair>(initNames(u));
  const w = useWrite();
  return (
    <tr>
      <td>
        <Ltr>{u.code}</Ltr>
      </td>
      <td>
        <NameFields inline value={names} onChange={setNames} disabled={!can} />
      </td>
      <td>
        {can && (
          <div className="ds-row">
            <button
              type="button"
              className="ds-btn sm primary"
              disabled={
                JSON.stringify(names) === JSON.stringify(initNames(u)) ||
                !namesOk(names) ||
                w.isPending
              }
              onClick={() =>
                w.mutate({ path: `/units/${u.id}`, method: 'PATCH', json: nameBody(names) })
              }
            >
              {t.save}
            </button>
            <button
              type="button"
              className="ds-btn sm ghost"
              onClick={() =>
                w.mutate({
                  path: `/units/${u.id}/${u.isActive ? 'deactivate' : 'activate'}`,
                  method: 'POST',
                })
              }
            >
              {u.isActive ? t.deactivate : t.activate}
            </button>
            {!u.isActive && <StatusChip tone="muted" label={t.inactive} />}
          </div>
        )}
      </td>
    </tr>
  );
}

function NewRow({ kind }: { kind: 'category' | 'unit' }) {
  const [code, setCode] = useState('');
  const [names, setNames] = useState<NamePair>({ nameAr: '', nameEn: '' });
  const [mode, setMode] = useState('QUANTITY');
  const w = useWrite();
  return (
    <tr>
      <td>
        <input
          className="ds-input"
          dir="ltr"
          aria-label={t.code}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
      </td>
      <td>
        <NameFields inline value={names} onChange={setNames} />
      </td>
      {kind === 'category' && (
        <td>
          <select
            className="ds-input"
            aria-label={t.units.tracking}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="ROLL">{t.units.roll}</option>
            <option value="QUANTITY">{t.units.quantity}</option>
          </select>
        </td>
      )}
      <td>
        <button
          type="button"
          className="ds-btn sm"
          disabled={!code || !namesOk(names) || w.isPending}
          onClick={() =>
            w.mutate(
              {
                path: kind === 'category' ? '/categories' : '/units',
                method: 'POST',
                json:
                  kind === 'category'
                    ? { code, ...nameBody(names), trackingMode: mode }
                    : { code, ...nameBody(names) },
              },
              {
                onSuccess: () => {
                  setCode('');
                  setNames({ nameAr: '', nameEn: '' });
                },
              },
            )
          }
        >
          {t.add}
        </button>
      </td>
    </tr>
  );
}
