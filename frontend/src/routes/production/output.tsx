import { useState } from 'react';
import { EmptyState } from '../../components/empty-state';
import { useUrlFilters } from '../../components/filter-toolbar';
import { LoadError } from '../../components/load-error';
import { Ltr } from '../../components/doc-no';
import { PageHeader } from '../../components/page-header';
import { PrintButton } from '../../components/print-button';
import { S } from '../../i18n';
import { qs } from '../../lib/master-data';
import { useName } from '../../lib/name';
import { useIsPhone } from '../../lib/phone';
import { usePermission } from '../../lib/permissions';
import {
  stepGroups,
  useFactoriesFor,
  useStages,
  workstationName,
  type StepGroup,
} from '../../lib/production';
import {
  useSaveOutput,
  useWeekly,
  type OutputLine,
  type Sheet,
  type SheetModel,
  type SheetQuery,
  type SheetRow,
  type Week,
} from '../../lib/production-output';
import { Chip } from './chip';
import { OutputCell, walkCells } from './output-cell';
import { NoteField } from './production-dialog';
import { RecordOutput } from './record-output';
import { TakeFromDialog, loweredOf, type Lowered } from './take-from-dialog';
import { WeekNav, weekText } from './week-nav';
import { WorkerDialog, type MachineToStaff } from './worker-dialog';

const t = S.prod.output;
const VIEW = ['production.view'];
/** The columns of the paper; a size outside them gets its own column when a series has it. */
const PAPER_SIZES = Array.from({ length: 11 }, (_, i) => String(44 + i * 2));

/** الإنتاج الأسبوعي: the paper sheet of one stage and one series, a row for each machine. */
export function OutputRoute() {
  return useIsPhone() ? <RecordOutput /> : <WeeklySheet />;
}

function WeeklySheet() {
  const name = useName();
  const { get, set } = useUrlFilters();
  const { data: stages, error: stagesError } = useStages();
  const factories = useFactoriesFor('production.view');
  const factory = factories.find((f) => f.id === get('factoryId')) ?? factories[0];
  const groups = stepGroups(stages);
  const group = groups.find((g) => g.key === get('group')) ?? groups[0];
  const [seriesId, itemId] = get('series').split('_');
  const query: SheetQuery | null =
    factory && group
      ? {
          factoryId: factory.id,
          stageId: group.stage.id,
          part: group.part,
          week: get('week') || undefined,
          seriesId: seriesId || undefined,
          itemId: itemId || undefined,
        }
      : null;
  const { data, error, isPlaceholderData } = useWeekly(query);
  const week = data?.week;
  const sheet = data?.sheet;
  const fileName = `production-week-${week?.from}`;
  /** The paper holds the whole stage, both parts and every series. */
  const paper = (blank?: string) =>
    `/production/output/weekly/pdf${qs({
      factoryId: factory?.id,
      stageId: group?.stage.id,
      week: week?.from,
      blank,
    })}`;

  return (
    <>
      <PageHeader
        title={t.title}
        subtitle={week && `${weekText(week)}. ${week.isCurrent ? t.sub : t.subEnded}`}
        actions={
          week &&
          group &&
          factory && (
            <>
              <PrintButton label={t.print} path={paper()} fileName={fileName} perms={VIEW} />
              <PrintButton
                label={t.printBlank}
                path={paper('1')}
                fileName={fileName}
                perms={VIEW}
              />
            </>
          )
        }
      />
      <div className="ds-toolbar">
        {factories.length > 1 &&
          factories.map((f) => (
            <Chip
              key={f.id}
              on={f === factory}
              label={name(f)}
              onClick={() => set('factoryId', f.id)}
            />
          ))}
        {week && <WeekNav week={week} onChange={(w) => set('week', w)} />}
      </div>
      <div className="ds-toolbar">
        {groups.map((g) => (
          <Chip key={g.key} on={g === group} label={g.label} onClick={() => set('group', g.key)} />
        ))}
      </div>
      {(error ?? stagesError) ? (
        <LoadError error={error ?? stagesError} />
      ) : (
        data &&
        group &&
        factory && (
          // While another sheet is on its way, the old one is only looked at.
          <div className={isPlaceholderData ? 'pw-wait' : undefined}>
            {data.models.length > 0 && (
              <SeriesChips
                models={data.models}
                sheet={sheet ?? null}
                onPick={(m) => set('series', `${m.seriesId}_${m.itemId}`)}
              />
            )}
            {sheet ? (
              <SheetTable
                key={`${sheet.seriesId}_${sheet.itemId}_${group.key}_${week!.from}`}
                sheet={sheet}
                week={week!}
                group={group}
                factoryId={factory.id}
                query={query}
              />
            ) : (
              <EmptyState>{week!.isCurrent ? t.noSeries : t.noOutput}</EmptyState>
            )}
          </div>
        )
      )}
    </>
  );
}

