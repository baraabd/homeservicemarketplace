import { Body, Controller, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsISO8601, ValidateIf } from 'class-validator';
import type { RequestVerificationSubmissionResponse } from '@homeservicemarketplace/contracts';

import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { AdminVerificationSubmissionRequestService } from './admin-verification-submission-request.service';

class RequestSubmissionDto {
  @IsIn(['DRAFT', 'ACTION_REQUIRED'])
  expectedState!: 'DRAFT' | 'ACTION_REQUIRED';

  @ValidateIf((_object, value) => value !== null)
  @IsISO8601({ strict: true })
  expectedSubmittedAt!: string | null;
}

/** A completion request is a notification, never an identity decision. */
@UseGuards(JwtAuthGuard, PermissionsGuard, CsrfGuard)
@Permissions('verification:decide')
@Controller({ path: 'admin/verification/cases', version: '1' })
export class AdminVerificationSubmissionRequestController {
  constructor(private readonly submissionRequests: AdminVerificationSubmissionRequestService) {}

  @Post(':caseId/request-submission')
  @HttpCode(HttpStatus.OK)
  requestSubmission(
    @CurrentUser() user: AuthenticatedUser,
    @Param('caseId') caseId: string,
    @Body() body: RequestSubmissionDto,
  ): Promise<RequestVerificationSubmissionResponse> {
    return this.submissionRequests.request(user.id, caseId, body);
  }
}
