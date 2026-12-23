import { randomUUID } from 'node:crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

export type RequestWithId = Request & { id?: string };

/** Idempotent: reuses a valid incoming x-request-id or makes one, and echoes it back. */
export function ensureRequestId(req: RequestWithId, res?: Response): string {
  if (req.id) return req.id;
  const incoming = req.header(REQUEST_ID_HEADER);
  const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.id = id;
  res?.setHeader(REQUEST_ID_HEADER, id);
  return id;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: RequestWithId, res: Response, next: NextFunction): void {
    ensureRequestId(req, res);
    next();
  }
}
