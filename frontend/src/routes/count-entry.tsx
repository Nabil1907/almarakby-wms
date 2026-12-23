import { IconBarcode } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/confirm-dialog';
import { Ltr } from '../components/doc-no';
import { Field, FormPage } from '../components/form-page';
import { ItemCell } from '../components/item-cell';
import { PagePending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { ItemPicker, PartyPicker } from '../components/pickers';
import { PrintButton } from '../components/print-button';
import { QtyInput } from '../components/qty-input';
import { S } from '../i18n';
import {
  addCountItem,
  saveCount,
  submitCount,
  useCount,
  useCountRefresh,
  type CountDetail,
  type CountEntries,
  type CountLine,
} from '../lib/counts';
import { formatNumber, formatQty } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { itemKind, useRefName } from '../lib/stock';
import { useWarehouse } from '../lib/warehouses';

const c = S.cyc.count;

/** The storekeeper counts here. Nothing on the page tells what the system has. */
export function CountEntryRoute() {
  const { id } = useParams();
  const { data: doc, error } = useCount(id);
  if (!doc) return <PagePending error={error} />;
  if (doc.status !== 'DRAFT') return <Navigate to="/counts" replace />;
  // A new round starts with empty fields.
  return <CountForm key={doc.round} doc={doc} />;
}

interface Tick {
  found: boolean;
  measured: string;
}
/** Barcode readers and people type codes in any case, with spaces. */
const plain = (code: string) => code.trim().toUpperCase();

function CountForm({ doc }: { doc: CountDetail }) {
  const navigate = useNavigate();
  const refresh = useCountRefresh();
  const warehouse = useWarehouse(doc.warehouse.id);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [ticks, setTicks] = useState<Record<string, Tick>>({});
  const [notes, setNotes] = useState(doc.notes ?? '');
  const [owner, setOwner] = useState('');
  const [confirming, setConfirming] = useState(false);

  // What was saved shows until something is typed over it.
  const qtyOf = (l: CountLine) => qty[l.id] ?? (l.countedQty === null ? '' : String(+l.countedQty));
  const tickOf = (r: CountLine['rolls'][number]): Tick =>
    ticks[r.id] ?? {
      found: !!r.found,
      measured: r.measuredLength ? String(+r.measuredLength) : '',
    };
  const setTick = (r: CountLine['rolls'][number], p: Partial<Tick>) =>
    setTicks((all) => ({ ...all, [r.id]: { ...tickOf(r), ...all[r.id], ...p } }));

  const lines = doc.lines.filter((l) => l.toCount || l.rolls.some((r) => r.toCount));
  const quantities = lines.filter((l) => l.kind === 'QUANTITY');
  const rolls = lines.flatMap((l) => l.rolls.filter((r) => r.toCount));
  const missing = rolls.filter((r) => !tickOf(r).found).length;
  const ready = quantities.every((l) => qtyOf(l).trim() !== '');

  const entries = (): CountEntries => ({
    lines: quantities.map((l) => ({ lineId: l.id, countedQty: qtyOf(l).trim() || null })),
    rolls: rolls.map((r) => {
      const { found, measured } = tickOf(r);
      return {
        rowId: r.id,
        found,
        ...(found && measured.trim() ? { measuredLength: measured.trim() } : {}),
      };
    }),
    notes,
  });

  const save = useMutation({
    mutationFn: () => saveCount(doc.id, entries()),
    onSuccess: async () => {
      notifyOk(S.fab.m.saved);
      await refresh();
      navigate('/counts');
    },
  });
  const submit = useMutation({
    mutationFn: () => submitCount(doc.id, entries()),
    onSuccess: async ({ again, count }) => {
      if (again)
        notifyOk(
          [
            c.again(formatNumber(again.lines)),
            again.moved ? c.againMoved(formatNumber(again.moved)) : '',
          ]
            .filter(Boolean)
            .join('. '),
        );
      else notifyOk(count.status === 'POSTED' ? c.noDiff : c.sent);
      await refresh();
      if (!again) navigate('/counts');
    },
  });
  const add = useMutation({
    mutationFn: (itemId: string) =>
      addCountItem(doc.id, { itemId, ...(owner ? { ownerCustomerId: owner } : {}) }),
    onSuccess: refresh,
  });

  const onScan = (typed: string) => {
    const code = plain(typed);
    const roll = rolls.find((r) => plain(r.code) === code);
    if (roll) {
      setTick(roll, { found: true });
      notifyOk(c.ticked(roll.code));
      document.getElementById(`roll-${roll.id}`)?.scrollIntoView?.({ block: 'center' });
      return;
    }
    // A roll the list does not know still has to reach the owner.
    const extra = c.extraRoll(code);
    setNotes((n) => (n.includes(code) ? n : [n, extra].filter(Boolean).join('\n')));
    notifyOk(c.notListed(code));
  };

  const customerStore = warehouse?.kind === 'CUSTOMER_MATERIAL';
  const busy = save.isPending || submit.isPending;
  return (
    <>
      <PageHeader
        title={`${S.cyc.pages.counts[0]} ${doc.docNo}`}
        subtitle={S.cyc.pages.countNew[1]}
        actions={
          <PrintButton
            path={`/counts/${doc.id}/pdf`}
            fileName={doc.docNo}
            perms={['counts.create']}
          />
        }
      />
      <FormPage
        header={
          <>
            <CountPlace doc={doc} />
            {rolls.length > 0 && <CodeBox onScan={onScan} />}
          </>
        }
        lines={
          <>
            {lines.map((l) => (
              <CountedLine
                key={l.id}
                line={l}
                qty={qtyOf(l)}
                onQty={(v) => setQty((q) => ({ ...q, [l.id]: v }))}
                tickOf={tickOf}
                setTick={setTick}
              />
            ))}
            {doc.round === 1 && (
              <div className="ds-fline">
                <p className="ds-muted" style={{ marginTop: 0 }}>
                  {c.addItem}
                </p>
                {customerStore && (
                  <PartyPicker
                    type="customer"
                    label={S.fab.m.customer}
                    value={owner}
                    onChange={setOwner}
                  />
                )}
                <ItemPicker trackingMode="QUANTITY" onPick={(i) => add.mutate(i.id)} />
              </div>
            )}
            <Field label={`${S.fab.m.notes} (${S.fab.m.optional})`}>
              <textarea
                className="ds-input"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </>
        }
        summary={
          rolls.length > 0 && (
            <span>
              {S.fab.m.rolls}: {formatNumber(rolls.length - missing)} / {formatNumber(rolls.length)}
            </span>
          )
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={busy || !ready}
              onClick={() => setConfirming(true)}
            >
              {c.submit}
            </button>
            <button type="button" className="ds-btn" disabled={busy} onClick={() => save.mutate()}>
              {c.saveDraft}
            </button>
          </>
        }
      />
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={c.confirmTitle}
        message={
          <>
            {missing > 0 && <b>{c.confirmMissing(formatNumber(missing))} </b>}
            {c.confirmAll}
          </>
        }
        danger={false}
        confirmLabel={c.submit}
        onConfirm={() => submit.mutate()}
      />
    </>
  );
}

function CountPlace({ doc }: { doc: CountDetail }) {
  const name = useName();
  return (
    <p style={{ marginTop: 0 }}>
      <b>{name(doc.warehouse)}</b> · {name(doc.factory)} · {name(doc.category) || c.allCategories} ·{' '}
      {c.roundNo(formatNumber(doc.round))}
    </p>
  );
}

function CodeBox({ onScan }: { onScan: (code: string) => void }) {
  const [code, setCode] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  return (
    <label className="ds-fsearch">
      <IconBarcode size={16} aria-hidden />
      <input
        ref={ref}
        className="ds-input"
        dir="ltr"
        autoComplete="off"
        value={code}
        placeholder={c.scan}
        aria-label={c.scan}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (code.trim()) onScan(code);
          setCode('');
          ref.current?.focus();
        }}
      />
    </label>
  );
}

