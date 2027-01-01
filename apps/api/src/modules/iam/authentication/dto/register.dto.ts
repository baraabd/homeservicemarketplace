import { Type } from 'class-transformer';
import {
  IsDefined,
  IsEmail,
  ValidateIf,
  IsObject,
  Matches,
  IsIn,
  IsString,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  LEGAL_LOCALES,
  type LegalAcceptanceInput,
  type LegalLocale,
  type RegisterRequest,
} from '@homeservicemarketplace/contracts';

// K02 — the exact versions the user ticked the consent box for. Whether a
// version is current, and whether acceptance is open, is decided by
// LegalAcceptanceService; this DTO checks shape only.
export class LegalAcceptanceDto implements LegalAcceptanceInput {
  @IsString()
  @Length(1, 64)
  termsVersion!: string;

  @IsString()
  @Length(1, 64)
  privacyVersion!: string;

  @IsIn(LEGAL_LOCALES)
  locale!: LegalLocale;
}

export class SignupDto {
  @IsString()
  @Length(1, 80)
  @Matches(/\S/u)
  firstName!: string;

  @IsString()
  @Length(1, 80)
  @Matches(/\S/u)
  lastName!: string;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LegalAcceptanceDto)
  legalAcceptance!: LegalAcceptanceDto;
}

export class RegisterDto extends SignupDto implements RegisterRequest {
  @ValidateIf((input: RegisterDto) => input.email !== undefined || input.phoneNumber === undefined)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ValidateIf((input: RegisterDto) => input.phoneNumber !== undefined)
  @IsString()
  @Matches(/^\+[1-9][0-9]{6,14}$/)
  phoneNumber?: string;
}
