import { IconArrowBackUp, IconCheck, IconCircleCheck, IconScan } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Ltr } from '../../components/doc-no';
import { LoadError } from '../../components/load-error';
import { S } from '../../i18n';
import { ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-store';
import { formatAgo, formatTime } from '../../lib/format';
import { useItemName, useName } from '../../lib/name';
import { useAnyPermission, usePermission } from '../../lib/permissions';
import { PARTS } from '../../lib/production';
import {
  cardLink,
  piecesOf,
  useProductionCard,
  useProductionChange,
  type MoveKind,
} from '../../lib/production-board';
import {
  SCAN_KEY,
  scanActions,
  useScan,
  type Place,
  type ScanAnswer,
} from '../../lib/production-scan';
import { PhoneTabs } from './phone-tabs';
import { Choice } from './production-dialog';
import { SizeBoxes, countsOk, linesOf, totalOf, type Counts } from './size-boxes';
import { StoreDialog } from './store-dialog';
import { UndoMove } from './undo-dialog';

const t = S.prod.scan;

/** What the last press did. */
interface Done {
  title: string;
  sub: string;
  at: Date;
  /** The kind of move that can be taken back from here. */
  undo: MoveKind | null;
}

/** /c/<code>: what a scanned card opens. It only shows where the pieces are; a press moves them. */
export function ScanPageRoute() {
  const code = useParams().code ?? '';
  // Another card starts from nothing.
  return <ScanPage key={code} code={code} />;
}

function ScanPage({ code }: { code: string }) {
  const { data, error } = useScan(code);
  const qc = useQueryClient();
  const [done, setDone] = useState<Done | null>(null);
  if (!data) {
    if (!error) return <Frame>{<div className="ds-skel" style={{ height: 260 }} />}</Frame>;
    const status = error instanceof ApiError ? error.status : 0;
    if (status !== 404 && status !== 403)
      return (
        <Frame>
          <LoadError error={error} />
        </Frame>
      );
    return <Message text={status === 404 ? t.unknown : t.noRight} />;
  }
  if ('receive' in data)
    return data.receive ? (
      <Navigate to={`/finished/receipts?open=count:${data.receive}`} replace />
    ) : (
      <Message text={t.nothingToReceive} />
    );
  if (done)
    return (
      <DonePage
        done={done}
        scan={data}
        onUndone={() => {
          void qc.invalidateQueries({ queryKey: SCAN_KEY });
          setDone(null);
        }}
      />
    );
  return (
    <Card
      scan={data}
      onDone={(d) => {
        setDone({ ...d, at: new Date() });
        void qc.invalidateQueries({ queryKey: SCAN_KEY });
      }}
    />
  );
}

function Frame({ children }: { children: ReactNode }) {
  const mayView = useAnyPermission(['production.view']);
  return (
    <div className="pt-page">
      <div className="sc">{children}</div>
      {mayView && <PhoneTabs />}
    </div>
  );
}

function ScanAnother() {
  return (
    <Link to="/production/scan" className="ds-btn primary sc-go">
      <IconScan size={24} aria-hidden /> {t.another}
    </Link>
  );
}

function Message({ text }: { text: string }) {
  const mayView = useAnyPermission(['production.view']);
  return (
    <Frame>
      <div className="sc-ok" role="alert">
        <h1>{text}</h1>
      </div>
      {mayView ? (
        <ScanAnother />
      ) : (
        <Link to="/" className="ds-btn primary sc-go">
          {t.home}
        </Link>
      )}
    </Frame>
  );
}

type OnDone = (d: Omit<Done, 'at'>) => void;

function Card({ scan, onDone }: { scan: ScanAnswer; onDone: OnDone }) {
  const name = useName();
  const itemName = useItemName();
  const places = scanActions(scan, Date.now());
  const total = places.reduce((s, p) => s + p.qty + p.card.waiting, 0);
  const active = places.filter((p) => p.action !== 'none');
  const idle =
    active.length === 0 && !places.some((p) => PARTS.some((x) => p.missing[x]) || p.arrived);
  const at = new Set(places.map((p) => p.stage.no));
  const last = places.length > 0 ? Math.max(...at) : Infinity;
  return (
    <Frame>
      <header className="sc-head">
        <span className="sc-sw" style={{ background: scan.colorHex ?? 'var(--surface2)' }} />
        <div>
          <h1>
            <Ltr>{scan.seriesNo}</Ltr> ·{' '}
            {total > 0 ? piecesOf(total, [scan.part]) : S.prod.part[scan.part]}
          </h1>
          <p>
            {[
              itemName(scan.model),
              scan.customer ? name(scan.customer) : S.prod.card.own,
              name(scan.factory),
            ].join(S.prod.comma)}
          </p>
        </div>
      </header>
      <ol className="sc-road">
        {scan.board.stages.map((s) => (
          <li key={s.id} className={at.has(s.no) ? 'at' : s.no < last ? 'was' : undefined}>
            <i title={name(s)} />
            {at.has(s.no) && <span>{name(s)}</span>}
          </li>
        ))}
      </ol>
      {places.map((p) => (
        <PlaceBlock
          key={p.card.id}
          scan={scan}
          place={p}
          alone={places.length === 1}
          filled={active.length === 1}
          onDone={onDone}
        />
      ))}
      {scan.isClosed ? (
        <p className="pm-warn">{t.closed}</p>
      ) : places.length === 0 ? (
        <p className="pm-left">{t.nothingLeft}</p>
      ) : (
        idle && <p className="pm-left">{scan.mayMove ? t.notYours : t.readOnly}</p>
      )}
      <Link to={cardLink(scan.seriesId, scan.itemId)} className="sc-link">
        {t.openCard}
      </Link>
    </Frame>
  );
}

function PlaceBlock({
  scan,
  place,
  alone,
  filled,
  onDone,
}: {
  scan: ScanAnswer;
  place: Place;
  /** The only place, so its count is the one at the top of the page. */
  alone: boolean;
  /** The only action of the page. */
  filled: boolean;
  onDone: OnDone;
}) {
  const { card, stage, next, qty, mine, action, arrived, missing } = place;
  const name = useName();
  const me = useAuth().user?.id;
  const mayLink = usePermission('production.setup', { factoryId: card.factoryId });
  const boxes = card.sizes
    .filter((s) => (s[scan.part] ?? 0) > 0)
    .map((s) => ({ itemId: s.itemId, size: s.size, max: s[scan.part]! }));
  const all = JSON.stringify(boxes);
  /** What was typed, for the counts it was typed over: other counts from the server start again. */
  const [typed, setTyped] = useState<{ over: string; counts: Counts } | null>(null);
  const [picked, setPicked] = useState('');
  const [finished, setFinished] = useState(false);
  const [storing, setStoring] = useState(false);
  const counts =
    typed?.over === all
      ? typed.counts
      : Object.fromEntries(boxes.map((b) => [b.itemId, String(b.max)]));
  const less = typed?.over === all;
  const n = totalOf(boxes, counts);
  const pieces = piecesOf(n, [scan.part]);

  const receivers = scan.board.supervisors
    .filter((s) => s.stageId === next?.id && s.factoryId === card.factoryId)
    .map((s) => s.user);
  const receiver =
    action === 'receive'
      ? receivers.find((u) => u.id === me)
      : (receivers.find((u) => u.id === picked) ??
        (receivers.length === 1 ? receivers[0] : undefined));

  const save = useProductionChange(() => {
    if (action === 'start')
      return onDone({ title: t.started, sub: t.stageOf(name(stage)), undo: 'START' });
    onDone({
      title: action === 'receive' ? t.yours(pieces, name(next)) : t.gone(pieces, name(next)),
      sub:
        action === 'receive'
          ? card.supervisor
            ? t.from(name(card.supervisor), name(stage))
            : t.fromStage(name(stage))
          : t.with(name(receiver)),
      undo: 'FORWARD',
    });
  });
  const offline = save.error instanceof ApiError && save.error.status === 0;
  const waits = !!arrived && !finished;
  const go = `ds-btn sc-go ${filled ? 'primary' : 'line'}`;
  const press = () =>
    save.mutate(
      action === 'start'
        ? { path: '/start', body: { seriesId: card.seriesId, itemId: card.itemId } }
        : {
            path: '/hand-over',
            body: {
              seriesId: card.seriesId,
              itemId: card.itemId,
              part: scan.part,
              fromStageId: stage.id,
              toStageId: next!.id,
              supervisorId: receiver!.id,
              note: null,
              lines: linesOf(boxes, counts).filter((l) => l.qty > 0),
            },
          },
    );
  const wanted = PARTS.filter((p) => p !== scan.part && missing[p]);

  return (
    <section className="sc-place" aria-label={name(stage)}>
      {arrived && waits ? (
        <div className="sc-got">
          <IconCircleCheck size={24} aria-hidden />
          <p>
            <b>{arrived.kind === 'START' ? t.startedHere : t.arrived(name(stage))}</b>
            <br />
            {arrived.createdBy.id === me
              ? t.byYou(formatAgo(arrived.createdAt))
              : t.by(name(arrived.createdBy), formatAgo(arrived.createdAt))}{' '}
            {t.nothingToDo}
          </p>
        </div>
      ) : (
        <p className="sc-now">
          {!card.started ? (
            t.notStarted
          ) : (
            <>
              {alone ? (
                mine ? (
                  t.nowYours
                ) : (
                  t.now
                )
              ) : (
                <>
                  <b>{piecesOf(qty, [scan.part])}</b> {mine ? t.atYours : t.stillAt}
                </>
              )}{' '}
              <b>{name(stage)}</b>
              {!mine && card.supervisor && ` ${t.withWhom(name(card.supervisor))}`}
              {S.prod.comma}
              {S.prod.board.since(card.days).toLowerCase()}
            </>
          )}
        </p>
      )}
      {card.waiting > 0 && (
        <p className="pm-left">{S.prod.board.atStore(piecesOf(card.waiting, card.parts))}</p>
      )}
      {!waits && card.step && action !== 'none' && (
        <p className="pm-warn" role="status">
          {S.prod.move.unfinished(card.step.open, name(card.step))}
        </p>
      )}
      {less ? (
        <SizeBoxes
          label={action === 'receive' ? t.gotHowMany : t.gaveHowMany}
          boxes={boxes}
          value={counts}
          onChange={(c) => setTyped({ over: all, counts: c })}
        />
      ) : (
        boxes.length > 0 && (
          <p className="sc-sizes">
            {boxes.map((b) => (
              <span key={b.itemId}>
                {b.size}
                <b>{b.max}</b>
              </span>
            ))}
          </p>
        )
      )}
      {less && n < qty && (
        <p className="pm-left">{S.prod.move.left(piecesOf(qty - n, [scan.part]), name(stage))}</p>
      )}
      {wanted.map((p) => (
        <p key={p} className="pm-warn" role="status">
          {S.prod.board.waiting(piecesOf(missing[p]!, [p]))}
        </p>
      ))}

      {waits && action !== 'none' && (
        <button
          type="button"
          className="ds-btn sc-second"
          onClick={() => (action === 'store' ? setStoring(true) : setFinished(true))}
        >
          {t.finished(action === 'store' ? S.prod.store.hand : S.prod.move.handTo(name(next)))}
        </button>
      )}
      {!waits && action === 'store' && (
        <button type="button" className={go} onClick={() => setStoring(true)}>
          {S.prod.store.hand}
        </button>
      )}
      {!waits && action === 'start' && (
        <>
          {scan.parts.length > 1 && <p className="pm-left">{t.together}</p>}
          <button type="button" className={go} disabled={save.isPending} onClick={press}>
            {S.prod.board.start}
          </button>
        </>
      )}
      {!waits && (action === 'receive' || action === 'handOver') && (
        <>
          {action === 'handOver' && receivers.length > 1 && (
            <Choice
              label={S.prod.move.receiver}
              options={receivers.map((u) => ({ value: u.id, label: name(u) }))}
              value={receiver?.id ?? ''}
              onChange={setPicked}
            />
          )}
          {action === 'handOver' && receivers.length === 1 && (
            <p className="sc-now">{t.receiver(name(receiver))}</p>
          )}
          {receivers.length === 0 && (
            <p className="pm-warn" role="status">
              {S.prod.move.noReceiver(name(next))}{' '}
              {mayLink ? (
                <Link to="/production/machines?tab=supervisors">{S.prod.move.linkOne}</Link>
              ) : (
                S.prod.move.askToLink
              )}
            </p>
          )}
          <button
            type="button"
            className={go}
            disabled={save.isPending || !receiver || n === 0 || !countsOk(boxes, counts)}
            onClick={press}
          >
            {action === 'receive' ? t.take(pieces, name(next)) : t.give(pieces, name(next))}
          </button>
          {!less && (
            <button
              type="button"
              className="sc-less"
              onClick={() => setTyped({ over: all, counts })}
            >
              {t.less}
            </button>
          )}
        </>
      )}
      {offline && (
        <p className="pm-warn" role="alert">
          {t.offline}
        </p>
      )}
      {storing && (
        <StoreDialog
          board={scan.board}
          card={card}
          onSaved={(title) => onDone({ title, sub: t.stageOf(name(stage)), undo: null })}
          onClose={() => setStoring(false)}
        />
      )}
    </section>
  );
}

function DonePage({
  done,
  scan,
  onUndone,
}: {
  done: Done;
  scan: ScanAnswer;
  onUndone: () => void;
}) {
  const me = useAuth().user?.id;
  const { data, isFetching } = useProductionCard(scan.seriesId, scan.itemId);
  const [undoing, setUndoing] = useState(false);
  // One's own last move, once the list is read again after it.
  const move =
    data && !isFetching
      ? data.moves
          .filter(
            (m) =>
              !m.undone && m.kind === done.undo && m.part === scan.part && m.createdBy.id === me,
          )
          .at(-1)
      : undefined;
  return (
    <Frame>
      <section className="sc-ok" role="status">
        <span>
          <IconCheck size={48} aria-hidden />
        </span>
        <h1>{done.title}</h1>
        <p>
          {S.prod.output.series} <Ltr>{scan.seriesNo}</Ltr>
          {S.prod.comma}
          {done.sub}
          {S.prod.comma}
          {t.atTime(formatTime(done.at))}
        </p>
      </section>
      <ScanAnother />
      {done.undo && (
        <button
          type="button"
          className="ds-btn sc-second"
          disabled={!move?.canUndo}
          onClick={() => setUndoing(true)}
        >
          <IconArrowBackUp size={22} aria-hidden /> {S.prod.undo.short}
        </button>
      )}
      <Link to="/production" className="sc-link">
        {t.backToBoard}
      </Link>
      {undoing && move && (
        <UndoMove
          data={data!}
          move={move}
          reasons={t.undoWhy}
          onUndone={onUndone}
          onClose={() => setUndoing(false)}
        />
      )}
    </Frame>
  );
}
