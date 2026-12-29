import { useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { Field, SelectField, TextField } from '../../components/form-fields';
import { SideDrawer } from '../../components/side-drawer';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { useName } from '../../lib/name';
import { usePermission } from '../../lib/permissions';
import {
  WORKSTATION_KINDS,
  useFactoriesFor,
  workstationName,
  type StepGroup,
  type Workstation,
  type WorkstationKind,
} from '../../lib/production';
import { useSetupSave } from './use-save';

const t = S.prod.machines;

/** A machine, table or iron: its number is fixed, its step can move. */
export function WorkstationDrawer({
  machine,
  groups,
  group,
  onClose,
}: {
  machine: Workstation | null;
  groups: StepGroup[];
  group: StepGroup;
  onClose: () => void;
}) {
  const name = useName();
  const factories = useFactoriesFor('production.setup');
  const [chosen, setFactory] = useState(machine?.factoryId ?? '');
  const factoryId = chosen || (factories.length === 1 ? factories[0].id : '');
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<WorkstationKind>(
    machine?.kind ?? (group.stage.no === 6 ? 'IRON' : 'MACHINE'),
  );
  const [stepId, setStep] = useState(machine?.stepId ?? '');
  const [confirm, setConfirm] = useState(false);
  const canEdit = usePermission(
    'production.setup',
    machine ? { factoryId: machine.factoryId } : {},
  );
  const save = useSetupSave(onClose);
  const submit = () =>
    save.mutate(() =>
      machine
        ? api(`/production/workstations/${machine.id}`, { method: 'PATCH', json: { kind, stepId } })
        : api('/production/workstations', {
            method: 'POST',
            json: { factoryId, code, kind, stepId },
          }),
    );
  const setActive = (action: 'activate' | 'deactivate') =>
    save.mutate(() => api(`/production/workstations/${machine!.id}/${action}`, { method: 'POST' }));
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={machine ? workstationName(machine) : t.newMachine}
      chip={machine && !machine.isActive && <StatusChip tone="muted" label={t.stopped} />}
      footer={
        canEdit && (
          <>
            {machine && (
              <button
                type="button"
                className="ds-btn ghost"
                disabled={save.isPending}
                onClick={() => (machine.isActive ? setConfirm(true) : setActive('activate'))}
              >
                {machine.isActive ? t.stop : t.start}
              </button>
            )}
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending || !stepId || (!machine && (!code.trim() || !factoryId))}
              onClick={submit}
            >
              {S.md.save}
            </button>
          </>
        )
      }
    >
      {!machine && factories.length > 1 && (
        <SelectField
          label={t.factory}
          value={factoryId}
          placeholder={t.chooseFactory}
          options={factories.map((f) => ({ value: f.id, label: name(f) }))}
          onChange={setFactory}
        />
      )}
      <TextField
        label={t.number}
        value={machine?.code ?? code}
        ltr
        disabled={!!machine}
        maxLength={20}
        hint={t.numberHint}
        onChange={(v) => setCode(v.toUpperCase())}
      />
      <SelectField
        label={t.kind}
        value={kind}
        disabled={!canEdit}
        options={WORKSTATION_KINDS.map((k) => ({ value: k, label: S.prod.kind[k] }))}
        onChange={(v) => setKind(v as WorkstationKind)}
      />
      <Field label={t.step} hint={machine ? t.stepHint : undefined}>
        <select
          className="ds-input"
          value={stepId}
          disabled={!canEdit}
          onChange={(e) => setStep(e.target.value)}
        >
          <option value="">{t.chooseStep}</option>
          {/* The group being looked at comes first. */}
          {[group, ...groups.filter((g) => g !== group)].map((g) => (
            <optgroup key={g.key} label={g.label}>
              {g.steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {name(s)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      {machine && (
        <ConfirmDialog
          open={confirm}
          onClose={() => setConfirm(false)}
          title={t.stop}
          message={t.stopMachine}
          confirmLabel={`${t.stop} ${workstationName(machine)}`}
          onConfirm={() => setActive('deactivate')}
        />
      )}
    </SideDrawer>
  );
}
