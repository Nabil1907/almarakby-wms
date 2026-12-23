import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { RedisService } from '../redis/redis.service';
import { HealthController } from './health.controller';
import { HealthRepository } from './health.repository';
import { HealthService } from './health.service';

async function build(dbOk: boolean, redisOk: boolean) {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      HealthService,
      {
        provide: HealthRepository,
        useValue: {
          ping: jest.fn(() => (dbOk ? Promise.resolve() : Promise.reject(new Error('db')))),
        },
      },
      {
        provide: RedisService,
        useValue: {
          ping: jest.fn(() =>
            redisOk ? Promise.resolve(true) : Promise.reject(new Error('redis')),
          ),
        },
      },
    ],
  }).compile();
  return moduleRef.get(HealthController);
}

describe('HealthController', () => {
  it('reports ok when DB and Redis are up', async () => {
    const res = await (await build(true, true)).check();
    expect(res).toMatchObject({ status: 'ok', db: 'up', redis: 'up' });
  });

  it('throws 503 with details when a dependency is down', async () => {
    const controller = await build(true, false);
    await expect(controller.check()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await controller.check().catch((e: ServiceUnavailableException) => {
      expect(e.getResponse()).toMatchObject({ details: { db: 'up', redis: 'down' } });
    });
  });
});
