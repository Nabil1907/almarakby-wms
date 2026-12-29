import { IconCamera } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { S } from '../i18n';
import { api } from '../lib/api';
import { createCartela, findCartela, type Cartela, type CartelaMatches } from '../lib/cartelas';
import { useColors, usePaged, type BaseRow, type ItemRow } from '../lib/master-data';
import { initNames, nameBody, namesOk, useItemName, useName, type NamePair } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { CartelaPhoto } from './cartela-photo';
import { SelectField, TextField } from './form-fields';
import { NameFields } from './name-fields';
import { SideDrawer } from './side-drawer';

const t = S.cart;

/** What was added must be in the receipt's list of items the next time it opens. */
function useAdded(onPick: (item: ItemRow) => void, onClose: () => void) {
  const qc = useQueryClient();
  return (item: ItemRow) => {
    void qc.invalidateQueries({ queryKey: ['receipts', 'picker-items'] });
    onPick(item);
    onClose();
  };
}

/**
 * كارتلة جديدة: the code written on the card and its picture. Before anything is added, the cards that are there
 * already are looked through; one that has the same code or looks the same is offered, and the person decides.
 */
export function NewCartela({
  customerId,
  onPick,
  onClose,
}: {
  customerId: string | null;
  onPick: (item: ItemRow) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>();
  const [found, setFound] = useState<CartelaMatches | null>(null);
  const added = useAdded(onPick, onClose);
  useEffect(() => {
    if (!photo) return setPreview(undefined);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const create = useMutation({
    mutationFn: () => createCartela({ code, customerId }, photo),
    onSuccess: (c) => {
      notifyOk(t.added(c.code));
      added(c.item);
    },
  });
  const look = useMutation({
    mutationFn: () => findCartela({ code, customerId }, photo),
    onSuccess: (m) => {
      if (m.same || m.similar.length > 0) setFound(m);
      else create.mutate();
    },
  });
  const busy = look.isPending || create.isPending;

  return (
    <SideDrawer
      open
      onClose={onClose}
      title={t.newCard}
      subtitle={t.newCardHint}
      footer={
        // With the same code there is nothing to add: it is that card.
        found?.same ? undefined : (
          <button
            type="button"
            className={`ds-btn ${found ? '' : 'primary'}`}
            disabled={busy || !code.trim()}
            onClick={() => (found ? create.mutate() : look.mutate())}
          >
            {found ? t.addAnyway : t.add}
          </button>
        )
      }
    >
      <TextField
        label={t.code}
        hint={t.codeHint}
        value={code}
        maxLength={40}
        disabled={busy}
        onChange={(v) => {
          setCode(v);
          setFound(null);
        }}
      />
      <div className="ds-row wrap" style={{ marginTop: 12 }}>
        {preview && (
          <span className="ds-cartela" style={{ width: 96, height: 96 }}>
            <img src={preview} alt="" />
          </span>
        )}
        <label className="ds-btn">
          <IconCamera size={18} aria-hidden /> {photo ? t.otherPhoto : t.takePhoto}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="ds-visually-hidden"
            disabled={busy}
            onChange={(e) => {
              setPhoto(e.target.files?.[0] ?? null);
              setFound(null);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <p className="ds-muted ds-small">{t.photoHint}</p>
      {found && (
        <div className="ds-panel" role="status" style={{ marginTop: 12 }}>
          <b>{found.same ? t.sameCode : t.looksLike}</b>
          {(found.same ? [found.same] : found.similar).map((c) => (
            <Suggestion key={c.id} card={c} onUse={() => added(c.item)} />
          ))}
          {!found.same && <small className="ds-muted">{t.looksLikeHint}</small>}
        </div>
      )}
    </SideDrawer>
  );
}

function Suggestion({ card, onUse }: { card: Cartela; onUse: () => void }) {
  const itemName = useItemName();
  return (
    <div className="ds-row" style={{ marginBlock: 10 }}>
      <CartelaPhoto photoId={card.photoId} code={card.code} size={72} />
      <div className="ds-grow">
        <b>{itemName(card.item)}</b>
        {/* Until it has its real item, the item's name says the same. */}
        {!card.isWaiting && <div className="ds-muted ds-small">{t.cardNo(card.code)}</div>}
      </div>
      <button type="button" className="ds-btn sm primary" onClick={onUse}>
        {t.use}
      </button>
    </div>
  );
}

/** صنف جديد: another colour or size of an item that is there. Choosing the colour fills in both names. */
export function NewItem({
  trackingMode,
  onPick,
  onClose,
}: {
  trackingMode: 'ROLL' | 'QUANTITY';
  onPick: (item: ItemRow) => void;
  onClose: () => void;
}) {
  const name = useName();
  const added = useAdded(onPick, onClose);
  const { data: bases } = usePaged<BaseRow>('bases', '/item-bases', { pageSize: 200 });
  const { data: colors } = useColors();
  const [baseId, setBaseId] = useState('');
  const [colorId, setColorId] = useState('');
  const [names, setNames] = useState<NamePair>(initNames());
  const add = useMutation({
    mutationFn: () =>
      api<ItemRow>('/items', {
        method: 'POST',
        json: {
          baseId,
          ...nameBody(names, 'variantName'),
          colorHex: colors?.find((c) => c.id === colorId)?.hex ?? null,
        },
      }),
    onSuccess: (item) => {
      notifyOk(t.itemAdded);
      added(item);
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={t.newItem}
      subtitle={t.newItemHint}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={add.isPending || !baseId || !namesOk(names)}
          onClick={() => add.mutate()}
        >
          {t.add}
        </button>
      }
    >
      <SelectField
        label={t.base}
        value={baseId}
        placeholder=""
        options={(bases?.items ?? [])
          .filter((b) => b.category.trackingMode === trackingMode && b.code !== 'CRT')
          .map((b) => ({ value: b.id, label: name(b) }))}
        onChange={setBaseId}
      />
      <SelectField
        label={`${t.color} (${S.fab.m.optional})`}
        value={colorId}
        placeholder=""
        options={(colors ?? []).map((c) => ({ value: c.id, label: name(c) }))}
        onChange={(id) => {
          setColorId(id);
          const color = colors?.find((c) => c.id === id);
          if (color) setNames(initNames(color));
        }}
      />
      <NameFields value={names} onChange={setNames} />
    </SideDrawer>
  );
}
