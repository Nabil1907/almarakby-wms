import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Can } from '../components/can';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { TextField } from '../components/form-fields';
import { NameFields } from '../components/name-fields';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { StatusChip } from '../components/status-chip';
import { S } from '../i18n';
import { api } from '../lib/api';
import { paperTotal, useMakers, usePapers, type FabricIssue } from '../lib/fabric';
import { formatDateTime } from '../lib/format';
import { MD_KEY, type Party } from '../lib/master-data';
import { initNames, nameBody, namesOk, useItemName, useName, type NamePair } from '../lib/name';
import { notifyOk } from '../lib/notify';
import { IssueDrawer } from './fabric-issues';
import { joinList } from '../lib/lang';

const t = S.fab;
const m = S.fab.m;

/** التصنيع بره: the outside makers, and the fabric each one was sent. */
export function OutsideMakersRoute() {
  const name = useName();
  const { data, isLoading, error } = useMakers();
  const [open, setOpen] = useState<Party | null>(null);
  const [adding, setAdding] = useState(false);
  const cols: Col<Party>[] = [
    { id: 'name', header: m.maker, sortValue: (p) => name(p), cell: (p) => <b>{name(p)}</b> },
    { id: 'phone', header: S.md.phone, cell: (p) => (p.phone ? <Ltr>{p.phone}</Ltr> : '—') },
    { id: 'notes', header: m.notes, cell: (p) => p.notes ?? '' },
  ];
  return (
    <>
      <PageHeader
        title={t.pages.makers[0]}
        subtitle={t.pages.makers[1]}
        actions={
          <Can perm="parties.manage">
            <button type="button" className="ds-btn primary" onClick={() => setAdding(true)}>
              {m.addMaker}
            </button>
          </Can>
        }
      />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(p) => p.id}
        loading={isLoading}
        error={error}
        onOpen={setOpen}
      />
      {open && <MakerDrawer maker={open} onClose={() => setOpen(null)} />}
      {adding && <NewMaker onClose={() => setAdding(false)} />}
    </>
  );
}

function MakerDrawer({ maker, onClose }: { maker: Party; onClose: () => void }) {
  const navigate = useNavigate();
  const name = useName();
  const itemName = useItemName();
  const [paper, setPaper] = useState<string | null>(null);
  const { data, isLoading, error } = usePapers<FabricIssue>('fabric-issues', {
    kind: 'OUTSIDE_MAKER',
    workshopId: maker.id,
  });
  const cols: Col<FabricIssue>[] = [
    {
      id: 'no',
      header: S.ds.cols.doc,
      cell: (r) => (
        <b>
          <Ltr>{r.docNo ?? '—'}</Ltr>
        </b>
      ),
    },
    { id: 'at', header: S.ds.cols.date, cell: (r) => formatDateTime(r.createdAt) },
    {
      id: 'items',
      header: m.items,
      cell: (r) => joinList([...new Set(r.lines.map((l) => itemName(l.item)))]),
    },
    {
      id: 'total',
      header: m.total,
      num: true,
      cell: (r) => paperTotal(r),
    },
    {
      id: 'st',
      header: S.ds.cols.status,
      cell: (r) => <StatusChip type="FABRIC_ISSUE" status={r.status} />,
    },
  ];
  if (paper) return <IssueDrawer id={paper} onClose={() => setPaper(null)} />;
  return (
    <SideDrawer
      wide
      open
      onClose={onClose}
      title={name(maker)}
      subtitle={m.sentToMaker}
      footer={
        <Can perm="fabric.issue">
          <button
            type="button"
            className="ds-btn primary"
            onClick={() => navigate(`/fabric/issues/new?kind=OUTSIDE_MAKER&workshopId=${maker.id}`)}
          >
            {m.newIssue}
          </button>
        </Can>
      }
    >
      <DataTable
        short
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        empty={m.nothingSent}
        onOpen={(r) => setPaper(r.id)}
      />
    </SideDrawer>
  );
}

function NewMaker({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [names, setNames] = useState<NamePair>(initNames(null));
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api('/workshops', {
        method: 'POST',
        json: { ...nameBody(names, 'name'), phone, notes, kind: 'OUTSIDE_MAKER' },
      }),
    onSuccess: async () => {
      notifyOk(S.md.saved);
      await qc.invalidateQueries({ queryKey: MD_KEY });
      onClose();
    },
  });
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={m.addMaker}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={save.isPending || !namesOk(names, { enRequired: false })}
          onClick={() => save.mutate()}
        >
          {m.save}
        </button>
      }
    >
      <NameFields value={names} onChange={setNames} enRequired={false} />
      <TextField label={S.md.phone} value={phone} ltr onChange={setPhone} />
      <TextField label={m.notes} value={notes} onChange={setNotes} />
    </SideDrawer>
  );
}
