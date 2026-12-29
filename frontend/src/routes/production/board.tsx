import { IconAlertTriangle, IconScan } from '@tabler/icons-react';
import { useState, type DragEvent } from 'react';
import { useUrlFilters } from '../../components/filter-toolbar';
import { LoadError } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { latin } from '../../lib/format';
import { useName } from '../../lib/name';
import { useOpenDoc } from '../../lib/open-doc';
import { useIsPhone } from '../../lib/phone';
import { useAuth } from '../../lib/auth-store';
import { useFactoriesFor } from '../../lib/production';
import { useBoard, type Board, type BoardCard, type BoardStage } from '../../lib/production-board';
import { BoardCardView, type CardAction } from './board-card';
import { Chip } from './chip';
import { CardDrawer } from './card-drawer';
import { CutCountDialog } from './cut-count-dialog';
import { MoveDialog } from './move-dialog';
import { PhoneTabs } from './phone-tabs';
import { StoreDialog } from './store-dialog';
import { UndoDialog } from './undo-dialog';
import { WasteDialog } from './waste-dialog';

const t = S.prod.board;

/** What is open over the board. The card is found again by its id, so it always shows the latest counts. */
type Open = { what: CardAction; cardId: string; toStageId?: string };

/** مراحل التشغيل: where every series is, on one screen. */
export function BoardRoute() {
  const name = useName();
  const phone = useIsPhone();
  const { get, set } = useUrlFilters();
  const { data: board, error } = useBoard();
  const factories = useFactoriesFor('production.view');
  const [open, setOpen] = useState<Open | null>(null);
  const [shown, setShown] = useOpenDoc();
  const [drag, setDrag] = useState<BoardCard | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const cards = visibleCards(board, get('q'), get('factoryId'));
  const late = cards.filter((c) => c.lateDays > 0);
  const onlyLate = get('late') === '1';
  const list = onlyLate ? late : cards;
  const running = new Set(cards.filter((c) => c.started).map((c) => c.seriesId)).size;
  const piecesIn = (stage: BoardStage) =>
    list.filter((c) => c.stageId === stage.id).reduce((s, c) => s + c.qty + c.waiting, 0);
  const me = useAuth().user?.id;
  const phoneStage = stageOnPhone(board, list, get('stage'), me);
  const card = open && board?.cards.find((c) => c.id === open.cardId);
  const close = () => setOpen(null);

  const act = (c: BoardCard, what: CardAction) =>
    what === 'card' ? setShown(`${c.seriesId}_${c.itemId}`) : setOpen({ what, cardId: c.id });
  const drop = (stage: BoardStage) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    setDrag(null);
    if (drag && drag.stageId !== stage.id)
      setOpen({ what: 'move', cardId: drag.id, toStageId: stage.id });
  };

  return (
    <div className="pt-page">
      <PageHeader title={t.title} subtitle={board && (phone ? t.subPhone : t.sub)(running)} />
      <div className="ds-toolbar">
        {factories.length > 1 &&
          [
            { id: '', label: S.ds.all },
            ...factories.map((f) => ({ id: f.id, label: name(f) })),
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={get('factoryId') === f.id}
              className={`ds-chipbtn sq${get('factoryId') === f.id ? ' on' : ''}`}
              onClick={() => set('factoryId', f.id)}
            >
              {f.label}
            </button>
          ))}
        <label className="ds-fsearch">
          <IconScan size={18} aria-hidden />
          <input
            className="ds-input"
            type="search"
            value={get('q')}
            placeholder={t.search}
            aria-label={t.search}
            onChange={(e) => set('q', e.target.value)}
            // A scanner ends with Enter; the next scan then replaces this one.
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.select()}
          />
        </label>
        <button
          type="button"
          aria-pressed={onlyLate}
          className={`ds-chipbtn sq late${onlyLate ? ' on' : ''}${late.length ? '' : ' none'}`}
          onClick={() => set('late', onlyLate ? '' : '1')}
        >
          <IconAlertTriangle size={18} aria-hidden /> {t.late(late.length)}
        </button>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : (
        <>
          {/* A phone shows one stage at a time. */}
          <div className="pb-stages" role="group" aria-label={S.prod.card.stage}>
            {(board?.stages ?? []).map((s) => (
              <Chip
                key={s.id}
                on={s.id === phoneStage}
                label={`${name(s)} ${piecesIn(s)}`}
                onClick={() => set('stage', s.id)}
              />
            ))}
          </div>
          <div className="pb-scroll">
            <div className="pb-cols">
              {(board?.stages ?? []).map((stage) => {
                const here = list.filter((c) => c.stageId === stage.id);
                return (
                  <section
                    key={stage.id}
                    aria-label={name(stage)}
                    className={`pb-col${over === stage.id ? ' over' : ''}${stage.id === phoneStage ? ' one' : ''}${here.some((c) => c.lateDays > 0) ? ' haslate' : ''}`}
                    onDragOver={(e) => {
                      if (!drag || drag.stageId === stage.id) return;
                      e.preventDefault();
                      setOver(stage.id);
                    }}
                    onDragLeave={(e) =>
                      !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)
                    }
                    onDrop={drop(stage)}
                  >
                    <h2>
                      <span className="no">{stage.no}</span>
                      <span className="nm">{name(stage)}</span>
                      <span className="no">{piecesIn(stage)}</span>
                    </h2>
                    {here.map((c) => (
                      <BoardCardView
                        key={c.id}
                        card={c}
                        stages={board!.stages}
                        onAct={(what) => act(c, what)}
                        onDrag={setDrag}
                      />
                    ))}
                    {here.length === 0 && <p className="pb-none">{t.none}</p>}
                  </section>
                );
              })}
              {!board &&
                Array.from({ length: 7 }, (_, i) => <div key={i} className="pb-col ds-skel" />)}
            </div>
          </div>
        </>
      )}
      {card && open.what === 'move' && (
        <MoveDialog board={board!} card={card} toStageId={open.toStageId} onClose={close} />
      )}
      {card && open.what === 'back' && (
        <MoveDialog board={board!} card={card} choose onClose={close} />
      )}
      {card && open.what === 'waste' && <WasteDialog board={board!} card={card} onClose={close} />}
      {card && open.what === 'store' && <StoreDialog board={board!} card={card} onClose={close} />}
      {card && open.what === 'count' && <CutCountDialog card={card} onClose={close} />}
      {card && open.what === 'undo' && <UndoDialog card={card} onClose={close} />}
      {shown && <CardDrawer cardRef={shown} onClose={() => setShown(null)} />}
      <PhoneTabs />
    </div>
  );
}

