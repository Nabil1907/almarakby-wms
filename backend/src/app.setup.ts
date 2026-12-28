import './common/bigint-json';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { NoNullCharsPipe } from './common/no-null-chars.pipe';
import type { Env } from './config/env';

/** Everything main.ts and the e2e tests must share. */
export function configureApp(app: INestApplication, env: Pick<Env, 'CORS_ORIGIN'>): void {
  app.use(cookieParser());
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
    credentials: true,
    exposedHeaders: ['x-request-id', 'content-disposition'],
  });
  app.useGlobalPipes(
    new NoNullCharsPipe(),
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
}
