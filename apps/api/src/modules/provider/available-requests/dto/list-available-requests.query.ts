import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import type { ProviderAvailableRequestsQuery } from '@homeservicemarketplace/contracts';

// GET /v1/provider/available-requests query DTO. Only the
// legal keys (category | near | limit | cursor | ids) are accepted; the
// global ValidationPipe's `forbidNonWhitelisted: true` rejects any
// providerId / providerProfileId / status injection from the wire.
export class ListAvailableRequestsQueryDto implements ProviderAvailableRequestsQuery {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  category?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  near?: string;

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

  @IsOptional()
  @IsString()
  @Length(1, 2079)
  @Matches(/^[a-zA-Z0-9_-]{1,64}(?:,[a-zA-Z0-9_-]{1,64}){0,31}$/)
  ids?: string;
}
