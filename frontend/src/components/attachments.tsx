import { IconFileText } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { S } from '../i18n';
import {
  ATTACHABLE,
  addAttachment,
  attachmentPath,
  useAttachments,
  type Attachment,
  type AttachmentOwner,
} from '../lib/attachments';
import { formatNumber } from '../lib/format';
import { notifyOk } from '../lib/notify';
import { useAnyPermission, type NeededScope } from '../lib/permissions';
import { fetchBlob, openBlob } from '../lib/stock';

const t = S.cyc.files;

/** Photos and scans of a document, with a button to add one for whoever writes that document. */
export function Attachments({
  documentId,
  owner = 'documents',
  title = t.title,
  addKeys,
  scope,
}: {
  /** The id of the document, or of the `owner` record. */
  documentId: string;
  owner?: AttachmentOwner;
  title?: string;
  addKeys: string[];
  scope?: NeededScope;
}) {
  const qc = useQueryClient();
  const mayAdd = useAnyPermission(addKeys, scope);
  const { data } = useAttachments(documentId, owner);
  const add = useMutation({
    mutationFn: (file: File) => addAttachment(documentId, file, owner),
    onSuccess: async () => {
      notifyOk(t.added);
      await qc.invalidateQueries({ queryKey: ['attachments', documentId] });
    },
  });
  return (
    <section style={{ marginTop: 16 }}>
      <h3>{title}</h3>
      {data?.length === 0 && <p className="ds-muted">{t.none}</p>}
      <div className="ds-row" style={{ flexWrap: 'wrap', gap: 10 }}>
        {(data ?? []).map((a) => (
          <AttachmentTile key={a.id} documentId={documentId} owner={owner} file={a} />
        ))}
      </div>
      {mayAdd && (
        <label className="ds-btn sm" style={{ cursor: 'pointer', marginTop: 10 }}>
          {t.add}
          <input
            type="file"
            accept={ATTACHABLE}
            className="ds-visually-hidden"
            disabled={add.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) add.mutate(file);
              e.target.value = '';
            }}
          />
        </label>
      )}
    </section>
  );
}

function AttachmentTile({
  documentId,
  owner,
  file,
}: {
  documentId: string;
  owner: AttachmentOwner;
  file: Attachment;
}) {
  const image = file.mimeType.startsWith('image/');
  const path = attachmentPath(documentId, file, owner);
  const { data: blob } = useQuery({
    queryKey: ['attachments', documentId, file.id],
    queryFn: () => fetchBlob(path),
    enabled: image,
    staleTime: Infinity,
  });
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  const open = useMutation({ mutationFn: async () => openBlob(blob ?? (await fetchBlob(path))) });
  return (
    <button
      type="button"
      className="ds-btn ghost"
      style={{ height: 'auto', padding: 6, flexDirection: 'column', maxWidth: 140 }}
      title={file.fileName}
      onClick={() => open.mutate()}
    >
      {src ? (
        <img
          src={src}
          alt={file.fileName}
          style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 8 }}
        />
      ) : (
        <IconFileText size={40} aria-hidden />
      )}
      <small style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 120 }}>
        <bdi>{file.fileName}</bdi>
      </small>
    </button>
  );
}

/** Files chosen in a form, before the document they belong to exists. */
export function FilesField({
  files,
  onChange,
}: {
  files: File[];
  onChange: (files: File[]) => void;
}) {
  return (
    <div className="ds-row" style={{ flexWrap: 'wrap' }}>
      <label className="ds-btn" style={{ cursor: 'pointer' }}>
        {t.add}
        <input
          type="file"
          multiple
          accept={ATTACHABLE}
          aria-label={t.add}
          className="ds-visually-hidden"
          onChange={(e) => {
            onChange([...files, ...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </label>
      {files.length > 0 && (
        <>
          <span>{t.picked(formatNumber(files.length))}</span>
          <button type="button" className="ds-btn sm ghost" onClick={() => onChange([])}>
            {S.common.remove}
          </button>
        </>
      )}
    </div>
  );
}
