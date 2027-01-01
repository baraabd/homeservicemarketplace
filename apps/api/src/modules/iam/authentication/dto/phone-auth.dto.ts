import { IsString, Matches, IsEmail, MaxLength } from 'class-validator';
import type {
  EmailEnrollmentRequest,
  PhoneEnrollmentRequest,
} from '@homeservicemarketplace/contracts';

export class PhoneEnrollmentDto implements PhoneEnrollmentRequest {
  @IsString()
  @Matches(/^\+[1-9][0-9]{6,14}$/)
  phoneNumber!: string;
}

export class EmailEnrollmentDto implements EmailEnrollmentRequest {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}
