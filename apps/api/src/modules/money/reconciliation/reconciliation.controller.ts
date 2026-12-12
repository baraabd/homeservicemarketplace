import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationExceptionService } from './reconciliation-exception.service';

@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Controller({ path: 'money/reconciliation', version: '1' })
export class ReconciliationController {
  constructor(
    private readonly reconciliation: ReconciliationService,
    private readonly exceptions: ReconciliationExceptionService,
  ) {}
  @Get('runs')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:review:read')
  runs(@CurrentUser() user: AuthenticatedUser) {
    return this.reconciliation.runs(user.id);
  }
  @Get('runs/:id')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:review:read')
  run(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.reconciliation.run(user.id, id);
  }
  @Post('runs')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:reconciliation:run')
  request(@CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.reconciliation.request(user.id, input);
  }
  @Get('exceptions/:id')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:review:read')
  exception(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exceptions.detail(user.id, id);
  }
  @Post('decisions')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:reconciliation:review')
  decision(@CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.exceptions.action(user.id, input);
  }
  @Post('approvals')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:reconciliation:approve')
  approve(@CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.exceptions.approve(user.id, input);
  }
  @Post('proposals')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:reconciliation:review')
  submitProposal(@CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.exceptions.submitProposal(user.id, input);
  }
  @Get('proposals/:id')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:review:read')
  proposal(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.exceptions.proposal(user.id, id);
  }
  @Get('exceptions/:id/proposals')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:review:read')
  proposals(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('beforeRevision') beforeRevision?: string,
  ) {
    return this.exceptions.proposals(user.id, id, beforeRevision);
  }
  @Post('proposals/:id/approval')
  @Header('Cache-Control', 'private, no-store')
  @Permissions('money:reconciliation:approve')
  approveSubmitted(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    return this.exceptions.approveSubmitted(user.id, id, input);
  }
}
