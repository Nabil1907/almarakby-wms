import { config } from 'dotenv';
import path from 'node:path';

/** Test environment: a separate `<db>_test` database and Redis db 1, never the dev data. */
export function testEnv() {
  config({ path: path.join(__dirname, '..', '.env'), quiet: true });
  const dev = new URL(
    process.env.DATABASE_URL ?? 'postgresql://almarakby:almarakby@localhost:5432/almarakby',
  );
  const devName = dev.pathname.replace('/', '').replace(/_test$/, '');
  const testName = `${devName}_test`;
  const db = new URL(dev);
  db.pathname = `/${testName}`;
  const admin = new URL(dev);
  admin.pathname = '/postgres';
  admin.search = '';
  const redis = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redis.pathname = '/1';
  return {
    testName,
    adminUrl: admin.toString(),
    env: {
      DATABASE_URL: db.toString(),
      REDIS_URL: redis.toString(),
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
      JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef',
      CORS_ORIGIN: 'http://localhost:5173',
    },
  };
}

Object.assign(process.env, testEnv().env);
