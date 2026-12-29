import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { TextField } from '../../components/form-fields';
import { NameFields } from '../../components/name-fields';
import { SideDrawer } from '../../components/side-drawer';
import { StatusChip } from '../../components/status-chip';
import { S } from '../../i18n';
import { api } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { initNames, nameBody, namesOk, useName } from '../../lib/name';
import { usePermissions } from '../../lib/permissions';
import {
  PARTS,
  stageHasSteps,
  useStages,
  type Part,
  type Stage,
  type Step,
} from '../../lib/production';
import { useSetupSave } from './use-save';

const t = S.prod.machines;

type Sel =
  { kind: 'stage'; stage: Stage } | { kind: 'step'; stage: Stage; part: Part; step: Step | null };

/** المراحل والخطوات: the seven stages in their fixed order, with the steps of each part. */
export function StagesTab() {
  const name = useName();
  const { data: stages, isLoading } = useStages();
  const { data: mine } = usePermissions();
  const [sel, setSel] = useState<Sel | null>(null);
  const save = useSetupSave();
  // One list for the company: the server wants the key for every factory, not for one of them.
  const canEdit = !!mine
    ?.find((p) => p.key === 'production.setup')
    ?.scopes.some((s) => s.type === 'ALL');
  const move = (stage: Stage, part: Part, steps: Step[], from: number, to: number) => {
    const ids = steps.map((s) => s.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    save.mutate(() =>
      api('/production/steps/order', {
        method: 'PUT',
        json: { stageId: stage.id, part, stepIds: ids },
      }),
    );
  };
  return (
    <>
      {!canEdit && <p className="ds-muted">{t.companyWide}</p>}
      {isLoading && <div className="ds-skel" style={{ height: 160 }} />}
      {stages?.map((stage) => (
        <section key={stage.id} className="ds-panel" style={{ marginBottom: 14 }}>
          <div className="ds-sech">
            <h2>
              {formatNumber(stage.no)}. {name(stage)}{' '}
              <small className="ds-muted">{t.lateDays(stage.lateAfterDays)}</small>
            </h2>
            {canEdit && (
              <button
                type="button"
                className="ds-btn sm"
                onClick={() => setSel({ kind: 'stage', stage })}
              >
                {t.editStage}
              </button>
            )}
          </div>
          {stageHasSteps(stage) && (
            <div className="ds-two">
              {PARTS.map((part) => {
                const steps = stage.steps.filter((s) => s.part === part);
                return (
                  <div key={part}>
                    <h3>{S.prod.part[part]}</h3>
                    {steps.length === 0 && <p className="ds-muted">{t.noSteps}</p>}
                    <ol className="ds-steps">
                      {steps.map((step, i) => (
                        <li key={step.id}>
                          <span>{name(step)}</span>
                          {!step.isActive && <StatusChip tone="muted" label={t.stopped} />}
                          {canEdit && (
                            <span className="ds-row">
                              <button
                                type="button"
                                className="ds-btn sm ghost"
                                aria-label={`${t.up}: ${name(step)}`}
                                disabled={i === 0 || save.isPending}
                                onClick={() => move(stage, part, steps, i, i - 1)}
                              >
                                <IconChevronUp size={16} aria-hidden />
                              </button>
                              <button
                                type="button"
                                className="ds-btn sm ghost"
                                aria-label={`${t.down}: ${name(step)}`}
                                disabled={i === steps.length - 1 || save.isPending}
                                onClick={() => move(stage, part, steps, i, i + 1)}
                              >
                                <IconChevronDown size={16} aria-hidden />
                              </button>
                              <button
                                type="button"
                                className="ds-btn sm"
                                aria-label={`${S.md.edit}: ${name(step)}`}
                                onClick={() => setSel({ kind: 'step', stage, part, step })}
                              >
                                {S.md.edit}
                              </button>
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                    {canEdit && (
                      <button
                        type="button"
                        className="ds-btn sm ghost"
                        onClick={() => setSel({ kind: 'step', stage, part, step: null })}
                      >
                        {t.newStep}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}
      {sel?.kind === 'stage' && <StageDrawer stage={sel.stage} onClose={() => setSel(null)} />}
      {sel?.kind === 'step' && <StepDrawer {...sel} onClose={() => setSel(null)} />}
    </>
  );
}

function StageDrawer({ stage, onClose }: { stage: Stage; onClose: () => void }) {
  const name = useName();
  const [names, setNames] = useState(initNames(stage));
  const [late, setLate] = useState(String(stage.lateAfterDays));
  const lateAfterDays = Number(late);
  const lateOk = Number.isInteger(lateAfterDays) && lateAfterDays >= 1 && lateAfterDays <= 60;
  const save = useSetupSave(onClose);
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={name(stage)}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={save.isPending || !namesOk(names) || !lateOk}
          onClick={() =>
            save.mutate(() =>
              api(`/production/stages/${stage.id}`, {
                method: 'PATCH',
                json: { ...nameBody(names), lateAfterDays },
              }),
            )
          }
        >
          {S.md.save}
        </button>
      }
    >
      <NameFields value={names} onChange={setNames} />
      <TextField
        label={t.lateAfter}
        value={late}
        ltr
        type="number"
        inputMode="numeric"
        min={1}
        max={60}
        hint={t.lateHint}
        onChange={setLate}
      />
    </SideDrawer>
  );
}

function StepDrawer({
  stage,
  part,
  step,
  onClose,
}: {
  stage: Stage;
  part: Part;
  step: Step | null;
  onClose: () => void;
}) {
  const name = useName();
  const [names, setNames] = useState(initNames(step));
  const [confirm, setConfirm] = useState(false);
  const save = useSetupSave(onClose);
  const setActive = (action: 'activate' | 'deactivate') =>
    save.mutate(() => api(`/production/steps/${step!.id}/${action}`, { method: 'POST' }));
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={step ? name(step) : t.newStep}
      subtitle={`${name(stage)} · ${S.prod.part[part]}`}
      chip={step && !step.isActive && <StatusChip tone="muted" label={t.stopped} />}
      footer={
        <>
          {step && (
            <button
              type="button"
              className="ds-btn ghost"
              disabled={save.isPending}
              onClick={() => (step.isActive ? setConfirm(true) : setActive('activate'))}
            >
              {step.isActive ? t.stop : t.start}
            </button>
          )}
          <button
            type="button"
            className="ds-btn primary"
            disabled={save.isPending || !namesOk(names)}
            onClick={() =>
              save.mutate(() =>
                step
                  ? api(`/production/steps/${step.id}`, { method: 'PATCH', json: nameBody(names) })
                  : api('/production/steps', {
                      method: 'POST',
                      json: { stageId: stage.id, part, ...nameBody(names) },
                    }),
              )
            }
          >
            {S.md.save}
          </button>
        </>
      }
    >
      <NameFields value={names} onChange={setNames} />
      {step && (
        <ConfirmDialog
          open={confirm}
          onClose={() => setConfirm(false)}
          title={t.stop}
          message={t.stopStep}
          confirmLabel={`${t.stop} ${name(step)}`}
          onConfirm={() => setActive('deactivate')}
        />
      )}
    </SideDrawer>
  );
}
