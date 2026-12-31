import { WageAdvanceKind, type ProductionPart } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { NotAPrice } from '../../common/decorators';
import type { Week } from '../production/production-days';
import type { Station } from './wage-account.repository';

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

export class DayQuery {
  @IsUUID() factoryId!: string;
  /** Today without it. */
  @IsOptional() @IsDay() day?: string;
}
export class AdvanceChangeDto {
  /** Made by the screen for the row this writes. */
  @IsUUID() id!: string;
  @IsUUID() workerId!: string;
  @IsEnum(WageAdvanceKind) kind!: WageAdvanceKind;
  /** Zero takes the entry away. */
  @IsMoney('المبلغ غير صالح') amount!: string;
  /** What the box had when the screen loaded it. */
  @IsMoney('المبلغ غير صالح') loaded!: string;
}
export class SaveAdvancesDto {
  @IsUUID() factoryId!: string;
  @IsDay() day!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(2000)
  @ArrayUnique((c: AdvanceChangeDto) => `${c.workerId} ${c.kind}`)
  @ArrayUnique((c: AdvanceChangeDto) => c.id)
  @ValidateNested({ each: true })
  @Type(() => AdvanceChangeDto)
  changes!: AdvanceChangeDto[];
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

// @response-dto
export class DayEntryDto {
  @NotAPrice() amount!: string;
  /** The payday that took it off; it can no longer change. */
  settledOn!: string | null;
}
/** What someone earned. Left out of the answer for whoever may not see it. */
export class DayPayDto {
  /** The week's work up to the day, null when a price is missing. */
  piecePay!: string | null;
  before!: string | null;
  /** Before the money of the day itself. */
  left!: string | null;
}
export class DayRowDto {
  id!: string;
  name!: string;
  isActive!: boolean;
  stations!: Station[];
  pocket!: DayEntryDto | null;
  advance!: DayEntryDto | null;
  /** The last مصروف before the day. */
  usual!: string | null;
  /** Both kinds, from the week's Saturday to the day before. */
  weekTaken!: string;
  /** The week was already paid: what is written now goes to the next payday. */
  paidOn!: string | null;
  pay?: DayPayDto;
}
export class DayDto {
  day!: string;
  today!: string;
  week!: Week;
  days!: { date: string; isOff: boolean; canOpen: boolean }[];
  rows!: DayRowDto[];
}
