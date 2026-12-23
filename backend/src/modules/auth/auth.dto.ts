import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsString() @MaxLength(100) username!: string;
  @IsString() @MaxLength(200) password!: string;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(200) currentPassword!: string;
  @IsString()
  @MinLength(8, { message: 'newPassword must be at least 8 characters' })
  @MaxLength(200)
  newPassword!: string;
}

export class UpdateMeDto {
  @IsIn(['ar', 'en']) preferredLanguage!: 'ar' | 'en';
}
