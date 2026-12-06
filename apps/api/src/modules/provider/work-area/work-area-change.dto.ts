import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO31661Alpha2,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type {
  CreateProviderWorkAreaChangeRequest,
  DecideProviderWorkAreaChangeRequest,
  ListProviderWorkAreaChangesQuery,
  ProviderWorkAreaChangeStatus,
} from '@homeservicemarketplace/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateProviderWorkAreaChangeDto implements CreateProviderWorkAreaChangeRequest {
  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsISO31661Alpha2()
  countryCode!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 120)
  city!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  cityId?: string;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  lat?: number | null;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  lng?: number | null;

  @IsInt()
  @Min(1)
  @Max(500)
  radiusKm!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  timezone?: string;

  @Transform(trim)
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class DecideProviderWorkAreaChangeDto implements DecideProviderWorkAreaChangeRequest {
  @Transform(trim)
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class ListProviderWorkAreaChangesQueryDto implements ListProviderWorkAreaChangesQuery {
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
  status?: ProviderWorkAreaChangeStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  providerProfileId?: string;
}