/**
 * The stage a phone shows: the chosen one, unless a search found its cards elsewhere. Before anything is chosen, the
 * first stage this supervisor answers for that has something in it.
 */
function stageOnPhone(
  board: Board | undefined,
  list: BoardCard[],
  chosen: string,
  me: string | undefined,
): string | undefined {
  const stages = board?.stages ?? [];
  const full = (id: string) => list.some((c) => c.stageId === id);
  const asked = stages.find((s) => s.id === chosen);
  if (asked && (full(asked.id) || list.length === 0 || list.length === board?.cards.length))
    return asked.id;
  const mine = new Set(
    board?.supervisors.filter((s) => s.user.id === me).map((s) => s.stageId) ?? [],
  );
  return (
    stages.find((s) => mine.has(s.id) && full(s.id)) ??
    stages.find((s) => full(s.id)) ??
    asked ??
    stages[0]
  )?.id;
}

/** A typed or scanned series number finds its cards, whatever the letters' case or the digits' shape. */
function visibleCards(board: Board | undefined, q: string, factoryId: string): BoardCard[] {
  const wanted = latin(q).trim().toUpperCase();
  return (board?.cards ?? []).filter(
    (c) =>
      (!factoryId || c.factoryId === factoryId) &&
      (!wanted || c.seriesNo.toUpperCase().includes(wanted)),
  );
}
