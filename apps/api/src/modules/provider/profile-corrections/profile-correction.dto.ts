import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  PROVIDER_PROFILE_CORRECTION_FIELDS,
  type ProviderProfileCorrectionField,
  type ProviderProfileCorrectionValues,
} from '@homeservicemarketplace/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class ProfileCorrectionCommandDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  expectedRevision!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(120)
  idempotencyKey!: string;
}

class ProfileCorrectionReasonDto extends ProfileCorrectionCommandDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{0,79}$/)
  reasonCode!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  providerMessage!: string;
}

export class RequestProviderProfileCorrectionDto extends ProfileCorrectionReasonDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsIn(PROVIDER_PROFILE_CORRECTION_FIELDS, { each: true })
  fields!: ProviderProfileCorrectionField[];
}

class ProfileCorrectionValuesDto implements Partial<ProviderProfileCorrectionValues> {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  displayName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  headline?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  bio?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(80)
  yearsOfExperience?: number | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  professionSince?: string | null;
}

export class SubmitProviderProfileCorrectionDto extends ProfileCorrectionCommandDto {
  @IsObject()
  @ValidateNested()
  @Type(() => ProfileCorrectionValuesDto)
  values!: ProfileCorrectionValuesDto;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  responseMessage?: string;
}

export class DecideProviderProfileCorrectionDto extends ProfileCorrectionReasonDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';
}

export class CancelProviderProfileCorrectionDto extends ProfileCorrectionReasonDto {}
