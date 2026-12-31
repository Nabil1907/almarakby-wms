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
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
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

class WorkerPriceDto {
  @IsUUID() workerId!: string;
  /** Null for the step's own price again. */
  @ValidateIf((p: WorkerPriceDto) => p.price !== null)
  @IsMoney('السعر غير صالح')
  price!: string | null;
}
export class SaveWorkerPricesDto {
  @IsDay() fromWeek!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @ArrayUnique((p: WorkerPriceDto) => p.workerId)
  @ValidateNested({ each: true })
  @Type(() => WorkerPriceDto)
  prices!: WorkerPriceDto[];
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

export class WeekQuery {
  /** Any day of it; without it, the last week that ended. */
  @IsOptional() @IsDay() week?: string;
}
export class PaydayQuery extends WeekQuery {
  @IsUUID() factoryId!: string;
}
class PaymentDto {
  /** Made by the screen, so pressing twice pays once. */
  @IsUUID() id!: string;
  @IsUUID() workerId!: string;
  /** What the screen shows this person will receive. */
  @IsMoney('المبلغ غير صالح') net!: string;
}
export class PayDto {
  @IsUUID() factoryId!: string;
  @IsDay() week!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @ArrayUnique((p: PaymentDto) => p.workerId)
  @ArrayUnique((p: PaymentDto) => p.id)
  @ValidateNested({ each: true })
  @Type(() => PaymentDto)
  people!: PaymentDto[];
}
export class CancelPaymentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2, { message: 'اكتب السبب' })
  @MaxLength(300)
  reason!: string;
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
  /** Craftsmen with a price of their own on it, and what they made and are paid for that in the week. */
  own!: { people: number; made: number; pay: string };
  /** Another price that is already written for a later week. */
  later!: LaterPriceDto | null;
}
// @response-dto
export class WorkerPriceRowDto {
  id!: string;
  name!: string;
  isActive!: boolean;
  factory!: { nameAr: string; nameEn: string | null };
  stations!: Station[];
  /** Made some of it in the week, or stands at a machine of it now. */
  isOnStep!: boolean;
  made!: number;
  /** Their own; null when they are paid the step's price. */
  @NotAPrice() price!: string | null;
  later!: { fromWeek: string; price: string | null } | null;
}
// @response-dto
export class StepWorkersDto {
  fromWeek!: string;
  /** The step's own price. */
  @NotAPrice() price!: string | null;
  workers!: WorkerPriceRowDto[];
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

/**
 * DUE can be paid; PAID was, and is read from its snapshot; PAID_LATER went into a later payday; CARRIED waits for the
 * next one; MISSING_PRICE has work without a price; ZERO adds up to nothing.
 */
export type WageState = 'DUE' | 'PAID' | 'PAID_LATER' | 'CARRIED' | 'MISSING_PRICE' | 'ZERO';
interface Name {
  nameAr: string;
  nameEn: string | null;
}
export class PaydayRowDto {
  id!: string;
  name!: string;
  isActive!: boolean;
  stations!: Station[];
  /** Of the week itself, as the next three. */
  pieces!: number;
  piecePay!: string | null;
  pocketMoney!: string;
  advances!: string;
  /** Everything open from earlier weeks; below zero when the craftsman owes it. */
  before!: string | null;
  net!: string | null;
  state!: WageState;
  settlement!: {
    id: string;
    payday: string;
    paidAt: Date;
    paidBy: Name;
    /** Only the last payment can be cancelled. */
    isLatest: boolean;
  } | null;
}
class PayWeekDto {
  week!: Week;
  payday!: string;
  isPayable!: boolean;
  isRunning!: boolean;
  today!: string;
}
export interface StepName extends Name {
  id: string;
  /** Stage and part, as the tabs of the prices page. */
  group: string;
}
export class PaydayDto extends PayWeekDto {
  totals!: {
    pieces: number;
    piecePay: string;
    pocketMoney: string;
    advances: string;
    /** Of those who can be paid and those who were. */
    toPay: string;
    toPayPeople: number;
    paid: string;
  };
  /** Steps with open output and no price, and whose accounts wait for it. */
  missing!: { step: StepName; workers: string[] }[];
  rows!: PaydayRowDto[];
}
// @response-dto
export class WorkLineDto {
  day!: string;
  step!: StepName;
  seriesNo!: string;
  qty!: number;
  @NotAPrice() price!: string | null;
  @NotAPrice() amount!: string | null;
}
// @response-dto
export class MoneyLineDto {
  day!: string;
  kind!: WageAdvanceKind;
  @NotAPrice() amount!: string;
}
/** Set on what was written after its own week had been paid: the Saturday of that week. */
interface Correction {
  correctsWeek: string | null;
}
export class StatementDto extends PayWeekDto {
  worker!: { id: string; name: string; isActive: boolean; factory: Name & { id: string } };
  account!: PaydayRowDto;
  work!: WorkLineDto[];
  money!: MoneyLineDto[];
  before!: { work: (WorkLineDto & Correction)[]; money: (MoneyLineDto & Correction)[] };
  /** Payments of this week that were cancelled. */
  cancelled!: {
    id: string;
    net: string;
    paidAt: Date;
    cancelledAt: Date;
    reason: string;
    by: Name;
  }[];
}
