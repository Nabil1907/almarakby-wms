import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ProductionPart, WorkstationKind } from '../../common/enums';
import { CODE_MESSAGE, CODE_PATTERN } from '../../common/errors';
import { cleanName, NameAr, NameArOptional, NameEn, NameEnPatch } from '../../common/names';

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const clean = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? cleanName(value) : value;

type Part = keyof typeof ProductionPart;
type Kind = keyof typeof WorkstationKind;

export class ProductionListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsEnum(['true', 'false', 'all']) active?: 'true' | 'false' | 'all';
}

export class FactoryQuery {
  @IsUUID() factoryId!: string;
}

export class UpdateStageDto {
  @NameArOptional(2, 60) nameAr?: string;
  @NameEnPatch(2, 60) nameEn?: string;
  @IsOptional() @IsInt() @Min(1) @Max(60) lateAfterDays?: number;
}

export class CreateStepDto {
  @IsUUID() stageId!: string;
  @IsIn(Object.values(ProductionPart)) part!: Part;
  @NameAr(2, 60) nameAr!: string;
  @NameEn(2, 60) nameEn!: string;
}

export class UpdateStepDto {
  @NameArOptional(2, 60) nameAr?: string;
  @NameEnPatch(2, 60) nameEn?: string;
}

export class OrderStepsDto {
  @IsUUID() stageId!: string;
  @IsIn(Object.values(ProductionPart)) part!: Part;
  /** Every step of that stage and part, in the new order. */
  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true }) stepIds!: string[];
}

export class CreateWorkstationDto {
  @IsUUID() factoryId!: string;
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @IsIn(Object.values(WorkstationKind)) kind!: Kind;
  @IsUUID() stepId!: string;
}

export class UpdateWorkstationDto {
  @IsOptional() @IsIn(Object.values(WorkstationKind)) kind?: Kind;
  @IsOptional() @IsUUID() stepId?: string;
}

const WORKER_NAME = 'اكتب اسم الصنايعي';

export class CreateWorkerDto {
  @IsUUID() factoryId!: string;
  @Transform(clean)
  @IsString({ message: WORKER_NAME })
  @MinLength(2, { message: WORKER_NAME })
  @MaxLength(80)
  name!: string;
}

export class UpdateWorkerDto {
  @Transform(clean)
  @IsString({ message: WORKER_NAME })
  @MinLength(2, { message: WORKER_NAME })
  @MaxLength(80)
  name!: string;
}

export class SetSupervisorDto {
  @IsUUID() factoryId!: string;
  @IsUUID() userId!: string;
  /** Every stage the user answers for in the factory; empty takes them off all of them. */
  @IsArray() @ArrayUnique() @IsUUID(undefined, { each: true }) stageIds!: string[];
}
