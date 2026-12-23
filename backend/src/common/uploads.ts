import { resolve } from 'node:path';

/** Where uploaded files are kept: `backend/uploads`, or `UPLOADS_DIR` (the e2e tests use a temporary folder). */
export const uploadsDir = (...parts: string[]) =>
  resolve(process.cwd(), process.env.UPLOADS_DIR || 'uploads', ...parts);
