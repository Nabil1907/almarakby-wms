import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { S } from '../i18n';
import { api } from '../lib/api';
import { formatQty } from '../lib/format';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import {
  ROLL_TONE,
  docTypeLabel,
  fetchBlob,
  moveTypeLabel,
  openBlob,
  useRefName,
  useRoll,
  type RollRow,
} from '../lib/stock';
import { ConfirmDialog } from './confirm-dialog';
import { Ltr } from './doc-no';
import { PagePending } from './load-error';
import { InfoGrid } from './info-grid';
import { QtyInput } from './qty-input';
import { SideDrawer } from './side-drawer';
import { StatusChip } from './status-chip';
import { Timeline } from './timeline';

/** The chips of a roll: its status, "partial" when part of it was used, and "remnant" when marked by hand. */
export function RollChips({
  roll,
}: {
  roll: Pick<RollRow, 'status' | 'isPartial' | 'isRemnant' | 'lengthPending'>;
}) {
  const t = S.stk;
  return (
    <span className="ds-row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {roll.status !== 'AVAILABLE' && (
        <StatusChip tone={ROLL_TONE[roll.status]} label={t.rollStatus[roll.status]} />
      )}
      {roll.lengthPending && <StatusChip tone="warn" label={S.cyc.kg.pending} />}
      {roll.status === 'AVAILABLE' &&
        !roll.lengthPending &&
        (roll.isPartial ? (
          <StatusChip tone="tape" label={t.partial} />
        ) : (
          <StatusChip tone="ok" label={t.full} />
        ))}
      {roll.isRemnant && <StatusChip tone="navy" label={t.remnant} />}
    </span>
  );
}

/** Roll details: info, history timeline, "mark as remnant" and "print label" (each only with its permission). */
export function RollDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = S.stk;
  const qc = useQueryClient();
  const name = useName();
  const itemName = useRefName();
  const { data: roll, error } = useRoll(id);
  const scope = roll ? { warehouseId: roll.warehouseId, factoryId: roll.factoryId } : undefined;
  const canRemnant = usePermission('rolls.mark_remnant', scope);
  const canLabel = usePermission('labels.print', scope);
  const canMeasure = usePermission('rolls.set_length', scope);
  const [measuring, setMeasuring] = useState(false);
  const [length, setLength] = useState('');
  const [confirm, setConfirm] = useState(false);
  const remnant = useMutation({
    mutationFn: (on: boolean) => api(`/rolls/${id}/remnant`, { method: 'POST', json: { on } }),
    onSuccess: async (_d, on) => {
      await qc.invalidateQueries({ queryKey: ['stk'] });
      notifyOk(on ? t.roll.remnantDone : t.roll.remnantCleared);
    },
  });
  const measure = useMutation({
    mutationFn: () =>
      api(`/rolls/${id}/length`, { method: 'POST', json: { length: length.trim() } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['stk'] });
      notifyOk(S.cyc.kg.saved);
    },
  });
  const print = useMutation({
    mutationFn: async () => openBlob(await fetchBlob(`/labels/rolls?ids=${id}`)),
    onSuccess: () => notifyOk(t.roll.printed),
  });
  if (!roll) {
    return (
      <SideDrawer open onClose={onClose} title={t.roll.title}>
        <PagePending error={error} />
      </SideDrawer>
    );
  }
  const unit = roll.item.unit;
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={
        <>
          {t.roll.title} <Ltr>{roll.code}</Ltr>
        </>
      }
      chip={<RollChips roll={roll} />}
      footer={
        <>
          {canMeasure && roll.lengthPending && roll.status === 'AVAILABLE' && (
            <button type="button" className="ds-btn primary" onClick={() => setMeasuring(true)}>
              {S.cyc.kg.set}
            </button>
          )}
          {canLabel && (
            <button
              type="button"
              className="ds-btn"
              disabled={print.isPending}
              onClick={() => print.mutate()}
            >
              {t.roll.printLabel}
            </button>
          )}
          {canRemnant && roll.status === 'AVAILABLE' && !roll.lengthPending && (
            <button
              type="button"
              className="ds-btn"
              disabled={remnant.isPending}
              onClick={() => (roll.isRemnant ? remnant.mutate(false) : setConfirm(true))}
            >
              {roll.isRemnant ? t.roll.clearRemnant : t.roll.markRemnant}
            </button>
          )}
        </>
      }
    >
      <InfoGrid
        items={[
          {
            label: t.roll.item,
            value: (
              <>
                {itemName(roll.item)}{' '}
                <small className="ds-muted">
                  <Ltr>{roll.item.code}</Ltr>
                </small>
              </>
            ),
          },
          { label: t.roll.lot, value: roll.lot ? <Ltr>{roll.lot}</Ltr> : '—' },
          {
            label: t.roll.warehouse,
            value: (
              <>
                {name(roll.warehouse)}
                {roll.ownerCustomer && (
                  <small className="ds-muted">
                    <br />
                    {t.drawer.customerMaterial}: {name(roll.ownerCustomer)}
                  </small>
                )}
              </>
            ),
          },
          { label: t.roll.location, value: roll.location ? name(roll.location) : '—' },
          ...(roll.lengthPending
            ? []
            : [
                {
                  label: t.roll.remaining,
                  value: (
                    <b>
                      {formatQty(roll.remainingLength)} {name(unit)}
                    </b>
                  ),
                },
                {
                  label: t.roll.original,
                  value: `${formatQty(roll.originalLength)} ${name(unit)}`,
                },
              ]),
          ...(roll.weightKg
            ? [{ label: S.cyc.kg.weight, value: <b>{formatQty(roll.weightKg)}</b> }]
            : []),
          ...(roll.supplierLength
            ? [
                {
                  label: t.roll.supplierLength,
                  value: `${formatQty(roll.supplierLength)} ${name(unit)}`,
                },
              ]
            : []),
        ]}
      />
      <h3>{t.roll.history}</h3>
      <Timeline
        events={roll.history.map((h) => ({
          at: h.occurredAt,
          to: `/moves?doc=${h.document.id}`,
          text: (
            <>
              {moveTypeLabel(h.type)} <Ltr>{h.document.docNo ?? docTypeLabel(h.document.type)}</Ltr>{' '}
              ·{' '}
              <Ltr>
                {Number(h.qty) > 0 ? '+' : ''}
                {formatQty(h.qty)}
              </Ltr>{' '}
              · {name(h.user)}
            </>
          ),
        }))}
      />
      <ConfirmDialog
        open={measuring}
        onClose={() => setMeasuring(false)}
        title={S.cyc.kg.set}
        message={
          <>
            {S.cyc.kg.setWhy}
            <QtyInput
              label={S.cyc.kg.length}
              unit={name(unit)}
              value={length}
              onChange={setLength}
            />
          </>
        }
        confirmLabel={S.cyc.kg.set}
        danger={false}
        ready={Number(length) > 0}
        onConfirm={() => measure.mutate()}
      />
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t.roll.markRemnant}
        message={t.roll.confirmRemnantText}
        confirmLabel={t.roll.confirmRemnant}
        danger={false}
        onConfirm={() => remnant.mutate(true)}
      />
    </SideDrawer>
  );
}
