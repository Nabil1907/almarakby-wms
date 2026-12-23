import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, http, login, makeUser, PASSWORD, sleep } from './helpers';

describe('auth (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  let admin: Awaited<ReturnType<typeof login>>;

  beforeAll(async () => {
    app = await createApp();
    admin = await login(app, 'admin');
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const audited = (action: string, entityId: string) =>
    prisma.auditLog.count({ where: { action, entityId } });

  it('logs in: access token in the body, refresh token in a strict httpOnly secure cookie', async () => {
    const u = await makeUser(prisma);
    const res = await http(app)
      .post('/auth/login')
      .send({ username: u.username, password: PASSWORD })
      .expect(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeUndefined();
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refresh_token='),
    )!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    // only the hash is stored
    const session = await prisma.session.findFirstOrThrow({ where: { userId: u.id } });
    expect(session.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(cookie).not.toContain(session.refreshTokenHash);
    const me = await http(app)
      .get('/me')
      .set({ Authorization: `Bearer ${res.body.accessToken}` })
      .expect(200);
    expect(me.body).toMatchObject({ username: u.username, mustChangePassword: false });
    expect(me.body.passwordHash).toBeUndefined();
    expect(await audited('auth.login', u.id)).toBe(1);
  });

  it('never says whether the username or the password was wrong', async () => {
    const u = await makeUser(prisma);
    const wrongPass = await http(app)
      .post('/auth/login')
      .send({ username: u.username, password: 'nope-nope' })
      .expect(401);
    const unknown = await http(app)
      .post('/auth/login')
      .send({ username: 'no_such_user', password: 'nope-nope' })
      .expect(401);
    expect(wrongPass.body).toEqual(unknown.body);
    expect(wrongPass.body.message).toBe('بيانات الدخول غير صحيحة');
  });

  it('locks the account for 15 minutes after 5 failures, even with the right password', async () => {
    const u = await makeUser(prisma);
    for (let i = 0; i < 5; i++) {
      await http(app)
        .post('/auth/login')
        .send({ username: u.username, password: 'wrong-pass' })
        .expect(401);
    }
    const res = await http(app)
      .post('/auth/login')
      .send({ username: u.username, password: PASSWORD })
      .expect(429);
    expect(res.body.code).toBe('ACCOUNT_LOCKED');
    expect(res.body.details.minutesLeft).toBeGreaterThan(13);
    expect(res.body.message).toContain('دقيقة');
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(await audited('auth.lockout', u.id)).toBe(1);
    expect(await audited('auth.login_failed', u.id)).toBeGreaterThanOrEqual(5);
  });

  it('rotates the refresh token; reusing a rotated one outside the grace window revokes every session', async () => {
    const u = await makeUser(prisma);
    // No grace: any reuse of a rotated token here is theft, deterministically.
    await http(app)
      .put('/settings')
      .set(admin.auth)
      .send({ 'auth.refreshGraceSeconds': 0 })
      .expect(200);
    const first = await login(app, u.username);
    const second = await login(app, u.username); // another device

    const rotated = await http(app).post('/auth/refresh').set('Cookie', first.cookie).expect(200);
    const newCookie = (rotated.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(newCookie).not.toBe(first.cookie);
    const old = await prisma.session.findFirstOrThrow({
      where: { replacedById: { not: null }, userId: u.id },
    });
    expect(old.revokedReason).toBe('rotated');

    // the old token comes back: theft
    await http(app).post('/auth/refresh').set('Cookie', first.cookie).expect(401);
    await http(app)
      .get('/me')
      .set({ Authorization: `Bearer ${rotated.body.accessToken}` })
      .expect(401);
    await http(app).get('/me').set(second.auth).expect(401);
    await http(app).post('/auth/refresh').set('Cookie', newCookie).expect(401);
    expect(await prisma.session.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
    expect(await audited('auth.token_reuse', old.id)).toBe(1);
    await http(app)
      .put('/settings')
      .set(admin.auth)
      .send({ 'auth.refreshGraceSeconds': 30 })
      .expect(200);
  });

  describe('0.1 refresh grace window (two tabs racing is not theft)', () => {
    it('two parallel refreshes with the same token both succeed and leave one live session chain', async () => {
      const u = await makeUser(prisma);
      const s = await login(app, u.username);
      const sessionId = s.cookie.split('=')[1].split('.')[0];
      const [a, b] = await Promise.all([
        http(app).post('/auth/refresh').set('Cookie', s.cookie),
        http(app).post('/auth/refresh').set('Cookie', s.cookie),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await audited('auth.refresh_grace', sessionId)).toBeGreaterThanOrEqual(1);
      const live = await prisma.session.findMany({ where: { userId: u.id, revokedAt: null } });
      expect(live).toHaveLength(1);
      // One of the two tabs may have been rotated again under the hood (the grace path can rotate
      // more than once to reach the live tip), so its own access token is no longer current - but
      // at least one of the two tokens handed back must still work.
      const statuses = await Promise.all(
        [a, b].map((r) =>
          http(app)
            .get('/me')
            .set({ Authorization: `Bearer ${r.body.accessToken}` })
            .then((res) => res.status),
        ),
      );
      expect(statuses).toContain(200);
    });

    it('reuse after the grace window has passed is still theft', async () => {
      const u = await makeUser(prisma);
      await http(app)
        .put('/settings')
        .set(admin.auth)
        .send({ 'auth.refreshGraceSeconds': 1 })
        .expect(200);
      const s = await login(app, u.username);
      const sessionId = s.cookie.split('=')[1].split('.')[0];
      await http(app).post('/auth/refresh').set('Cookie', s.cookie).expect(200);
      await sleep(1100);
      await http(app).post('/auth/refresh').set('Cookie', s.cookie).expect(401);
      expect(await prisma.session.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
      expect(await audited('auth.token_reuse', sessionId)).toBe(1);
      await http(app)
        .put('/settings')
        .set(admin.auth)
        .send({ 'auth.refreshGraceSeconds': 30 })
        .expect(200);
    });
  });

  it('logout revokes the session', async () => {
    const u = await makeUser(prisma);
    const s = await login(app, u.username);
    await http(app).post('/auth/logout').set('Cookie', s.cookie).expect(204);
    await http(app).post('/auth/refresh').set('Cookie', s.cookie).expect(401);
    await http(app).get('/me').set(s.auth).expect(401);
    expect(await audited('auth.logout', u.id)).toBe(1);
  });

  it('a deactivated user cannot log in or refresh, and their access token dies at once', async () => {
    const u = await makeUser(prisma, { role: 'storekeeper', factoryCode: 'F1' });
    const s = await login(app, u.username);
    await http(app).get('/me').set(s.auth).expect(200);

    await http(app).post(`/users/${u.id}/deactivate`).set(admin.auth).expect(200);
    await http(app).get('/me').set(s.auth).expect(401);
    await http(app).post('/auth/refresh').set('Cookie', s.cookie).expect(401);
    const res = await http(app)
      .post('/auth/login')
      .send({ username: u.username, password: PASSWORD })
      .expect(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    expect(await prisma.session.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
  });

  it('mustChangePassword blocks everything except /me, /me/password and logout', async () => {
    const u = await makeUser(prisma, {
      role: 'warehouse_manager',
      factoryCode: 'F1',
      mustChangePassword: true,
    });
    const s = await login(app, u.username);
    const other = await login(app, u.username);

    const blocked = await http(app).get('/rbac/_demo-price').set(s.auth).expect(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await http(app).get('/me/permissions').set(s.auth).expect(403);
    const me = await http(app).get('/me').set(s.auth).expect(200);
    expect(me.body.mustChangePassword).toBe(true);

    await http(app)
      .post('/me/password')
      .set(s.auth)
      .send({ currentPassword: 'wrong-one', newPassword: 'Brand#New123' })
      .expect(400);
    await http(app)
      .post('/me/password')
      .set(s.auth)
      .send({ currentPassword: PASSWORD, newPassword: 'short' })
      .expect(400);
    await http(app)
      .post('/me/password')
      .set(s.auth)
      .send({ currentPassword: PASSWORD, newPassword: 'Brand#New123' })
      .expect(204);

    await http(app).get('/rbac/_demo-price').set(s.auth).expect(200); // this session survives
    await http(app).get('/me').set(other.auth).expect(401); // all other sessions are revoked
    await http(app)
      .post('/auth/login')
      .send({ username: u.username, password: PASSWORD })
      .expect(401);
    await http(app)
      .post('/auth/login')
      .send({ username: u.username, password: 'Brand#New123' })
      .expect(200);
    expect(await audited('auth.password_change', u.id)).toBeGreaterThanOrEqual(2);
  });
});
