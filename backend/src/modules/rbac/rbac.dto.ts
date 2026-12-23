import { OverrideEffect, ScopeType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { NameAr, NameArOptional, NameEn, NameEnPatch } from '../../common/names';

export class CreateRoleDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{2,40}$/, { message: 'code must be lowercase letters, digits and _' })
  code!: string;
  @NameAr(2, 80) nameAr!: string;
  @NameEn(2, 80) nameEn!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}

export class UpdateRoleDto {
  @NameArOptional(2, 80) nameAr?: string;
  @NameEnPatch(2, 80) nameEn?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CloneRoleDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{2,40}$/) code!: string;
  @NameAr(2, 80) nameAr!: string;
  @NameEn(2, 80) nameEn!: string;
}

export class SetRolePermissionsDto {
  @IsArray() @ArrayUnique() @ArrayMaxSize(200) @IsString({ each: true }) keys!: string[];
}

export class CreateOverrideDto {
  @IsString() permissionKey!: string;
  @IsEnum(OverrideEffect) effect!: OverrideEffect;
  @IsEnum(ScopeType) scopeType!: ScopeType;
  @ValidateIf((o: CreateOverrideDto) => o.scopeType === 'FACTORY') @IsUUID() factoryId?: string;
  @ValidateIf((o: CreateOverrideDto) => o.scopeType === 'WAREHOUSE') @IsUUID() warehouseId?: string;
  @IsOptional() @Type(() => Date) @IsDate() validFrom?: Date;
  @IsOptional() @Type(() => Date) @IsDate() validTo?: Date;
  @IsString() @MinLength(3, { message: 'reason is required' }) @MaxLength(500) reason!: string;
}

export class CreateDelegationDto {
  @IsUUID() toUserId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsString({ each: true }) permissionKeys!: string[];
  @Type(() => Date) @IsDate() validFrom!: Date;
  @Type(() => Date) @IsDate() validTo!: Date;
  @IsString() @MinLength(3, { message: 'reason is required' }) @MaxLength(500) reason!: string;
}