/** A series with two models has a chip for each, told apart by the colour's name. */
function SeriesChips({
  models,
  sheet,
  onPick,
}: {
  models: SheetModel[];
  sheet: Sheet | null;
  onPick: (m: SheetModel) => void;
}) {
  const name = useName();
  return (
    <div className="ds-toolbar pw-series" role="group" aria-label={t.series}>
      <span className="pm-label">{t.series}</span>
      {models.map((m) => {
        const on = sheet?.seriesId === m.seriesId && sheet.itemId === m.itemId;
        const twins = models.filter((x) => x.seriesId === m.seriesId).length > 1;
        return (
          <button
            key={`${m.seriesId}_${m.itemId}`}
            type="button"
            aria-pressed={on}
            className={`ds-chipbtn sq${on ? ' on' : ''}`}
            onClick={() => onPick(m)}
          >
            <Ltr>{m.seriesNo}</Ltr>
            {twins && ` · ${name(m.model)}`}
          </button>
        );
      })}
    </div>
  );
}

function SheetTable({
  sheet,
  week,
  group,
  factoryId,
  query,
}: {
  sheet: Sheet;
  week: Week;
  group: StepGroup;
  factoryId: string;
  query: SheetQuery | null;
}) {
  const name = useName();
  const mayRecord = usePermission('production.output', { factoryId });
  const mayCorrect = usePermission('production.correct', { factoryId });
  const [reason, setReason] = useState('');
  const [staffing, setStaffing] = useState<{ machine: MachineToStaff; step: string } | null>(null);
  /** A lower number waits here until it is chosen whose pieces go. */
  const [asking, setAsking] = useState<{
    machine: string;
    lowered: Lowered[];
    answer: (takeFrom: OutputLine['takeFrom'] | null) => void;
  } | null>(null);
  const save = useSaveOutput(query);
  const mayWrite =
    !sheet.isClosed && (week.isCurrent ? mayRecord : mayCorrect && reason.trim().length > 1);

  const bySize = new Map(sheet.sizes.map((s) => [s.size, s]));
  const columns = [...new Set([...PAPER_SIZES, ...bySize.keys()])].sort(
    (a, b) => Number(a) - Number(b),
  );
  const doneOf = (r: SheetRow, sizeId: string) => sheet.done[r.step.id]?.[sizeId] ?? 0;
  const write = (r: SheetRow, sizeId: string, size: string) => async (qty: number) => {
    const lowered = loweredOf(sizeId, size, r.cells[sizeId], qty);
    const takeFrom =
      lowered.length === 0
        ? undefined
        : await new Promise<OutputLine['takeFrom'] | null>((answer) =>
            setAsking({ machine: workstationName(r.workstation), lowered, answer }),
          );
    // Closed without an answer: the box goes back to its number.
    if (takeFrom === null) return;
    await save.mutateAsync({
      workstationId: r.workstation.id,
      stepId: r.step.id,
      seriesId: sheet.seriesId,
      itemId: sheet.itemId,
      week: week.from,
      reason: week.isCurrent ? null : reason.trim(),
      lines: [{ itemId: sizeId, qty, takeFrom }],
    });
  };
  const answer = (takeFrom: OutputLine['takeFrom'] | null) => {
    asking?.answer(takeFrom);
    setAsking(null);
  };

  return (
    <>
      {sheet.isClosed && <p className="pm-warn pw-gap">{t.closed}</p>}
      {!week.isCurrent && !sheet.isClosed && mayCorrect && (
        <div className="pw-gap pw-reason">
          <NoteField
            label={t.reason}
            placeholder={t.reasonPh}
            value={reason}
            onChange={setReason}
          />
        </div>
      )}
      <div className="ds-tbl pw-sheet">
        <table onKeyDown={walkCells}>
          <colgroup>
            <col className="st" />
            <col className="wh" />
            {columns.map((c) => (
              <col key={c} />
            ))}
            <col className="to" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{group.stage.no === 6 ? name(group.stage) : t.step}</th>
              <th scope="col">{t.now}</th>
              {columns.map((c) => (
                <th key={c} scope="col" className="c">
                  {c}
                </th>
              ))}
              <th scope="col" className="c">
                {t.total}
              </th>
            </tr>
            <tr className="need">
              <th scope="row" colSpan={2}>
                {t.required}
              </th>
              {columns.map((c) => (
                <td key={c} className="c">
                  {bySize.get(c)?.required || ''}
                </td>
              ))}
              <td className="c">
                <b>{sheet.sizes.reduce((s, x) => s + x.required, 0)}</b>
              </td>
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((r, i) => {
              const m = r.workstation;
              const first = sheet.rows[i - 1]?.step.id !== r.step.id;
              const cells = Object.values(r.cells);
              const before = cells.reduce((s, c) => s + c.before, 0);
              return (
                <tr key={`${m.id}_${r.step.id}`} className={first ? 'first' : undefined}>
                  <th scope="row">
                    {first && (
                      <span className="pw-step">
                        <span className="ds-muted">{r.stepNo}</span>
                        {name(r.step)}
                      </span>
                    )}
                  </th>
                  <td>
                    <button
                      type="button"
                      className={`pw-who${m.worker || !r.open ? '' : ' none'}`}
                      disabled={!r.open || !mayRecord}
                      onClick={() =>
                        setStaffing({ machine: { ...m, factoryId }, step: name(r.step) })
                      }
                    >
                      <b>{!r.open ? t.moved : (m.worker?.name ?? t.choose)}</b>
                      <small>{workstationName(m)}</small>
                    </button>
                  </td>
                  {columns.map((c) => {
                    const size = bySize.get(c);
                    if (!size) return <td key={c} />;
                    const cell = r.cells[size.itemId] ?? { qty: 0, before: 0 };
                    const made = doneOf(r, size.itemId);
                    // Without a craftsman, or on an old step, a number can still be lowered.
                    const mayRaise = r.open && (!week.isCurrent || !!m.worker) && size.reached > 0;
                    return (
                      <td key={c} className="c">
                        <OutputCell
                          label={`${name(r.step)}, ${workstationName(m)}, ${S.prod.card.size} ${c}`}
                          qty={cell.qty}
                          before={cell.before}
                          max={mayRaise ? cell.qty + Math.max(0, size.reached - made) : cell.qty}
                          done={size.required > 0 && made >= size.required}
                          disabled={!mayWrite || (!mayRaise && cell.qty === 0)}
                          onSave={write(r, size.itemId, c)}
                        />
                      </td>
                    );
                  })}
                  <td className="c">
                    <b className="pw-sum">{cells.reduce((s, c) => s + c.qty, 0)}</b>
                    {before > 0 && <small>{t.before(before)}</small>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {sheet.rows.length === 0 && <p className="ds-empty">{t.noMachines}</p>}
      </div>
      {asking && (
        <TakeFromDialog
          machine={asking.machine}
          lowered={asking.lowered}
          onConfirm={(take) => answer(take[asking.lowered[0].itemId])}
          onClose={() => answer(null)}
        />
      )}
      {staffing && <WorkerDialog {...staffing} onClose={() => setStaffing(null)} />}
    </>
  );
}
