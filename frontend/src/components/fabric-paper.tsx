import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { S } from '../i18n';
import {
  FABRIC_KEYS,
  decidePaper,
  lineTotal,
  showLength,
  reversePaper,
  rollRowLength,
  usePaper,
  type Paper,
  type PaperLine,
  type PaperPath,
} from '../lib/fabric';
import { formatDateTime } from '../lib/format';
import { ownerLabel } from '../lib/item-owner';
import { useItemName, useName } from '../lib/name';
import { notifyError, notifyOk } from '../lib/notify';
import { useAnyPermission, usePermission } from '../lib/permissions';
import { fetchBlob, itemKind, openBlob } from '../lib/stock';
import { ApproveRejectBar } from './approve-reject-bar';
import { ConfirmDialog } from './confirm-dialog';
import type { Col } from './data-table';
import { Ltr } from './doc-no';
import { InfoGrid } from './info-grid';
import { ItemCell } from './item-cell';
import { DrawerPending } from './load-error';
import { SideDrawer } from './side-drawer';
import { StatusChip } from './status-chip';

const m = () => S.fab.m;

/** Refetches all that a fabric paper changes. */
export function useFabricRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(FABRIC_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export const seriesNo = (s: NonNullable<Paper['series']>) =>
  `${s.factory.seriesPrefix ?? ''}${s.no}`;

/** The columns every list of fabric papers has: number, date, …own columns…, warehouse, status. */
export function usePaperCols<T extends Paper>(type: string, own: Col<T>[]): Col<T>[] {
  const name = useName();
  return [
    {
      id: 'no',
      header: S.ds.cols.doc,
      cell: (r) => (
        <b>
          <Ltr>{r.docNo ?? '—'}</Ltr>
        </b>
      ),
    },
    {
      id: 'at',
      header: S.ds.cols.date,
      sortValue: (r) => r.createdAt,
      cell: (r) => formatDateTime(r.createdAt),
    },
    ...own,
    {
      id: 'wh',
      header: m().warehouse,
      cell: (r) => (
        <>
          {name(r.warehouse)}
          <br />
          <small>{name(r.factory)}</small>
        </>
      ),
    },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip type={type} status={r.status} />,
    },
  ];
}

