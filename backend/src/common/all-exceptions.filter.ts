import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { MESSAGES_EN } from './errors.en';
import type { RequestWithId } from './request-id.middleware';

/** `message` equals `messageAr` (kept so older clients keep working). */
export interface ErrorBody {
  code: string;
  message: string;
  messageAr: string;
  messageEn: string;
  details?: unknown;
}

const BY_STATUS: Record<number, { code: string; message: string }> = {
  400: { code: 'BAD_REQUEST', message: 'بيانات غير صالحة' },
  401: { code: 'UNAUTHORIZED', message: 'يجب تسجيل الدخول أولًا' },
  403: { code: 'FORBIDDEN', message: 'مش مسموح لك تعمل العملية دي' },
  404: { code: 'NOT_FOUND', message: 'العنصر المطلوب غير موجود' },
  409: { code: 'CONFLICT', message: 'تعارض في البيانات' },
  422: { code: 'UNPROCESSABLE', message: 'تعذر تنفيذ الطلب' },
  429: { code: 'TOO_MANY_REQUESTS', message: 'محاولات كثيرة، حاول لاحقًا' },
  500: { code: 'INTERNAL_ERROR', message: 'حدث خطأ غير متوقع' },
  503: { code: 'SERVICE_UNAVAILABLE', message: 'الخدمة غير متاحة حاليًا' },
};

/** Adds messageAr / messageEn to `{ code, message }` (English from the code table, else the status default). */
function withEn(b: { code: string; message: string; details?: unknown }): ErrorBody {
  return { ...b, messageAr: b.message, messageEn: MESSAGES_EN[b.code] ?? MESSAGES_EN.UNPROCESSABLE };
}

function describe(status: number): { code: string; message: string } {
  return (
    BY_STATUS[status] ??
    (status >= 500 ? BY_STATUS[500] : { code: `HTTP_${status}`, message: 'تعذر تنفيذ الطلب' })
  );
}

/** Every error leaves the API as `{ code, message, messageAr, messageEn, details? }`. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<RequestWithId>();

    let status = 500;
    let body: ErrorBody = withEn({ ...BY_STATUS[500] });

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      body = withEn({ ...describe(status) });
      const response = exception.getResponse();
      if (typeof response === 'object' && response !== null) {
        const r = response as { message?: unknown; messageEn?: string; details?: unknown; code?: unknown };
        // Business errors choose their own code and Arabic message.
        if (typeof r.code === 'string') {
          body.code = r.code;
          if (typeof r.message === 'string') body.message = body.messageAr = r.message;
          body.messageEn = r.messageEn ?? MESSAGES_EN[r.code] ?? body.messageEn;
        }
        if (r.details !== undefined) body.details = r.details;
        // class-validator errors arrive as message: string[]
        else if (Array.isArray(r.message)) body.details = r.message;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = 409;
        body = withEn({ ...describe(409), details: { fields: exception.meta?.target } });
      } else if (exception.code === 'P2025') {
        status = 404;
        body = withEn({ ...describe(404) });
      }
    }

    if (status >= 500) {
      this.logger.error(
        `[${req.id ?? '-'}] ${req.method} ${req.url}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    res.status(status).json(body);
  }
}
