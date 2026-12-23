import { Controller, Get } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ClsModule } from 'nestjs-cls';
import { RequestContextModule } from '../src/common/request-context';
import { Public } from '../src/common/decorators';
import { ConfigModule } from '../src/config/config.module';
import { AuditModule } from '../src/modules/audit/audit.module';
import { RbacModule } from '../src/modules/rbac/rbac.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { RedisModule } from '../src/redis/redis.module';

@Controller('throwaway')
class UnprotectedController {
  @Get()
  open() {
    return 'oops';
  }
}

@Controller('throwaway-ok')
class ProtectedController {
  @Get()
  @Public()
  open() {
    return 'fine';
  }
}

const base = [
  ConfigModule,
  ClsModule.forRoot({ global: true }),
  RequestContextModule,
  PrismaModule,
  RedisModule,
  AuditModule,
  RbacModule,
];

describe('boot check (e2e)', () => {
  it('refuses to start when a route has no permission decorator', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: base,
      controllers: [UnprotectedController],
    }).compile();
    const app = moduleRef.createNestApplication();
    await expect(app.init()).rejects.toThrow(
      /Unprotected endpoints[\s\S]*UnprotectedController\.open/,
    );
    await app.close().catch(() => undefined);
  });

  it('starts when every route is decorated', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: base,
      controllers: [ProtectedController],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    await app.close();
  });
});
