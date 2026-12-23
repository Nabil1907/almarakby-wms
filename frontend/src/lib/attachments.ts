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

export const useAttachments = (documentId: string) =>
  useQuery({
    queryKey: ['attachments', documentId],
    queryFn: () => api<Attachment[]>(`/documents/${documentId}/attachments`),
  });

export const addAttachment = (documentId: string, file: File) =>
  uploadFile<Attachment>(`/documents/${documentId}/attachments`, file);

export const attachmentPath = (documentId: string, a: Attachment) =>
  `/documents/${documentId}/attachments/${a.id}/file`;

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
