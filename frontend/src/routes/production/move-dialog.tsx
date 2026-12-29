import { useState } from 'react';
import { Link } from 'react-router-dom';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import { usePermission } from '../../lib/permissions';
import type { Part } from '../../lib/production';
import {
  piecesOf,
  useProductionChange,
  type Board,
  type BoardCard,
} from '../../lib/production-board';
import { Choice, NoteField, ProductionDialog } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';

const t = S.prod.move;

/** The sizes of one part that are on the card. */
const boxesOf = (card: BoardCard, part: Part) =>
  card.sizes
    .filter((s) => (s[part] ?? 0) > 0)
    .map((s) => ({ itemId: s.itemId, size: s.size, max: s[part]! }));
const everything = (card: BoardCard, part: Part): Counts =>
  Object.fromEntries(boxesOf(card, part).map((b) => [b.itemId, String(b.max)]));

/** Hands pieces to another stage: the next one, an earlier one, or one further on. */
export function MoveDialog({
  board,
  card,
  toStageId,
  choose,
  onClose,
}: {
  board: Board;
  card: BoardCard;
  /** Where the card was dropped; without it, the next stage. */
  toStageId?: string;
  /** The stage is picked in the dialog: the touch way to send back or skip. */
  choose?: boolean;
  onClose: () => void;
}) {
  const name = useName();
  const from = board.stages.find((s) => s.id === card.stageId)!;
  const at = (no: number) => board.stages.find((s) => s.no === no);
  // Neither here nor the next stage, which has its own button.
  const elsewhere = board.stages.filter((s) => s.id !== from.id && s.no !== from.no + 1);
  const [toId, setTo] = useState(
    toStageId ?? (choose ? (at(from.no - 1) ?? elsewhere[0]) : at(from.no + 1))!.id,
  );
  const to = board.stages.find((s) => s.id === toId)!;
  const [part, setPart] = useState<Part>(
    () => card.parts.find((p) => boxesOf(card, p).length > 0) ?? card.parts[0],
  );
  const [counts, setCounts] = useState(() => everything(card, part));
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState('');
  const mayLink = usePermission('production.setup', { factoryId: card.factoryId });

  const receivers = board.supervisors
    .filter((s) => s.stageId === to.id && s.factoryId === card.factoryId)
    .map((s) => s.user);
  const receiver =
    receivers.find((u) => u.id === picked) ?? (receivers.length === 1 ? receivers[0] : undefined);
  const boxes = boxesOf(card, part);
  const have = boxes.reduce((s, b) => s + b.max, 0);
  const n = totalOf(boxes, counts);
  const back = to.no < from.no;
  const skipped = board.stages.filter((s) => s.no > from.no && s.no < to.no);
  const mustSay = back || skipped.length > 0;

  const save = useProductionChange(() => {
    notifyOk(t.done(piecesOf(n, [part]), name(to)));
    onClose();
  });
  const submit = () =>
    save.mutate({
      path: '/hand-over',
      body: {
        seriesId: card.seriesId,
        itemId: card.itemId,
        part,
        fromStageId: from.id,
        toStageId: to.id,
        supervisorId: receiver!.id,
        note: note.trim() || null,
        lines: linesOf(boxes, counts).filter((l) => l.qty > 0),
      },
    });

  return (
    <ProductionDialog
      seriesNo={card.seriesNo}
      title={back ? t.backTo(name(to)) : t.handTo(name(to))}
      subtitle={t.have(piecesOf(have, [part]), name(from))}
      confirm={back ? t.confirmBack(piecesOf(n, [part])) : t.confirm(piecesOf(n, [part]))}
      ready={n > 0 && countsOk(boxes, counts) && !!receiver && (!mustSay || note.trim().length > 0)}
      busy={save.isPending}
      onConfirm={submit}
      onClose={onClose}
    >
      {choose && (
        <Choice
          label={t.where}
          options={elsewhere.map((s) => ({ value: s.id, label: name(s) }))}
          value={to.id}
          onChange={setTo}
        />
      )}
      {mustSay && (
        <p className="pm-warn" role="status">
          {back ? t.isBack : t.isSkip(skipped.map((s) => name(s)).join(S.prod.and))}
        </p>
      )}
      {!back && card.step && (
        <p className="pm-warn" role="status">
          {t.unfinished(card.step.open, name(card.step))}
        </p>
      )}
      {card.parts.length > 1 && (
        <Choice
          label={t.which}
          options={card.parts
            .filter((p) => boxesOf(card, p).length > 0)
            .map((p) => ({ value: p, label: S.prod.part[p] }))}
          value={part}
          onChange={(p) => {
            setPart(p as Part);
            setCounts(everything(card, p as Part));
          }}
        />
      )}
      <SizeBoxes label={t.howMany} boxes={boxes} value={counts} onChange={setCounts} />
      {receivers.length > 0 ? (
        <Choice
          label={t.receiver}
          options={receivers.map((u) => ({ value: u.id, label: name(u) }))}
          value={receiver?.id ?? ''}
          onChange={setPicked}
        />
      ) : (
        <p className="pm-warn" role="status">
          {t.noReceiver(name(to))}{' '}
          {mayLink ? (
            <Link to="/production/machines?tab=supervisors">{t.linkOne}</Link>
          ) : (
            t.askToLink
          )}
        </p>
      )}
      <NoteField
        label={mustSay ? t.why : t.note}
        placeholder={mustSay ? t.whyPh : t.notePh}
        value={note}
        onChange={setNote}
      />
      <p className="pm-left">
        {have - n > 0 ? t.left(piecesOf(have - n, [part]), name(from)) : t.nothingLeft(name(from))}
      </p>
    </ProductionDialog>
  );
}
