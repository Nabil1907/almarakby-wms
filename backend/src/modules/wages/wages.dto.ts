import type { ProductionPart } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { NotAPrice } from '../../common/decorators';

const asText = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;
/** `2026-12-26` */
const IsDay = (): PropertyDecorator => (target, key) => {
  Matches(/^\d{4}-\d{2}-\d{2}$/)(target, key as string);
  IsISO8601({ strict: true })(target, key as string);
};
/** Up to a piastre, never through a JavaScript number. */
const IsMoney =
  (message: string): PropertyDecorator =>
  (target, key) => {
    Transform(asText)(target, key);
    Matches(/^\d{1,9}(\.\d{1,2})?$/, { message })(target, key as string);
  };

export class StartWeekDto {
  @IsDay() startWeek!: string;
}

export class PricesQuery {
  /** One of the three weeks a price can start from; without it, the week being paid. */
  @IsOptional() @IsDay() fromWeek?: string;
}
class StepPriceDto {
  @IsUUID() stepId!: string;
  @IsMoney('السعر غير صالح') price!: string;
}
export class SavePricesDto {
  @IsDay() fromWeek!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(300)
  @ArrayUnique((p: StepPriceDto) => p.stepId)
  @ValidateNested({ each: true })
  @Type(() => StepPriceDto)
  prices!: StepPriceDto[];
}

/*
 * What the routes answer. Wages are not the prices of goods: `wages.view` opens them, not `prices.view`, so the price
 * mask must leave them alone (@NotAPrice). The service never puts them in an answer for someone without that key.
 */

// @response-dto
export class LaterPriceDto {
  fromWeek!: string;
  @NotAPrice() price!: string;
}
// @response-dto
export class StepRowDto {
  id!: string;
  stageNo!: number;
  part!: ProductionPart;
  nameAr!: string;
  nameEn!: string;
  @NotAPrice() price!: string | null;
  /** Pieces in the week chosen. */
  made!: number;
  pay!: string | null;
  /** Another price that is already written for a later week. */
  later!: LaterPriceDto | null;
}
export class PriceListDto {
  fromWeek!: string;
  /** The week being paid, the running one, the next. */
  weeks!: string[];
  steps!: StepRowDto[];
}
