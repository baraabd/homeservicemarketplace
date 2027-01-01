import { IsEmail, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import type { LoginRequest } from '@homeservicemarketplace/contracts';

// contactIdentity enforces exactly one contact before any repository access.
export class LoginDto implements LoginRequest {
  @ValidateIf((input: LoginDto) => input.email !== undefined || input.phoneNumber === undefined)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ValidateIf((input: LoginDto) => input.phoneNumber !== undefined)
  @IsString()
  @Matches(/^\+[1-9][0-9]{6,14}$/)
  phoneNumber?: string;
}