function PaperLines({ lines, reasons }: { lines: PaperLine[]; reasons: Record<string, string> }) {
  const itemName = useItemName();
  const name = useName();
  const cell = (i: PaperLine['item'], owner?: PaperLine['ownerCustomer']) => (
    <ItemCell
      name={itemName(i)}
      code={i.code}
      owner={ownerLabel(i) ?? (owner ? name(owner) : undefined)}
      hex={i.colorHex ?? '#8a93a3'}
      kind={itemKind(i.base.category.code)}
    />
  );
  const moved = lines.some((l) => l.toItem);
  return (
    <div className="ds-tbl short" style={{ marginTop: 10 }}>
      <table>
        <thead>
          <tr>
            <th>{moved ? m().from : m().item}</th>
            {moved && <th>{m().toItem}</th>}
            <th>{m().rolls}</th>
            <th className="num">{m().total}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td>
                {cell(l.item, l.ownerCustomer)}
                {l.reason && (
                  <div className="ds-muted ds-small" style={{ whiteSpace: 'normal' }}>
                    {m().reason}: {reasons[l.reason] ?? l.reason}
                  </div>
                )}
              </td>
              {moved && <td>{l.toItem && cell(l.toItem)}</td>}
              <td>
                {l.rolls.map((r) => (
                  <div key={r.id} className="ds-small">
                    <Ltr>{r.roll?.code ?? '—'}</Ltr> · {showLength(rollRowLength(r))}
                  </div>
                ))}
              </td>
              <td className="num">
                <b>{showLength(lineTotal(l))}</b> <small>{name(l.item.base.stockUnit)}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One fabric paper: its facts and lines, and the steps this user may take on it. */
export function PaperDrawer<T extends Paper>({
  path,
  type,
  id,
  onClose,
  facts,
  approveKey,
  reverseKey,
  pdfKey,
  reasons = S.fab.returnReason,
  children,
}: {
  path: PaperPath;
  type: string;
  id: string;
  onClose: () => void;
  facts?: (doc: T) => { label: string; value: ReactNode }[];
  approveKey?: string;
  reverseKey?: string;
  /** Who may print the paper; left out when there is none. */
  pdfKey?: string | string[];
  reasons?: Record<string, string>;
  /** What this kind of paper shows under its lines. */
  children?: (doc: T) => ReactNode;
}) {
  const { data: doc, error } = usePaper<T>(path, id);
  const refresh = useFabricRefresh();
  const at = doc && { factoryId: doc.factoryId, warehouseId: doc.warehouseId };
  const mayDecide = usePermission(approveKey ?? '', at);
  const mayReverse = usePermission(reverseKey ?? '', at);
  const mayPrint = useAnyPermission(([] as string[]).concat(pdfKey ?? []), at);
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; ok: string }) => run(),
    onSuccess: async (_r, { ok }) => {
      notifyOk(ok);
      await refresh();
    },
    onError: notifyError,
    meta: { silent: true },
  });
  const print = useMutation({
    mutationFn: async () => openBlob(await fetchBlob(`/${path}/${id}/pdf`), `${doc?.docNo}.pdf`),
  });
  if (!doc) return <DrawerPending onClose={onClose} error={error} />;
  const waiting = doc.status === 'PENDING_APPROVAL' && doc.approvals?.[0]?.decision === 'PENDING';
  const refusal = doc.approvals?.[0]?.decision === 'REJECTED' && doc.approvals[0].reason;
  return (
    <>
      <SideDrawer
        wide
        open
        onClose={onClose}
        title={doc.docNo ?? '—'}
        chip={<StatusChip type={type} status={doc.status} />}
        footer={
          <>
            {pdfKey && mayPrint && (
              <button
                type="button"
                className="ds-btn"
                disabled={print.isPending}
                onClick={() => print.mutate()}
              >
                {m().print}
              </button>
            )}
            {waiting && approveKey && mayDecide && (
              <ApproveRejectBar
                busy={act.isPending}
                onApprove={() =>
                  act.mutate({
                    run: () => decidePaper(path, id, { decision: 'APPROVED' }),
                    ok: S.ds.approve,
                  })
                }
                onReject={(why) =>
                  act.mutate({
                    run: () => decidePaper(path, id, { decision: 'REJECTED', reason: why }),
                    ok: S.ds.reject,
                  })
                }
              />
            )}
            {doc.status === 'POSTED' && reverseKey && mayReverse && (
              <button type="button" className="ds-btn danger" onClick={() => setReversing(true)}>
                {m().reverse}
              </button>
            )}
          </>
        }
      >
        <InfoGrid
          items={[
            ...(facts?.(doc) ?? []),
            { label: m().warehouse, value: <PlaceOf doc={doc} /> },
            { label: S.ds.cols.date, value: formatDateTime(doc.createdAt) },
            { label: m().by, value: <PersonName who={doc.createdBy} /> },
            ...(doc.notes ? [{ label: m().notes, value: doc.notes }] : []),
            ...(refusal ? [{ label: S.ds.rejectReason, value: refusal }] : []),
          ]}
        />
        <PaperLines lines={doc.lines} reasons={reasons} />
        {children?.(doc)}
      </SideDrawer>
      <ConfirmDialog
        open={reversing}
        onClose={() => setReversing(false)}
        title={m().reverse}
        message={
          <>
            {m().reverseWhy}
            <textarea
              className="ds-input"
              rows={3}
              aria-label={m().reason}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </>
        }
        confirmLabel={m().reverse}
        ready={!!reason.trim()}
        onConfirm={() =>
          act.mutate({ run: () => reversePaper(path, id, reason.trim()), ok: m().reverse })
        }
      />
    </>
  );
}

function PlaceOf({ doc }: { doc: Paper }) {
  const name = useName();
  return <>{`${name(doc.warehouse)} · ${name(doc.factory)}`}</>;
}
function PersonName({ who }: { who: Paper['createdBy'] }) {
  const name = useName();
  return <>{name(who)}</>;
}
