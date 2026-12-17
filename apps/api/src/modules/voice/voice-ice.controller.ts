import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { VoiceIceResponse } from '@homeservicemarketplace/contracts';
import { AppConfigService } from '../../config/app-config.service';
import { AppError } from '../../shared/errors/app-error';
import { ConversationVoiceAccess } from '../conversations/conversation-voice-access';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { voiceIce } from './voice-ice';

@UseGuards(JwtAuthGuard)
@Controller({ path: 'voice', version: '1' })
export class VoiceIceController {
  constructor(
    private readonly access: ConversationVoiceAccess,
    private readonly config: AppConfigService,
  ) {}

  @Get('ice')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  async ice(
    @CurrentUser() user: AuthenticatedUser,
    @Query('conversationId') conversationId: string,
  ): Promise<VoiceIceResponse> {
    // Both endpoints need ICE credentials. Authorization to originate is
    // checked separately by the gateway, including the provider plan.
    if (
      typeof conversationId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/u.test(conversationId) ||
      !(await this.access.authorize(user.id, conversationId, { answering: true }))
    )
      throw new AppError('NOT_FOUND', 'Conversation not found.', 404);
    return voiceIce(this.config);
  }
}
