import { ScopeType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { NameAr, NameArOptional, NameEn, NameEnPatch } from '../../common/names';

const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
const int = ({ value }: { value: unknown }) => (value === undefined ? undefined : Number(value));

export class ListUsersDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() active?: boolean;
  @IsOptional() @Transform(int) @IsInt() @Min(1) page?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

export class CreateUserDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,40}$/, { message: 'username must be 3-40 letters, digits, . _ -' })
  username!: string;
  @NameAr(2, 120) fullNameAr!: string;
  @NameEn(2, 120) fullNameEn!: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsString() @MinLength(8) @MaxLength(200) temporaryPassword!: string;
}

export class UpdateUserDto {
  @NameArOptional(2, 120) fullNameAr?: string;
  @NameEnPatch(2, 120) fullNameEn?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
}

export class ResetPasswordDto {
  @IsString() @MinLength(8) @MaxLength(200) temporaryPassword!: string;
}

export class AssignRoleDto {
  @IsUUID() roleId!: string;
  @IsEnum(ScopeType) scopeType!: ScopeType;
  @ValidateIf((o: AssignRoleDto) => o.scopeType === 'FACTORY') @IsUUID() factoryId?: string;
  @ValidateIf((o: AssignRoleDto) => o.scopeType === 'WAREHOUSE') @IsUUID() warehouseId?: string;
}
