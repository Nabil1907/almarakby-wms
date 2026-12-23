import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FilesField } from '../components/attachments';
import { Ltr } from '../components/doc-no';
import { useFabricRefresh } from '../components/fabric-paper';
import { Field, FormPage } from '../components/form-page';
import { ItemCell } from '../components/item-cell';
import { PagePending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { WarehousePicker } from '../components/pickers';
import { QtyInput } from '../components/qty-input';
import { S } from '../i18n';
import { saveWithFiles } from '../lib/attachments';
import {
  CUSTOMER_RETURN_REASONS,
  createPaper,
  useSoldIssue,
  useSoldIssues,
  type GoodsNote,
  type SoldIssue,
} from '../lib/fabric';
import { formatDateTime, formatQty } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { itemKind } from '../lib/stock';

const t = S.cyc.ret;
const m = S.fab.m;

export function CustomerReturnNewRoute() {
  const [issueId, setIssueId] = useState('');
  return (
    <>
      <PageHeader title={S.cyc.pages.returnNew[0]} subtitle={S.cyc.pages.returnNew[1]} />
      {issueId ? (
        <ReturnForm key={issueId} issueId={issueId} onChange={() => setIssueId('')} />
      ) : (
        <PickIssue onPick={setIssueId} />
      )}
    </>
  );
}

function PickIssue({ onPick }: { onPick: (id: string) => void }) {
  const name = useName();
  const [q, setQ] = useState('');
  const { data } = useSoldIssues(q.trim());
  return (
    <div className="ds-panel">
      <Field label={t.issue}>
        <input
          className="ds-input"
          type="search"
          value={q}
          placeholder={t.findIssue}
          onChange={(e) => setQ(e.target.value)}
        />
      </Field>
      {data?.length === 0 && <p className="ds-muted">{t.noIssues}</p>}
      {(data ?? []).map((i) => (
        <button
          key={i.id}
          type="button"
          className="ds-btn ghost"
          style={{ width: '100%', justifyContent: 'space-between', marginTop: 6 }}
          onClick={() => onPick(i.id)}
        >
          <span>
            <b>
              <Ltr>{i.docNo ?? '—'}</Ltr>
            </b>{' '}
            · {name(i.customer)} · {S.cyc.inv[i.type]}
          </span>
          <small className="ds-muted">{formatDateTime(i.createdAt)}</small>
        </button>
      ))}
    </div>
  );
}

interface Row {
  key: string;
  lineId: string;
  rollId?: string;
  code?: string;
  sold: string;
  max: number;
}
const rowsOf = (l: SoldIssue['lines'][number]): Row[] =>
  l.rolls.length
    ? l.rolls.map((r) => ({
        key: `${l.id}|${r.rollId}`,
        lineId: l.id,
        rollId: r.rollId,
        code: r.code,
        sold: r.sold,
        max: Number(r.returnable),
      }))
    : [{ key: l.id, lineId: l.id, sold: l.sold ?? '0', max: Number(l.returnable) }];

function ReturnForm({ issueId, onChange }: { issueId: string; onChange: () => void }) {
  const navigate = useNavigate();
  const refresh = useFabricRefresh();
  const name = useName();
  const itemName = useItemName();
  const { data: issue, error } = useSoldIssue(issueId);
  const [warehouseId, setWarehouseId] = useState('');
  const [notes, setNotes] = useState('');
  const [back, setBack] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  const amount = (r: Row) => (back[r.key] ?? '').trim();
  const isBad = (r: Row) => amount(r) !== '' && !(Number(amount(r)) > 0 && +amount(r) <= r.max);
  const all = (issue?.lines ?? []).map((l) => ({ line: l, rows: rowsOf(l) }));
  const chosen = all.flatMap(({ rows }) => rows).filter((r) => amount(r) !== '');
  const ready =
    !!warehouseId && chosen.length > 0 && chosen.every((r) => !isBad(r) && !!reason[r.lineId]);
  const save = useMutation({
    mutationFn: () =>
      saveWithFiles(
        createPaper<GoodsNote>('customer-returns', {
          issueDocumentId: issueId,
          warehouseId,
          ...(notes.trim() ? { notes } : {}),
          lines: chosen.map((r) => ({
            sourceLineId: r.lineId,
            reason: reason[r.lineId],
            ...(r.rollId ? { sourceRollId: r.rollId, length: amount(r) } : { qty: amount(r) }),
          })),
        }),
        files,
      ),
    onSuccess: async (doc) => {
      notifyOk(`${doc.docNo}: ${m.sentForApproval}`);
      await refresh();
      navigate('/customer-returns');
    },
  });
  if (!issue) return <PagePending error={error} />;
  const finished = issue.type === 'FINISHED_ISSUE';
  return (
    <FormPage
      header={
        <>
          <div className="ds-row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <span>
              {t.issue}{' '}
              <b>
                <Ltr>{issue.docNo ?? '—'}</Ltr>
              </b>{' '}
              · {name(issue.customer)}
            </span>
            <button type="button" className="ds-btn sm" onClick={onChange}>
              {t.change}
            </button>
          </div>
          <div className="ds-three">
            <WarehousePicker
              label={t.to}
              factoryId={issue.factoryId}
              kind={finished ? ['FINISHED', 'SHOWROOM'] : 'FABRIC'}
              value={warehouseId}
              onChange={setWarehouseId}
            />
            <Field label={`${m.notes} (${m.optional})`}>
              <input
                className="ds-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <div className="ds-lbl">
              <span>{`${S.cyc.files.title} (${m.optional})`}</span>
              <FilesField files={files} onChange={setFiles} />
            </div>
          </div>
        </>
      }
      lines={all.map(({ line: l, rows }) => (
        <div className="ds-fline" key={l.id}>
          <div className="ds-flh">
            <ItemCell
              name={itemName(l.item)}
              code={l.item.code}
              owner={ownerLabel(l.item)}
              hex={l.item.colorHex ?? '#8a93a3'}
              kind={itemKind(l.item.base.category.code)}
            />
          </div>
          <div className="ds-three">
            {rows.map((r) => (
              <div key={r.key}>
                <QtyInput
                  label={[t.back, r.code].filter(Boolean).join(' · ')}
                  unit={name(l.item.base.stockUnit)}
                  value={back[r.key] ?? ''}
                  invalid={isBad(r)}
                  disabled={r.max <= 0}
                  onChange={(v) => setBack((b) => ({ ...b, [r.key]: v }))}
                />
                <small className="ds-muted">
                  {t.sold} {formatQty(r.sold)} · {t.returnable} {formatQty(r.max)}
                </small>
                {isBad(r) && Number(amount(r)) > r.max && (
                  <small className="ds-neg"> {t.tooMuch}</small>
                )}
              </div>
            ))}
            <Field label={m.reason}>
              <select
                className="ds-input"
                value={reason[l.id] ?? ''}
                onChange={(e) => setReason((x) => ({ ...x, [l.id]: e.target.value }))}
              >
                <option value="" />
                {CUSTOMER_RETURN_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {S.cyc.returnReason[r]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>
      ))}
      actions={
        <>
          <button
            type="button"
            className="ds-btn primary"
            disabled={!ready || save.isPending}
            onClick={() => save.mutate()}
          >
            {S.ds.m.sendForApproval}
          </button>
          <button type="button" className="ds-btn" onClick={() => navigate('/customer-returns')}>
            {S.ds.cancel}
          </button>
        </>
      }
    />
  );
}
