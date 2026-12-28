import { IsIn, IsString, Length } from 'class-validator';
import type { DeleteAccountRequest } from '@homeservicemarketplace/contracts';

export class DeleteAccountDto implements DeleteAccountRequest {
  @IsString()
  @Length(1, 128)
  expectedUserId!: string;

  @IsIn(['DELETE', 'حذف'])
  confirmation!: DeleteAccountRequest['confirmation'];
}
