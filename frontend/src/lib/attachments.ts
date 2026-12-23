import { useQuery } from '@tanstack/react-query';
import { both } from '../i18n';
import { ApiError, api } from './api';
import { notifyError } from './notify';
import { uploadFile } from './stock';

export interface Attachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/** What the server takes: photos and scans. */
export const ATTACHABLE = 'image/jpeg,image/png,application/pdf';

/** What the photos belong to: a stock document, an item, a line of a customer's fabric order, or an invoice. */
export type AttachmentOwner = 'documents' | 'items' | 'fabric-order-lines' | 'invoices';
const pathOf = (id: string, owner: AttachmentOwner) =>
  `${owner === 'documents' ? '/documents' : `/files/${owner}`}/${id}/attachments`;

export const useAttachments = (id: string, owner: AttachmentOwner = 'documents') =>
  useQuery({
    queryKey: ['attachments', id],
    queryFn: () => api<Attachment[]>(pathOf(id, owner)),
  });

export const addAttachment = (id: string, file: File, owner: AttachmentOwner = 'documents') =>
  uploadFile<Attachment>(pathOf(id, owner), file);

export const attachmentPath = (id: string, a: Attachment, owner: AttachmentOwner = 'documents') =>
  `${pathOf(id, owner)}/${a.id}/file`;

/**
 * Saves a new document, then its photos. A photo that fails does not lose the document: it stays saved, and
 * the message says to add the photo again from there.
 */
export async function saveWithFiles<T extends { id: string }>(saving: Promise<T>, files: File[]) {
  const doc = await saving;
  const sent = await Promise.allSettled(files.map((f) => addAttachment(doc.id, f)));
  if (sent.some((r) => r.status === 'rejected')) {
    const text = both((d) => d.cyc.files.failed);
    notifyError(new ApiError(400, 'UPLOAD_FAILED', text.ar, undefined, text.ar, text.en));
  }
  return doc;
}
