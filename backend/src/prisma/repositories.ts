import { AttachmentRepository } from '../modules/documents/attachment.repository';
import { CategoryRepository } from '../modules/catalog/category.repository';
import { ColorRepository } from '../modules/catalog/color.repository';
import { CurrencyRepository } from '../modules/settings/currency.repository';
import { SettingRepository } from '../modules/settings/setting.repository';
import { UnitRepository } from '../modules/catalog/unit.repository';
import { UsageRepository } from '../modules/usage/usage.repository';

/** Every repository. PrismaModule provides them globally; they depend on nothing but the TransactionManager. */
export const REPOSITORIES = [
  AttachmentRepository,
  CategoryRepository,
  ColorRepository,
  CurrencyRepository,
  SettingRepository,
  UnitRepository,
  UsageRepository,
];
