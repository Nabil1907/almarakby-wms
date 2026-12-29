import { useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { DataTable, type Col } from '../../components/data-table';
import { SelectField, TextField } from '../../components/form-fields';
import { SideDrawer } from '../../components/side-drawer';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { useName } from '../../lib/name';
import { usePermission } from '../../lib/permissions';
import {
  useFactoriesFor,
  useWorkers,
  useWorkstations,
  workstationName,
  type Worker,
} from '../../lib/production';
import { useSetupSave } from './use-save';

const t = S.prod.machines;

/** الصنايعية: a name and a factory. They have no account. */
export function WorkersTab() {
  const name = useName();
  const { data: workers, isLoading, error } = useWorkers('all');
  const { data: machines } = useWorkstations();
  const factories = useFactoriesFor('production.view');
  const [open, setOpen] = useState<Worker | 'new' | null>(null);
  const cols: Col<Worker>[] = [
    { id: 'name', header: t.worker, sortValue: (w) => w.name, cell: (w) => <b>{w.name}</b> },
    {
      id: 'machines',
      header: t.machine,
      cell: (w) =>
        (machines ?? [])
          .filter((m) => m.worker?.id === w.id)
          .map(workstationName)
          .join('، ') || <span className="ds-muted">–</span>,
    },
    ...(factories.length > 1
      ? [
          {
            id: 'factory',
            header: t.factory,
            sortValue: (w: Worker) => w.factoryId,
            cell: (w: Worker) => name(factories.find((f) => f.id === w.factoryId)),
          },
        ]
      : []),
    {
      id: 'state',
      header: t.state,
      cell: (w) =>
        w.isActive ? (
          <StatusChip tone="ok" label={t.active} />
        ) : (
          <StatusChip tone="muted" label={t.stopped} />
        ),
    },
  ];
  return (
    <>
      <div className="ds-toolbar">
        <button type="button" className="ds-btn primary ds-export" onClick={() => setOpen('new')}>
          {t.newWorker}
        </button>
      </div>
      <DataTable
        columns={cols}
        rows={workers ?? []}
        rowKey={(w) => w.id}
        loading={isLoading}
        error={error}
        empty={t.noWorkers}
        onOpen={setOpen}
      />
      {open && <WorkerDrawer worker={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function WorkerDrawer({ worker, onClose }: { worker: Worker | null; onClose: () => void }) {
  const name = useName();
  const factories = useFactoriesFor('production.setup');
  const [chosen, setFactory] = useState('');
  const factoryId = chosen || (factories.length === 1 ? factories[0].id : '');
  const [workerName, setWorkerName] = useState(worker?.name ?? '');
  const [confirm, setConfirm] = useState(false);
  const canEdit = usePermission('production.setup', worker ? { factoryId: worker.factoryId } : {});
  const save = useSetupSave(onClose);
  const setActive = (action: 'activate' | 'deactivate') =>
    save.mutate(() => api(`/production/workers/${worker!.id}/${action}`, { method: 'POST' }));
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={worker?.name ?? t.newWorker}
      chip={worker && !worker.isActive && <StatusChip tone="muted" label={t.stopped} />}
      footer={
        canEdit && (
          <>
            {worker && (
              <button
                type="button"
                className="ds-btn ghost"
                disabled={save.isPending}
                onClick={() => (worker.isActive ? setConfirm(true) : setActive('activate'))}
              >
                {worker.isActive ? t.stop : t.start}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || workerName.trim().length < 2 || (!worker && !factoryId)}
              onClick={() =>
                save.mutate(() =>
                  worker
                    ? api(`/production/workers/${worker.id}`, {
                        method: 'PATCH',
                        json: { name: workerName },
                      })
                    : api('/production/workers', {
                        method: 'POST',
                        json: { factoryId, name: workerName },
                      }),
                )
              }
            >
              {S.md.save}
            </button>
          </>
        )
      }
    >
      {!worker && factories.length > 1 && (
        <SelectField
          label={t.factory}
          value={factoryId}
          placeholder={t.chooseFactory}
          options={factories.map((f) => ({ value: f.id, label: name(f) }))}
          onChange={setFactory}
        />
      )}
      <TextField
        label={t.workerName}
        value={workerName}
        maxLength={80}
        disabled={!canEdit}
        onChange={setWorkerName}
      />
      {worker && (
        <ConfirmDialog
          open={confirm}
          onClose={() => setConfirm(false)}
          title={t.stop}
          message={t.stopWorker}
          confirmLabel={`${t.stop} ${worker.name}`}
          onConfirm={() => setActive('deactivate')}
        />
      )}
    </SideDrawer>
  );
}