function CountedLine({
  line,
  qty,
  onQty,
  tickOf,
  setTick,
}: {
  line: CountLine;
  qty: string;
  onQty: (v: string) => void;
  tickOf: (r: CountLine['rolls'][number]) => Tick;
  setTick: (r: CountLine['rolls'][number], p: Partial<Tick>) => void;
}) {
  const name = useName();
  const refName = useRefName();
  const unit = name(line.item.unit);
  return (
    <div className="ds-fline">
      <div className="ds-flh">
        <ItemCell
          name={refName(line.item)}
          code={line.item.code}
          owner={line.owner ? name(line.owner) : ownerLabel(line.item)}
          hex={line.item.colorHex ?? '#8a93a3'}
          kind={itemKind(line.item.category.code)}
        />
      </div>
      {line.kind === 'QUANTITY' ? (
        <QtyInput label={c.counted} unit={unit} value={qty} onChange={onQty} />
      ) : (
        <div className="ds-tbl inputs">
          <table>
            <thead>
              <tr>
                <th>{c.found}</th>
                <th>{S.ds.cols.roll}</th>
                <th>{S.stk.cols.lot}</th>
                <th>{S.stk.cols.location}</th>
                <th>{c.measured}</th>
              </tr>
            </thead>
            <tbody>
              {line.rolls
                .filter((r) => r.toCount)
                .map((r) => {
                  const tick = tickOf(r);
                  return (
                    <tr key={r.id} id={`roll-${r.id}`}>
                      <td>
                        <input
                          type="checkbox"
                          style={{ width: 22, height: 22 }}
                          aria-label={`${c.found} ${r.code}`}
                          checked={tick.found}
                          onChange={(e) => setTick(r, { found: e.target.checked })}
                        />
                      </td>
                      <td>
                        <b>
                          <Ltr>{r.code}</Ltr>
                        </b>
                        {r.weightKg && (
                          <small className="ds-muted">
                            {' '}
                            {formatQty(r.weightKg)} {S.cyc.kg.kg}
                          </small>
                        )}
                      </td>
                      <td>{r.lot && <Ltr>{r.lot}</Ltr>}</td>
                      <td>{r.location && <Ltr>{r.location}</Ltr>}</td>
                      <td>
                        <input
                          className="ds-input"
                          dir="ltr"
                          inputMode="decimal"
                          aria-label={`${c.measured} ${r.code}`}
                          disabled={!tick.found}
                          value={tick.measured}
                          onChange={(e) => setTick(r, { measured: e.target.value })}
                        />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
