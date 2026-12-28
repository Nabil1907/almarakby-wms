import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { DataTable, type Col } from '../../components/data-table';
import { SelectField } from '../../components/form-fields';
import { SideDrawer } from '../../components/side-drawer';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { qs } from '../../lib/master-data';
import { useName } from '../../lib/name';
import { usePermission } from '../../lib/permissions';
import {
  PROD_KEY,
  useFactoriesFor,
  useStages,
  useSupervisors,
  type Supervisor,
} from '../../lib/production';
import { useSetupSave } from './use-save';

const t = S.prod.machines;

/** One user in one factory, with every stage they answer for. */
interface Row {
  factoryId: string;
  user: Supervisor['user'];
  stageIds: string[];
}

const byUser = (list: Supervisor[]): Row[] => {
  const rows = new Map<string, Row>();
  for (const s of list) {
    const key = `${s.factoryId}:${s.userId}`;
    const row = rows.get(key) ?? { factoryId: s.factoryId, user: s.user, stageIds: [] };
    rows.set(key, { ...row, stageIds: [...row.stageIds, s.stageId] });
  }
  return [...rows.values()];
};

/** المشرفين: which user answers for which stages of a factory. */
export function SupervisorsTab() {
  const name = useName();
  const { data: supervisors, isLoading, error } = useSupervisors();
  const { data: stages } = useStages();
  const factories = useFactoriesFor('production.view');
  const [open, setOpen] = useState<Row | 'new' | null>(null);
  const cols: Col<Row>[] = [
    {
      id: 'user',
      header: t.supervisor,
      sortValue: (r) => name(r.user),
      cell: (r) => (
        <>
          <b>{name(r.user)}</b>{' '}
          {!r.user.isActive && <StatusChip tone="muted" label={t.userStopped} />}
        </>
      ),
    },
    {
      id: 'stages',
      header: t.hisStages,
      cell: (r) =>
        (stages ?? [])
          .filter((s) => r.stageIds.includes(s.id))
          .map((s) => name(s))
          .join('، '),
    },
    ...(factories.length > 1
      ? [
          {
            id: 'factory',
            header: t.factory,
            sortValue: (r: Row) => r.factoryId,
            cell: (r: Row) => name(factories.find((f) => f.id === r.factoryId)),
          },
        ]
      : []),
  ];
  return (
    <>
      <div className="ds-toolbar">
        <button type="button" className="ds-btn primary ds-export" onClick={() => setOpen('new')}>
          {t.newSupervisor}
        </button>
      </div>
      <DataTable
        columns={cols}
        rows={byUser(supervisors ?? [])}
        rowKey={(r) => `${r.factoryId}:${r.user.id}`}
        loading={isLoading}
        error={error}
        empty={t.noSupervisors}
        onOpen={setOpen}
      />
      {open && (
        <SupervisorDrawer row={open === 'new' ? null : open} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function SupervisorDrawer({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const name = useName();
  const { data: stages } = useStages();
  const { data: supervisors } = useSupervisors();
  const factories = useFactoriesFor('production.setup');
  const [chosen, setFactory] = useState('');
  const factoryId = row?.factoryId ?? (chosen || (factories.length === 1 ? factories[0].id : ''));
  const [chosenUser, setUser] = useState('');
  const userId = row?.user.id ?? chosenUser;
  const [stageIds, setStageIds] = useState(row?.stageIds ?? []);
  const [confirm, setConfirm] = useState(false);
  const canEdit = usePermission('production.setup', row ? { factoryId: row.factoryId } : {});
  const { data: candidates } = useQuery({
    queryKey: [...PROD_KEY, 'candidates', factoryId],
    queryFn: () =>
      api<Supervisor['user'][]>(`/production/supervisors/candidates${qs({ factoryId })}`),
    enabled: !row && !!factoryId,
  });
  const save = useSetupSave(onClose);
  const put = (ids: string[]) =>
    save.mutate(() =>
      api('/production/supervisors', {
        method: 'PUT',
        json: { factoryId, userId, stageIds: ids },
      }),
    );
  // Saving replaces the user's whole set, so choosing somebody already linked starts from their stages.
  const pickUser = (id: string) => {
    setUser(id);
    setStageIds(
      (supervisors ?? [])
        .filter((s) => s.userId === id && s.factoryId === factoryId)
        .map((s) => s.stageId),
    );
  };
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={row ? name(row.user) : t.newSupervisor}
      footer={
        canEdit && (
          <>
            {row && (
              <button
                type="button"
                className="ds-btn ghost"
                disabled={save.isPending}
                onClick={() => setConfirm(true)}
              >
                {t.removeSupervisor}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !userId || stageIds.length === 0}
              onClick={() => put(stageIds)}
            >
              {S.md.save}
            </button>
          </>
        )
      }
    >
      {!row && factories.length > 1 && (
        <SelectField
          label={t.factory}
          value={factoryId}
          placeholder={t.chooseFactory}
          options={factories.map((f) => ({ value: f.id, label: name(f) }))}
          onChange={(id) => {
            setFactory(id);
            setUser('');
            setStageIds([]);
          }}
        />
      )}
      {!row && candidates?.length === 0 && <p className="ds-warnline">{t.noCandidates}</p>}
      {!row && !!candidates?.length && (
        <SelectField
          label={t.supervisor}
          value={userId}
          placeholder={t.chooseUser}
          options={candidates.map((u) => ({ value: u.id, label: name(u) }))}
          onChange={pickUser}
        />
      )}
      <div className="ds-lbl" role="group" aria-label={t.hisStages}>
        <span>{t.hisStages}</span>
        <div className="ds-row" style={{ flexWrap: 'wrap' }}>
          {(stages ?? []).map((s) => {
            const on = stageIds.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                disabled={!canEdit}
                className={`ds-chipbtn${on ? ' on' : ''}`}
                onClick={() =>
                  setStageIds(on ? stageIds.filter((x) => x !== s.id) : [...stageIds, s.id])
                }
              >
                {name(s)}
              </button>
            );
          })}
        </div>
      </div>
      {row && (
        <ConfirmDialog
          open={confirm}
          onClose={() => setConfirm(false)}
          title={t.removeSupervisor}
          message={t.confirmRemove}
          confirmLabel={t.removeSupervisor}
          onConfirm={() => put([])}
        />
      )}
    </SideDrawer>
  );
}
