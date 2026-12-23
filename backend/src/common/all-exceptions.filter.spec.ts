import { ArgumentsHost, BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

function run(exception: unknown) {
  const json = jest.fn<void, [unknown]>();
  const status = jest.fn<{ json: typeof json }, [number]>(() => ({ json }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'GET', url: '/x', id: 'r1' }),
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return { status: status.mock.calls[0][0], body: json.mock.calls[0][0] as { details?: unknown; messageEn?: string } };
}

describe('AllExceptionsFilter', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('maps 404 to an Arabic message', () => {
    const { status, body } = run(new NotFoundException());
    expect(status).toBe(404);
    expect(body).toEqual({
      code: 'NOT_FOUND',
      message: 'العنصر المطلوب غير موجود',
      messageAr: 'العنصر المطلوب غير موجود',
      messageEn: 'The requested item was not found',
    });
  });

  it('puts validation messages in details', () => {
    const { body } = run(new BadRequestException(['a must be a string']));
    expect(body.details).toEqual(['a must be a string']);
  });

  it('hides unknown errors behind a 500', () => {
    const { status, body } = run(new Error('secret'));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});

describe('AllExceptionsFilter business errors', () => {
  it('lets an exception choose its own code and message', async () => {
    const { ForbiddenException } = await import('@nestjs/common');
    const { body } = run(
      new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'غيّر كلمة المرور' }),
    );
    expect(body).toMatchObject({
      code: 'PASSWORD_CHANGE_REQUIRED',
      message: 'غيّر كلمة المرور',
      messageAr: 'غيّر كلمة المرور',
      messageEn: 'You must change your password before continuing',
    });
  });

  it('an exception can carry its own English text', async () => {
    const { ConflictException } = await import('@nestjs/common');
    const { body } = run(
      new ConflictException({ code: 'FIELD_LOCKED', message: 'مقفول', messageEn: 'The factor is locked' }),
    );
    expect(body).toMatchObject({ code: 'FIELD_LOCKED', messageAr: 'مقفول', messageEn: 'The factor is locked' });
  });

  it('an unknown code still gets an English message', async () => {
    const { ConflictException } = await import('@nestjs/common');
    const { body } = run(new ConflictException({ code: 'SOMETHING_NEW', message: 'جديد' }));
    expect((body as { messageEn: string }).messageEn).toMatch(/^[\x20-\x7E]+$/);
  });
});
