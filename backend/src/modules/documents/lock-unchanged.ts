import { conflict } from '../../common/errors';
import type { DocumentRepository } from './document.repository';

/**
 * Holds a document for the rest of the transaction, and stops when somebody changed its status since it was
 * read: a double click or two people at once would otherwise post the same paper twice.
 */
export async function lockUnchanged(
  documents: DocumentRepository,
  doc: { id: string; status: string },
): Promise<void> {
  const now = await documents.lockById(doc.id);
  if (now?.status !== doc.status) throw changedMeanwhile(now?.status);
}

export const changedMeanwhile = (status?: string) =>
  conflict(
    'CHANGED_MEANWHILE',
    'المستند اتغيّر من ثواني. اقفله وافتحه تاني',
    { status },
    'The document has just changed. Close it and open it again',
  );
