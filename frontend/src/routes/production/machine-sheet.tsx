import { Modal } from '@mantine/core';
import { useState } from 'react';
import { LoadError } from '../../components/load-error';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import {
  useWorkers,
  workstationName,
  type StepGroup,
  type Workstation,
} from '../../lib/production';
import {
  useSaveOutput,
  useSetWorker,
  useWeekly,
  type OutputLine,
  type Sheet,
  type SheetQuery,
  type Week,
} from '../../lib/production-output';
import { Choice } from './production-dialog';
import { TakeFromDialog, loweredOf } from './take-from-dialog';
import { SizeBoxes, countIn, countsOk, linesOf, type Counts } from './size-boxes';

const t = S.prod.phone;

/** One machine on a phone: who is on it, which series, and how many of each size it made this week. */
export function MachineSheet({
  machine: m,
  group,
  onClose,
}: {
  machine: Workstation;
  group: StepGroup;
  onClose: () => void;
}) {
  const name = useName();
  const { data: workers, error: workersError } = useWorkers();
  const [workerId, setWorkerId] = useState(m.worker?.id ?? '');
  const [series, setSeries] = useState('');
  const [seriesId, itemId] = series.split('_');
  const query: SheetQuery = {
    factoryId: m.factoryId,
    stageId: group.stage.id,
    part: group.part,
    week: undefined,
    seriesId: seriesId || undefined,
    itemId: itemId || undefined,
  };
  const { data, error, isPlaceholderData } = useWeekly(query);
  const sheet = data?.sheet;
  const shown = sheet && `${sheet.seriesId}_${sheet.itemId}`;
  const twins = (id: string) => data!.models.filter((x) => x.seriesId === id).length > 1;
  return (
    <Modal
      opened
      onClose={onClose}
      size="100%"
      zIndex={500}
      classNames={{ inner: 'pt-bottom', content: 'pt-sheet' }}
      closeButtonProps={{ 'aria-label': S.common.close, size: 44 }}
      title={
        <span className="pm-head">
          <b>
            {workstationName(m)} · {name(m.step)}
          </b>
          <span>{group.label}</span>
        </span>
      }
    >
      <div className="pm-form">
        {(error ?? workersError) && <LoadError error={error ?? workersError} />}
        <Choice
          label={S.prod.worker.who}
          value={workerId}
          onChange={setWorkerId}
          options={(workers ?? [])
            .filter((w) => w.factoryId === m.factoryId)
            .map((w) => ({ value: w.id, label: w.name }))}
        />
        {data &&
          (sheet ? (
            <>
              <Choice
                label={S.prod.output.series}
                value={series || shown!}
                onChange={setSeries}
                options={data.models.map((x) => ({
                  value: `${x.seriesId}_${x.itemId}`,
                  label: twins(x.seriesId) ? `${x.seriesNo} · ${name(x.model)}` : x.seriesNo,
                }))}
              />
              <Made
                // Another series starts with its own numbers.
                key={shown}
                machine={m}
                workerId={workerId}
                sheet={sheet}
                week={data.week}
                query={query}
                waiting={isPlaceholderData}
                onDone={onClose}
              />
            </>
          ) : (
            <p className="pm-warn">{S.prod.output.noSeries}</p>
          ))}
      </div>
    </Modal>
  );
}

function Made({
  machine: m,
  workerId,
  sheet,
  week,
  query,
  waiting,
  onDone,
}: {
  machine: Workstation;
  workerId: string;
  sheet: Sheet;
  week: Week;
  query: SheetQuery;
  waiting: boolean;
  onDone: () => void;
}) {
  const [typed, setTyped] = useState<Counts>({});
  const [asking, setAsking] = useState(false);
  const setWorker = useSetWorker();
  const save = useSaveOutput(query);
  const row = sheet.rows.find((r) => r.workstation.id === m.id && r.step.id === m.stepId);
  const qtyOf = (id: string) => row?.cells[id]?.qty ?? 0;
  const boxes = sheet.sizes
    .filter((s) => s.reached > 0 || qtyOf(s.itemId) > 0)
    .map((s) => ({
      itemId: s.itemId,
      size: s.size,
      // What the other machines and weeks made of the size is not left for this one.
      max: qtyOf(s.itemId) + Math.max(0, s.reached - (sheet.done[m.stepId]?.[s.itemId] ?? 0)),
    }));
  const value = Object.fromEntries(
    boxes.map((b) => [b.itemId, typed[b.itemId] ?? String(qtyOf(b.itemId))]),
  );
  const lines = linesOf(boxes, value).filter((l) => l.qty !== qtyOf(l.itemId));
  const lowered = lines.flatMap((l) =>
    loweredOf(
      l.itemId,
      boxes.find((b) => b.itemId === l.itemId)!.size,
      row?.cells[l.itemId],
      l.qty,
    ),
  );
  const newWorker = workerId !== (m.worker?.id ?? '');
  const raises = lines.some((l) => l.qty > qtyOf(l.itemId));
  const ready =
    !waiting &&
    (!raises || !!workerId) &&
    boxes.every((b) => !Number.isNaN(countIn(value, b.itemId))) &&
    (countsOk(boxes, value) || !raises) &&
    (newWorker || lines.length > 0);
  const busy = setWorker.isPending || save.isPending;

  const confirm = async (take: Record<string, OutputLine['takeFrom']> = {}) => {
    try {
      // First the craftsman: what is written after that counts for them.
      if (newWorker) await setWorker.mutateAsync({ id: m.id, workerId });
      if (lines.length > 0)
        await save.mutateAsync({
          workstationId: m.id,
          stepId: m.stepId,
          seriesId: sheet.seriesId,
          itemId: sheet.itemId,
          week: week.from,
          reason: null,
          lines: lines.map((l) => ({ ...l, takeFrom: take[l.itemId] })),
        });
    } catch {
      return; // The error is already on the screen, and what was typed stays.
    }
    notifyOk(t.done(workstationName(m)));
    onDone();
  };
  return (
    <form
      className="pm-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || busy) return;
        if (lowered.length > 0) setAsking(true);
        else void confirm();
      }}
    >
      {sheet.isClosed ? (
        <p className="pm-warn">{S.prod.output.closed}</p>
      ) : (
        <SizeBoxes label={t.howMany} boxes={boxes} value={value} onChange={setTyped} />
      )}
      {raises && !workerId && <p className="pm-warn">{t.whoFirst}</p>}
      <div className="pm-acts">
        <button type="submit" className="ds-btn ok" disabled={!ready || busy}>
          {t.confirm}
        </button>
      </div>
      {asking && (
        <TakeFromDialog
          machine={workstationName(m)}
          lowered={lowered}
          onConfirm={(take) => {
            setAsking(false);
            void confirm(take);
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </form>
  );
}
