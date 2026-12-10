import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  INTAKE_WORK_TYPES,
  INTAKE_MAX_WORK_ITEMS,
  type IntakeWorkItemInput,
  type IntakeAnswers,
  type IntakeDraftInput,
  type IntakeDraftUpdate,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';

export class IntakeWorkItemDto implements IntakeWorkItemInput {
  @IsString()
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/)
  id!: string;

  @IsIn([...INTAKE_WORK_TYPES])
  workType!: IntakeWorkType;

  @IsObject()
  answers!: IntakeAnswers;
}

export class CreateRequestIntakeDto implements IntakeDraftInput {
  @IsString()
  @Length(1, 64)
  categoryId!: string;

  @IsIn([...INTAKE_WORK_TYPES])
  workType!: IntakeWorkType;

  @IsString()
  @Length(0, 2000)
  description!: string;

  @IsObject()
  answers!: IntakeAnswers;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(INTAKE_MAX_WORK_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => IntakeWorkItemDto)
  workItems?: IntakeWorkItemDto[];
}

export class IntakeRevisionDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_646)
  expectedRevision!: number;
}

export class UpdateRequestIntakeDto extends IntakeRevisionDto implements IntakeDraftUpdate {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Length(1, 64)
  categoryId?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn([...INTAKE_WORK_TYPES])
  workType?: IntakeWorkType;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Length(0, 2000)
  description?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  answers?: IntakeAnswers;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(INTAKE_MAX_WORK_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => IntakeWorkItemDto)
  workItems?: IntakeWorkItemDto[];
}

export class AssistRequestIntakeDto extends IntakeRevisionDto {
  @IsIn(['ar', 'en'])
  locale!: 'ar' | 'en';

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/)
  workItemId?: string;
}
