import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, ScopeType } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { assertTestDatabase } from './env';
import { PASSWORD } from './fixtures/users';

// Also guards a spec started with an ad-hoc jest config, which skips the project's setup files.
assertTestDatabase();

export { PASSWORD };

export async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app, { CORS_ORIGIN: 'http://localhost:5173' });
  await app.init();
  return app;
}

export const http = (app: INestApplication) => request(app.getHttpServer());

export interface LoggedIn {
  token: string;
  cookie: string;
  auth: { Authorization: string };
}

export async function login(
  app: INestApplication,
  username: string,
  password = PASSWORD,
): Promise<LoggedIn> {
  const res = await http(app).post('/auth/login').send({ username, password }).expect(200);
  const set = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie =
    (set ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('refresh_token=')) ?? '';
  return {
    token: res.body.accessToken,
    cookie,
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Creates an isolated user (so tests never mutate the seeded demo users). */
export async function makeUser(
  prisma: PrismaClient,
  opts: {
    role?: string;
    scopeType?: ScopeType;
    factoryCode?: string;
    mustChangePassword?: boolean;
    isActive?: boolean;
    password?: string;
  } = {},
) {
  const username = `t_${randomUUID().slice(0, 8)}`;
  const user = await prisma.user.create({
    data: {
      username,
      fullNameAr: `مستخدم ${username}`,
      fullNameEn: `User ${username}`,
      passwordHash: await argon2.hash(opts.password ?? PASSWORD, { type: argon2.argon2id }),
      mustChangePassword: opts.mustChangePassword ?? false,
      isActive: opts.isActive ?? true,
    },
  });
  if (opts.role) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: opts.role } });
    const factory = opts.factoryCode
      ? await prisma.factory.findUniqueOrThrow({ where: { code: opts.factoryCode } })
      : null;
    await prisma.userRole.create({
      data: {
        userId: user.id,
        roleId: role.id,
        scopeType: opts.scopeType ?? (factory ? 'FACTORY' : 'ALL'),
        factoryId: factory?.id ?? null,
      },
    });
  }
  return { ...user, username, password: opts.password ?? PASSWORD };
}

export async function factoryIds(prisma: PrismaClient) {
  const rows = await prisma.factory.findMany();
  return Object.fromEntries(rows.map((f) => [f.code, f.id])) as Record<'F1' | 'F2', string>;
}

const usedBaseCodes = new Set<string>();

/** A random 3-letter item base code, never the same twice in one test file (each file starts from a clean database). */
export function rndBaseCode(): string {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const pick = (from: string) => from[Math.floor(Math.random() * from.length)];
  let code: string;
  do code = pick('XYZ') + pick(a) + pick(a);
  while (usedBaseCodes.has(code)); // no seeded base starts with X, Y or Z
  usedBaseCodes.add(code);
  return code;
}

export const rndName = (prefix = 'اختبار') => `${prefix} ${randomUUID().slice(0, 6)}`;
export const rndEn = (prefix = 'Test') => `${prefix} ${randomUUID().slice(0, 6)}`;

/** Inserts a document and a stock movement for the item, which makes the item "used". */
export async function markItemUsed(prisma: PrismaClient, itemId: string, warehouseId: string) {
  const user = await prisma.user.findFirstOrThrow({ where: { username: 'owner' } });
  const wh = await prisma.warehouse.findUniqueOrThrow({ where: { id: warehouseId } });
  const year = 2000 + Math.floor(Math.random() * 90000);
  const doc = await prisma.document.create({
    data: {
      type: 'RECEIPT',
      factoryId: wh.factoryId,
      year,
      number: Math.floor(Math.random() * 1_000_000),
      status: 'POSTED',
      warehouseId,
      createdById: user.id,
    },
  });
  await prisma.stockMovement.create({
    data: {
      documentId: doc.id,
      itemId,
      warehouseId,
      qty: '10',
      movementType: 'RECEIPT',
      createdById: user.id,
    },
  });
}

export async function auditCount(prisma: PrismaClient, where: object = {}) {
  return prisma.auditLog.count({ where: { result: 'SUCCESS', ...where } });
}
