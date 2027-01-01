import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import type { ActivityQuery, ActivitySection } from '@homeservicemarketplace/contracts';
import { AppError } from '../../../shared/errors/app-error';

export class ActivityQueryDto implements ActivityQuery {
  @IsOptional() @IsString() @Length(1, 128) q?: string;
  @IsOptional() @IsString() @Length(1, 128) userId?: string;
  @IsOptional() @IsString() @Length(1, 128) requestId?: string;
  @IsOptional() @IsString() @Length(1, 128) providerId?: string;
  @IsOptional() @IsString() @Length(1, 128) pro?: string;
  @IsOptional() @IsString() @Length(1, 128) owner?: string;
  @IsOptional() @IsString() @Length(1, 64) status?: string;
  @IsOptional() @IsString() @Length(1, 64) role?: string;
  @IsOptional() @IsString() @Length(1, 100) city?: string;
  @IsOptional() @IsString() @Length(1, 128) service?: string;
  @IsOptional()
  @IsIn(['published', 'draft', 'bids', 'accepted', 'none', 'chats', 'case', 'inquiry', 'open'])
  activity?: ActivityQuery['activity'];
  @IsOptional() @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW']) priority?: string;
  @IsOptional() @IsIn(['HOURLY', 'FIXED']) unit?: ActivityQuery['unit'];
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(2147483647)
  min?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(2147483647)
  max?: number;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsIn(['joined', 'last']) when?: ActivityQuery['when'];
  @IsOptional()
  @IsIn(['date', 'name', 'price', 'requests', 'bids', 'chats', 'messages'])
  sort?: ActivityQuery['sort'];
  @IsOptional() @IsIn(['asc', 'desc']) dir?: ActivityQuery['dir'];
  @IsOptional() @IsIn(['all', 'published', 'draft']) group?: ActivityQuery['group'];
  @IsOptional() @IsString() @Matches(/^v1\.[A-Za-z0-9_-]{1,160}$/) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

export function checkRange(q: ActivityQuery) {
  if ((q.from && q.to && q.from > q.to) || (q.min != null && q.max != null && q.min > q.max))
    throw new AppError('VALIDATION_ERROR', 'Invalid filter range.', 400);
}

const sections: readonly ActivitySection[] = [
  'users',
  'drafts',
  'requests',
  'chats',
  'cases',
  'bids',
];
export function assertSection(value: string): asserts value is ActivitySection {
  if (!sections.some((section) => section === value))
    throw new AppError('NOT_FOUND', 'Unknown activity section.', 404);
}
