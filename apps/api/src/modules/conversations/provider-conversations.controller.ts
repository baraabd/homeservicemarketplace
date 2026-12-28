import { MessageUpload, type PhotoUpload } from './message-photos';
import { RequireCapability } from '../provider/guards/require-capability.decorator';
import { ConversationParticipantRole } from '@homeservicemarketplace/database';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type {
  ConversationListResponse,
  CreateConversationResponse,
  MarkConversationReadResponse,
  MessageListResponse,
  SendMessageResponse,
} from '@homeservicemarketplace/contracts';

import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { ProviderCapabilityGuard } from '../provider/guards/provider-capability.guard';
import { ConversationsService } from './conversations.service';

import { CreateConversationDto } from './dto/create-conversation.dto';
import { ListConversationsQueryDto } from './dto/list-conversations.query';
import { ListMessagesQueryDto } from './dto/list-messages.query';
import { MarkConversationReadDto } from './dto/mark-conversation-read.dto';
import { SendMessageDto } from './dto/send-message.dto';

// R12: every call from this controller acts for the PROVIDER side only.
const SIDE = ConversationParticipantRole.PROVIDER;

// /v1/provider/conversations — Provider-facing chat surface
// (Sprint 5.5, canonical path).
//
// Re-uses the side-aware ConversationsService that the legacy
// /v1/me/conversations controller also calls (commit d7f204e made
// the service handle both seeker- and provider-initiated open-chat
// flows). Only the URL prefix differs.
//
// Class-level guards: JwtAuthGuard + RolesGuard('provider') +
// ProviderCapabilityGuard. Mutations also CsrfGuard. `userId` taken from
// @CurrentUser; the wire never accepts senderUserId / providerProfileId.
// Foreign conversation surfaces as 404 via the participant gate.
//
// Sprint 01 hardening: ProviderCapabilityGuard is mounted here to match the
// rest of the provider surface (feed, bids, bookings, wallet,
// earnings). A DRAFT / PENDING_REVIEW / SUSPENDED / REJECTED provider
// may sign in and finish onboarding but must NOT be able to open or
// post in booking chats until an admin approves the profile (status
// === ACTIVE).
@UseGuards(JwtAuthGuard, RolesGuard, ProviderCapabilityGuard)
@Roles('provider')
// Booking history remains available to a restricted provider. The request
// route overrides this and each inquiry send rechecks current eligibility.
@RequireCapability(ProviderCapability.ManageBookings)
@Controller({ path: 'provider/conversations', version: '1' })
export class ProviderConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListConversationsQueryDto,
  ): Promise<ConversationListResponse> {
    return this.conversations.list(user.id, SIDE, query);
  }

  @UseGuards(CsrfGuard)
  @Post()
  @HttpCode(HttpStatus.OK)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateConversationDto,
  ): Promise<CreateConversationResponse> {
    return this.conversations.getOrCreateForBooking(user.id, body.bookingId, SIDE);
  }

  @RequireCapability(ProviderCapability.SubmitBid)
  @UseGuards(CsrfGuard)
  @Post('requests/:requestId')
  @HttpCode(HttpStatus.OK)
  inquire(
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId') requestId: string,
  ): Promise<CreateConversationResponse> {
    return this.conversations.getOrCreateForRequest(user.id, requestId);
  }

  @Get(':conversationId/messages')
  @HttpCode(HttpStatus.OK)
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId') conversationId: string,
    @Query() query: ListMessagesQueryDto,
  ): Promise<MessageListResponse> {
    return this.conversations.listMessages(user.id, conversationId, query, SIDE);
  }

  @UseGuards(CsrfGuard)
  @UseInterceptors(MessageUpload)
  @Post(':conversationId/messages')
  @HttpCode(HttpStatus.CREATED)
  sendMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId') conversationId: string,
    @Body() body: SendMessageDto,
    @UploadedFile() photo?: PhotoUpload,
  ): Promise<SendMessageResponse> {
    return this.conversations.sendMessage(
      user.id,
      conversationId,
      body.body,
      SIDE,
      body.idempotencyKey,
      photo,
    );
  }

  @Get(':conversationId/messages/:messageId/photo')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  readPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
  ) {
    return this.conversations.readPhoto(user.id, conversationId, messageId, SIDE);
  }

  @UseGuards(CsrfGuard)
  @Post(':conversationId/read')
  @HttpCode(HttpStatus.OK)
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId') conversationId: string,
    @Body() body: MarkConversationReadDto,
  ): Promise<MarkConversationReadResponse> {
    return this.conversations.markRead(user.id, conversationId, SIDE, body.upToMessageId);
  }
}
