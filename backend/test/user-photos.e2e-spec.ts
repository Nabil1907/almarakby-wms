import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import { uploadsDir } from '../src/common/uploads';
import { http, login, type LoggedIn } from './helpers';
import { binary, harness, type Harness } from './stock-helpers';

/** A person's picture: their own to change, the admin's for anybody, and nobody's who is not signed in. */
describe('user pictures (e2e)', () => {
  let h: Harness;
  let app: INestApplication;
  const as = {} as Record<'admin' | 'keeper1' | 'keeper2', LoggedIn>;
  type Who = keyof typeof as;
  const id = {} as Record<Who, string>;

  const picture = (width = 600, height = 400) =>
    sharp({ create: { width, height, channels: 3, background: '#336699' } });
  const send = (who: Who, path: string, file: Buffer, filename = 'me.jpg') =>
    http(app)
      .post(path)
      .set(as[who].auth)
      .attach('file', file, { filename, contentType: 'image/jpeg' });
  const read = (who: Who, photoId: string) =>
    http(app)
      .get(`/user-photos/${photoId}`)
      .set(as[who].auth)
      .buffer(true)
      .parse(binary as never);
  const mine = async (who: Who) => (await http(app).get('/me').set(as[who].auth).expect(200)).body;
  const fileOf = (photoId: string) => join(uploadsDir('avatars'), `${photoId}.webp`);

  beforeAll(async () => {
    h = await harness();
    app = h.app;
    for (const who of ['admin', 'keeper1', 'keeper2'] as const) {
      as[who] = await login(app, who);
      id[who] = (await mine(who)).id;
    }
  });
  afterAll(() => app.close());

  it('keeps a small square without the hidden data, turned the way it was held', async () => {
    const jpeg = await picture(600, 400)
      .withExif({ IFD0: { Make: 'SECRET-PHONE' }, IFD3: { GPSLatitude: '30/1 2/1 0/1' } })
      .jpeg()
      .toBuffer();
    expect(jpeg.includes('SECRET-PHONE')).toBe(true);
    const { photoId } = (await send('keeper1', '/me/photo', jpeg).expect(200)).body;
    expect((await mine('keeper1')).photoId).toBe(photoId);

    const got = await read('keeper2', photoId).expect(200);
    expect(got.headers['content-type']).toBe('image/webp');
    const meta = await sharp(got.body).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
    expect(meta.exif).toBeUndefined();
    expect((got.body as Buffer).includes('SECRET-PHONE')).toBe(false);
    await http(app).get(`/user-photos/${photoId}`).expect(401);
  });

  it('takes JPG, PNG and WebP by what they are, not by their name', async () => {
    for (const file of [
      await picture().jpeg().toBuffer(),
      await picture().png().toBuffer(),
      await picture().webp().toBuffer(),
    ])
      await send('keeper1', '/me/photo', file).expect(200);
    const before = (await mine('keeper1')).photoId;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes()]);
    for (const file of [
      svg,
      Buffer.from('MZ not a picture'),
      broken,
      await picture().gif().toBuffer(),
    ]) {
      const res = await send('keeper1', '/me/photo', file).expect(400);
      expect(res.body.code).toBe('INVALID_FILE_TYPE');
    }
    const res = await send('keeper1', '/me/photo', Buffer.alloc(5 * 1024 * 1024 + 1, 0xff));
    expect(res.status).toBe(413);
    expect((await mine('keeper1')).photoId).toBe(before);
  });

  it('a new picture replaces the old one, and removing it leaves nothing behind', async () => {
    const first = (await send('keeper1', '/me/photo', await picture().png().toBuffer())).body
      .photoId;
    const second = (await send('keeper1', '/me/photo', await picture().png().toBuffer())).body
      .photoId;
    expect(existsSync(fileOf(first))).toBe(false);
    expect(existsSync(fileOf(second))).toBe(true);
    await read('keeper1', first).expect(404);
    await http(app).delete('/me/photo').set(as.keeper1.auth).expect(200);
    expect(existsSync(fileOf(second))).toBe(false);
    expect((await mine('keeper1')).photoId).toBeNull();
    await read('keeper1', second).expect(404);
    await read('keeper1', randomUUID()).expect(404);
    // Nothing to remove is no mistake, and is not written down again.
    await http(app).delete('/me/photo').set(as.keeper1.auth).expect(200);
    const log = await h.prisma.auditLog.findMany({
      where: { action: 'users.photo_remove', entityId: id.keeper1 },
    });
    expect(log).toHaveLength(1);
  });

  it("the admin changes anybody's; a user only their own", async () => {
    const file = await picture().png().toBuffer();
    await send('keeper2', `/users/${id.keeper1}/photo`, file).expect(403);
    await http(app).delete(`/users/${id.admin}/photo`).set(as.keeper2.auth).expect(403);
    const { photoId } = (await send('admin', `/users/${id.keeper2}/photo`, file).expect(200)).body;
    const list = (await http(app).get('/users?pageSize=200').set(as.admin.auth).expect(200)).body;
    expect(list.items.find((u: { id: string }) => u.id === id.keeper2).photoId).toBe(photoId);
    const log = (await http(app).get('/audit').set(as.admin.auth).expect(200)).body;
    expect(log.items[0].user).toHaveProperty('photoId');
    await http(app).delete(`/users/${id.keeper2}/photo`).set(as.admin.auth).expect(200);
    await send('admin', `/users/${randomUUID()}/photo`, file).expect(404);
  });
});

const randomBytes = () => Buffer.from(randomUUID().repeat(20));
