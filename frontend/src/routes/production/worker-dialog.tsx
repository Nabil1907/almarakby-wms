import { Modal } from '@mantine/core';
import { LoadError } from '../../components/load-error';
import { S } from '../../i18n';
import { notifyOk } from '../../lib/notify';
import { useWorkers, workstationName, type WorkstationKind } from '../../lib/production';
import { useSetWorker } from '../../lib/production-output';

const t = S.prod.worker;

export interface MachineToStaff {
  id: string;
  factoryId: string;
  code: string;
  kind: WorkstationKind;
  worker: { id: string; name: string } | null;
}

/** PS-12: one tap on the machine opens this, the second tap puts the craftsman on it. */
export function WorkerDialog({
  machine: m,
  step,
  onClose,
}: {
  machine: MachineToStaff;
  step: string;
  onClose: () => void;
}) {
  const { data, error } = useWorkers();
  const workers = (data ?? []).filter((w) => w.factoryId === m.factoryId);
  const save = useSetWorker();
  const pick = (workerId: string | null, name?: string) => {
    if (workerId === (m.worker?.id ?? null)) return onClose();
    save.mutate(
      { id: m.id, workerId },
      {
        onSuccess: () => {
          notifyOk(name ? t.done(name, workstationName(m)) : t.empty(workstationName(m)));
          onClose();
        },
      },
    );
  };
  return (
    <Modal
      opened
      onClose={onClose}
      centered
      size={540}
      zIndex={500}
      closeButtonProps={{ 'aria-label': S.common.close, size: 44 }}
      title={
        <span className="pm-head">
          <b>
            {workstationName(m)} · {step}
          </b>
          <span>{t.sub}</span>
        </span>
      }
    >
      <div className="pm-field" role="group" aria-label={t.who}>
        <div className="pm-label">{t.who}</div>
        {error && <LoadError error={error} />}
        <div className="pm-choice">
          {workers.map((w) => (
            <button
              key={w.id}
              type="button"
              aria-pressed={w.id === m.worker?.id}
              className={w.id === m.worker?.id ? 'on' : ''}
              disabled={save.isPending}
              onClick={() => pick(w.id, w.name)}
            >
              {w.name}
            </button>
          ))}
          {m.worker && (
            <button type="button" disabled={save.isPending} onClick={() => pick(null)}>
              {t.nobody}
            </button>
          )}
        </div>
        {data && workers.length === 0 && <p className="pm-warn">{t.none}</p>}
      </div>
    </Modal>
  );
}
