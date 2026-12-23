import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../common/decorators';
import { DOCUMENT_STATUSES, DOCUMENT_TYPE_LETTER, PRISMA_ENUMS } from '../common/enums';
import {
  AUDIT_EVENT_LABELS,
  DOCUMENT_STATUS_LABELS,
  ENUM_LABELS,
  PERMISSION_MODULE_LABELS,
} from '../common/labels.ar';
import {
  AUDIT_EVENT_LABELS_EN,
  DOCUMENT_STATUS_LABELS_EN,
  ENUM_LABELS_EN,
  PERMISSION_MODULE_LABELS_EN,
} from '../common/labels.en';
import { PERMISSIONS, PERMISSION_MODULES } from '../common/permissions';
import { TransactionManager } from '../prisma/transaction-manager';

/** Any logged-in user: the frontend needs these to render labels and scope pickers. */
@ApiTags('meta')
@Authenticated()
@Controller('meta')
export class MetaController {
  constructor(private readonly tx: TransactionManager) {}

  /** The catalog grouped by module, with Arabic names. */
  @Get('permissions')
  permissions() {
    return {
      modules: PERMISSION_MODULES.map((key) => ({
        key,
        labelAr: PERMISSION_MODULE_LABELS[key],
        labelEn: PERMISSION_MODULE_LABELS_EN[key],
        permissions: Object.entries(PERMISSIONS)
          .filter(([, def]) => def.module === key)
          .map(([k, def]) => ({
            key: k,
            module: def.module,
            nameAr: def.nameAr,
            nameEn: def.nameEn,
          })),
      })),
    };
  }

  /** Factories and warehouses for the scope pickers. */
  @Get('scopes')
  async scopes() {
    const [factories, warehouses] = await Promise.all([
      this.tx.client.factory.findMany({
        where: { isActive: true },
        select: { id: true, code: true, nameAr: true, nameEn: true },
        orderBy: { code: 'asc' },
      }),
      this.tx.client.warehouse.findMany({
        where: { isActive: true },
        select: { id: true, code: true, nameAr: true, nameEn: true, factoryId: true },
        orderBy: { code: 'asc' },
      }),
    ]);
    return { factories, warehouses };
  }

  /** Roles for pickers (id, code, name only). The full role admin API needs roles.manage. */
  @Get('roles')
  roles() {
    return this.tx.client.role.findMany({
      where: { isActive: true },
      select: { id: true, code: true, nameAr: true, nameEn: true },
      orderBy: { code: 'asc' },
    });
  }

  @Get('enums')
  enums() {
    const enums = Object.fromEntries(
      Object.entries(PRISMA_ENUMS).map(([name, values]) => [
        name,
        Object.keys(values).map((value) => ({
          value,
          labelAr: (ENUM_LABELS as Record<string, Record<string, string>>)[name][value],
          labelEn: (ENUM_LABELS_EN as Record<string, Record<string, string>>)[name][value],
        })),
      ]),
    );
    const documentStatuses = Object.fromEntries(
      Object.entries(DOCUMENT_STATUSES).map(([type, statuses]) => [
        type,
        statuses.map((value) => ({
          value,
          labelAr: (DOCUMENT_STATUS_LABELS as Record<string, Record<string, string>>)[type][value],
          labelEn: (DOCUMENT_STATUS_LABELS_EN as Record<string, Record<string, string>>)[type][
            value
          ],
        })),
      ]),
    );
    return {
      enums,
      documentStatuses,
      documentTypeLetters: DOCUMENT_TYPE_LETTER,
      auditEvents: Object.entries(AUDIT_EVENT_LABELS).map(([value, labelAr]) => ({
        value,
        labelAr,
        labelEn: AUDIT_EVENT_LABELS_EN[value],
      })),
    };
  }
}
