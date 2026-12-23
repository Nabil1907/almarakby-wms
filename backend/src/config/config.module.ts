import { Global, Module } from '@nestjs/common';
import 'dotenv/config';
import { validateEnv, type Env } from './env';

export const ENV = Symbol('ENV');

/** Typed, validated environment. Inject with `@Inject(ENV) env: Env`. */
@Global()
@Module({
  providers: [{ provide: ENV, useFactory: (): Env => validateEnv(process.env) }],
  exports: [ENV],
})
export class ConfigModule {}
