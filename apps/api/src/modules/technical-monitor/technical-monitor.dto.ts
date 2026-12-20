import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  TECHNICAL_ERROR_CODES,
  TECHNICAL_ERROR_TYPES,
  TECHNICAL_HTTP_METHODS,
  TECHNICAL_SCRIPTS,
  TECHNICAL_INCIDENT_SCOPES,
  TECHNICAL_APPLICATIONS,
  TECHNICAL_INCIDENT_PRIORITIES,
  TECHNICAL_INCIDENT_STATUSES,
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
  TECHNICAL_RESOLUTION_CODES,
  type TechnicalAccountCreateRequest,
  type TechnicalAccountUpdateRequest,
  type TechnicalIncidentDiagnostics,
  type TechnicalIncidentListQuery,
  type TechnicalIncidentReportRequest,
  type TechnicalIncidentUpdateRequest,
} from '@homeservicemarketplace/contracts';

export class TechnicalLoginDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @IsString() @Length(1, 128) password!: string;
}

export class CreateTechnicalAccountDto implements TechnicalAccountCreateRequest {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @IsString() @Length(12, 128) @Matches(/\S/) password!: string;
  @IsString() @Length(1, 80) @Matches(/\S/) firstName!: string;
  @IsString() @Length(1, 80) @Matches(/\S/) lastName!: string;
}

export class UpdateTechnicalAccountDto implements TechnicalAccountUpdateRequest {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  active?: boolean;
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Length(12, 128)
  @Matches(/\S/)
  password?: string;
}

class IncidentDiagnosticsDto implements TechnicalIncidentDiagnostics {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(TECHNICAL_HTTP_METHODS)
  method?: TechnicalIncidentDiagnostics['method'];

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(600000)
  durationMs?: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Length(1, 240)
  @Matches(/^\/(?!\/)[a-zA-Z0-9_:/-]*$/)
  page?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(TECHNICAL_ERROR_TYPES)
  errorType?: TechnicalIncidentDiagnostics['errorType'];

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(TECHNICAL_SCRIPTS)
  script?: TechnicalIncidentDiagnostics['script'];

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10000000)
  line?: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10000000)
  column?: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  online?: boolean;
}

export class ReportTechnicalIncidentDto implements TechnicalIncidentReportRequest {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => IncidentDiagnosticsDto)
  diagnostics?: IncidentDiagnosticsDto;

  @IsIn(['FRONTEND']) source!: 'FRONTEND';
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(TECHNICAL_APPLICATIONS)
  application?: TechnicalIncidentReportRequest['application'];
  @IsIn(TECHNICAL_ERROR_CODES) code!: TechnicalIncidentReportRequest['code'];
  @IsString() @Length(1, 240) @Matches(/^\/(?!\/|startup(?:[/?#]|$))/) route!: string;
  @IsOptional() @IsIn(TECHNICAL_OPERATIONS) operation?: TechnicalIncidentReportRequest['operation'];
  @IsOptional()
  @IsIn(TECHNICAL_ONBOARDING_STEPS)
  onboardingStep?: TechnicalIncidentReportRequest['onboardingStep'];
  @IsOptional() @IsInt() @Min(500) @Max(599) statusCode?: number;
  @IsOptional() @IsString() @MaxLength(128) @Matches(/^[a-zA-Z0-9._-]+$/) requestId?: string;
  @IsOptional() @IsString() @Matches(/^[a-f0-9]{7,64}$/i) release?: string;
}

export class ListTechnicalIncidentsDto implements TechnicalIncidentListQuery {
  @IsOptional() @IsIn(TECHNICAL_INCIDENT_SCOPES) scope?: TechnicalIncidentListQuery['scope'];
  @IsOptional() @IsIn(TECHNICAL_INCIDENT_STATUSES) status?: TechnicalIncidentListQuery['status'];
  @IsOptional()
  @IsIn(TECHNICAL_INCIDENT_PRIORITIES)
  priority?: TechnicalIncidentListQuery['priority'];
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() @Length(1, 64) assigneeId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class UpdateTechnicalIncidentDto implements TechnicalIncidentUpdateRequest {
  @IsInt() @Min(0) @Max(2_147_483_647) expectedVersion!: number;
  @IsOptional()
  @IsIn(TECHNICAL_INCIDENT_STATUSES)
  status?: TechnicalIncidentUpdateRequest['status'];
  @IsOptional()
  @IsIn(TECHNICAL_INCIDENT_PRIORITIES)
  priority?: TechnicalIncidentUpdateRequest['priority'];
  @ValidateIf((_object, value: unknown) => value !== null && value !== undefined)
  @IsString()
  @Length(1, 64)
  assigneeId?: string | null;
  @IsOptional()
  @IsIn(TECHNICAL_RESOLUTION_CODES)
  resolutionCode?: TechnicalIncidentUpdateRequest['resolutionCode'];
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
