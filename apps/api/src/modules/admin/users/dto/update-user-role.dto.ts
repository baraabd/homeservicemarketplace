import { disputeRoles } from '../dispute-roles';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsString, Length } from 'class-validator';
import type { UpdateUserRoleRequest } from '@homeservicemarketplace/contracts';

export class UpdateUserRoleDto implements UpdateUserRoleRequest {
  @IsIn(['customer', 'provider', 'admin', 'technical', ...disputeRoles])
  role!: UpdateUserRoleRequest['role'];

  @IsIn(['grant', 'revoke'])
  action!: UpdateUserRoleRequest['action'];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(64)
  @IsString({ each: true })
  @Length(1, 100, { each: true })
  expectedRoles!: string[];
}
