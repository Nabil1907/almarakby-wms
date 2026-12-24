import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { badRequest, notFound } from '../../common/errors';
import { uploadsDir } from '../../common/uploads';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { UserRepository } from './user.repository';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const SIDE = 256;
/** A small file can still unpack into a huge picture. */
const MAX_PIXELS = 50_000_000;

/** By the first bytes: the name and the type the browser sends prove nothing. */
function isPicture(b: Buffer): boolean {
  const jpeg = b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const png = b
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
  return jpeg || png || webp;
}

/**
 * صورة المستخدم. What is kept is never the uploaded file but a small square made from it, which carries none of
 * its hidden data (place, camera). A new picture gets a new id, so a browser may keep each one for good.
 */
@Injectable()
export class UserPhotosService {
  private readonly logger = new Logger(UserPhotosService.name);

  constructor(
    private readonly tx: TransactionManager,
    private readonly users: UserRepository,
    private readonly audit: AuditService,
  ) {}

  async set(userId: string, file: Buffer) {
    const picture = await this.square(file);
    const photoId = randomUUID();
    await mkdir(uploadsDir('avatars'), { recursive: true });
    await writeFile(this.pathOf(photoId), picture);
    try {
      return await this.replace(userId, photoId);
    } catch (e) {
      await this.forget(photoId);
      throw e;
    }
  }

  remove(userId: string) {
    return this.replace(userId, null);
  }

  async read(photoId: string): Promise<Buffer> {
    // Only a picture somebody has now: one that was removed is gone for everyone.
    if (await this.users.isPhotoInUse(photoId)) {
      const content = await readFile(this.pathOf(photoId)).catch(() => null);
      if (content) return content;
    }
    throw notFound('الصورة غير موجودة', 'Picture not found');
  }

  private async square(file: Buffer): Promise<Buffer> {
    const refused = () =>
      badRequest(
        'INVALID_FILE_TYPE',
        'الصورة لازم تكون JPG أو PNG أو WebP سليمة',
        undefined,
        'The picture must be a valid JPG, PNG or WebP',
      );
    if (!isPicture(file)) throw refused();
    try {
      return await sharp(file, { limitInputPixels: MAX_PIXELS })
        .rotate() // as the phone held it: that note goes away with the rest of the hidden data
        .resize(SIDE, SIDE, { fit: 'cover' })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw refused();
    }
  }

  private async replace(userId: string, photoId: string | null) {
    const old = await this.tx.run(async () => {
      const user = await this.users.lockPhoto(userId);
      if (!user) throw notFound('المستخدم غير موجود', 'User not found');
      if (user.photoId === photoId) return null;
      await this.users.setPhoto(userId, photoId);
      await this.audit.record({
        action: photoId ? 'users.photo_set' : 'users.photo_remove',
        entityType: 'User',
        entityId: userId,
        before: { photoId: user.photoId },
        after: { photoId },
      });
      return user.photoId;
    });
    // After the change is saved: a file left behind harms nobody, a missing one would.
    if (old) await this.forget(old);
    return { photoId };
  }

  private async forget(photoId: string) {
    await rm(this.pathOf(photoId), { force: true }).catch((e: Error) =>
      this.logger.warn(`Could not remove an old picture: ${e.message}`),
    );
  }

  private pathOf(photoId: string) {
    return join(uploadsDir('avatars'), `${photoId}.webp`);
  }
}
