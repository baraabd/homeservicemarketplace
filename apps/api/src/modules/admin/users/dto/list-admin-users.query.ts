import { ValidationPipe, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import type { ListAdminUsersQuery } from '@homeservicemarketplace/contracts';
import { AccountStatus } from '@homeservicemarketplace/database';
import { ActivityQueryDto } from '../../activity/activity-query';

export class ListAdminUsersQueryDto implements ListAdminUsersQuery {
  // Sprint 6.1 accepts BOTH `q` (legacy) and `query` (canonical) on
  // the wire and folds them in the service — `query` wins when both
  // are present. forbidNonWhitelisted: true rejects any other key.
  @IsOptional()
  @IsString()
  @Length(1, 128)
  q?: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  query?: string;

  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  role?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  cursor?: string;
}

export class ActivityDirectoryQueryDto extends ActivityQueryDto {
  @IsIn(['activity'])
  view!: 'activity';

  @IsOptional()
  @IsString()
  @Length(1, 128)
  query?: string;
}

export type AdminDirectoryQuery = ListAdminUsersQueryDto | ActivityDirectoryQueryDto;

/** Preserve the cursor directory's strict allowlist and page size. Nest
 * cannot infer the concrete DTO for a discriminated query union. */
export class AdminDirectoryQueryPipe implements PipeTransform {
  private readonly validation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  transform(
    value: Record<string, unknown>,
    metadata: ArgumentMetadata,
  ): Promise<AdminDirectoryQuery> {
    const metatype =
      value?.view === 'activity' ? ActivityDirectoryQueryDto : ListAdminUsersQueryDto;
    return this.validation.transform(value, { ...metadata, metatype });
  }
}
