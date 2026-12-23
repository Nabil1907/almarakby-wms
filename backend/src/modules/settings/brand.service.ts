import { Injectable } from '@nestjs/common';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { badRequest } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import type { SettingKey } from './settings.service';

export type LogoVariant = 'dark' | 'light';

const DEFAULT_FILE: Record<LogoVariant, string> = {
  dark: 'elmarakby-logo-full-dark.png',
  light: 'elmarakby-logo-full-white.png',
};
const DEFAULT_SHIELD_FILE: Record<LogoVariant, string> = {
  dark: 'elmarakby-shield-dark.png',
  light: 'elmarakby-shield-white.png',
};
const SETTING_KEY: Record<LogoVariant, SettingKey> = {
  dark: 'company.logoDark',
  light: 'company.logoLight',
};
const ALLOWED_TYPES = ['image/png', 'image/svg+xml'];
const MAX_BYTES = 1 * 1024 * 1024;

function assetsDir(): string {
  const candidates = [
    join(__dirname, '..', '..', '..', 'assets', 'brand'),
    join(__dirname, '..', '..', '..', '..', 'assets', 'brand'),
    join(process.cwd(), 'assets', 'brand'),
  ];
  const found = candidates.find((d) => existsSync(join(d, DEFAULT_FILE.dark)));
  if (!found) throw new Error('brand assets not found (backend/assets/brand)');
  return found;
}

/**
 * The single place that resolves "the logo" to bytes: either the bundled Elmarakby PNG, or an
 * attachment an admin uploaded in /admin/settings (`company.logoDark` / `company.logoLight` hold
 * the attachment id). Every place in the app that shows the logo (frontend `useBrand()`, printed
 * documents, roll labels) goes through this, so replacing the logo needs no deploy.
 */
@Injectable()
export class BrandService {
  private readonly uploadsDir = join(process.cwd(), 'uploads', 'brand');

  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** The full logo (shield + wordmark), for headers and documents. */
  async getLogo(variant: LogoVariant): Promise<{ buffer: Buffer; mimeType: string }> {
    return this.resolve(variant, DEFAULT_FILE[variant]);
  }

  /** The shield alone, for small places (roll labels, favicon-sized spots). */
  async getShield(variant: LogoVariant): Promise<{ buffer: Buffer; mimeType: string }> {
    return this.resolve(variant, DEFAULT_SHIELD_FILE[variant]);
  }

  private async resolve(
    variant: LogoVariant,
    defaultFile: string,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const row = await this.tx.client.setting.findUnique({ where: { key: SETTING_KEY[variant] } });
    const attachmentId = row?.value as string | undefined;
    if (attachmentId && attachmentId !== 'default') {
      const att = await this.tx.client.attachment.findUnique({ where: { id: attachmentId } });
      if (att) {
        const buffer = await readFile(join(this.uploadsDir, att.storageKey));
        return { buffer, mimeType: att.mimeType };
      }
    }
    const buffer = await readFile(join(assetsDir(), defaultFile));
    return { buffer, mimeType: 'image/png' };
  }

  /** PNG or SVG, max 1 MB. Replaces the dark or light logo used everywhere, audited. */
  async setLogo(
    variant: LogoVariant,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    const userId = this.ctx.requireUserId();
    if (!ALLOWED_TYPES.includes(file.mimetype))
      throw badRequest(
        'INVALID_FILE_TYPE',
        'نوع الملف غير مسموح (PNG أو SVG فقط)',
        undefined,
        'File type not allowed (PNG or SVG only)',
      );
    if (file.size > MAX_BYTES)
      throw badRequest(
        'FILE_TOO_LARGE',
        'حجم الملف أكبر من 1 ميجابايت',
        undefined,
        'The file is larger than 1 MB',
      );
    await mkdir(this.uploadsDir, { recursive: true });
    const key = `${randomUUID()}-${file.originalname}`.replace(/[^\w.-]/g, '_');
    await writeFile(join(this.uploadsDir, key), file.buffer);
    return this.tx.run(async () => {
      const attachment = await this.tx.client.attachment.create({
        data: {
          entityType: 'BrandLogo',
          entityId: variant,
          storageKey: key,
          fileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          uploadedById: userId,
        },
      });
      const settingKey = SETTING_KEY[variant];
      const before = await this.tx.client.setting.findUnique({ where: { key: settingKey } });
      await this.tx.client.setting.upsert({
        where: { key: settingKey },
        update: { value: attachment.id, updatedById: userId },
        create: { key: settingKey, value: attachment.id, updatedById: userId },
      });
      await this.audit.record({
        action: 'settings.manage',
        entityType: 'Setting',
        entityId: settingKey,
        before: { [settingKey]: before?.value ?? 'default' },
        after: { [settingKey]: attachment.id },
      });
      return { variant, attachmentId: attachment.id };
    });
  }
}
