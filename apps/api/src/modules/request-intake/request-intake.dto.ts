import { IsIn, IsInt, IsObject, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import {
  INTAKE_WORK_TYPES,
  type IntakeAnswers,
  type IntakeDraftInput,
  type IntakeDraftUpdate,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';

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
}

export class AssistRequestIntakeDto extends IntakeRevisionDto {
  @IsIn(['ar', 'en'])
  locale!: 'ar' | 'en';
}
