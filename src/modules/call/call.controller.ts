import { Controller, Post, Get, Param, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CallAckResponseDto } from './dto/call-response.dto';
import { CreateCallLinkDto } from './dto/create-call-link.dto';
import { PlaceCallDto } from './dto/place-call.dto';
import { PlaceCallResponseDto } from './dto/place-call-response.dto';
import { AnswerCallDto } from './dto/answer-call.dto';
import { CallStateResponseDto } from './dto/call-state-response.dto';
import { CallLinkResponseDto } from './dto/call-link-response.dto';
import { CallService } from './call.service';
import { Capability, RequireRole } from '../auth/decorators/auth.decorators';
import { ApiKeyCapability } from '../auth/api-key-permissions';
import { ApiKeyRole } from '../auth/entities/api-key.entity';
import { ENGINE_NOT_READY_409 } from '../../common/openapi/engine-status-responses';

/**
 * How many calls one line may place in a minute.
 *
 * Counted per session rather than per client address: every line is usually driven through one
 * client, so an address bucket would let one line's calls use up another's, and WhatsApp judges
 * calling behaviour per account. A person redialling after a missed answer stays well inside it;
 * a script dialling in a loop does not. Overrides only the `medium` tier; `short` and `long` stay
 * the application-wide limits.
 */
export const CALL_PLACEMENTS_PER_MINUTE = 5;

const perSession = (req: Record<string, unknown>): Promise<string> =>
  Promise.resolve(`call-place:${String((req.params as { sessionId?: string } | undefined)?.sessionId)}`);

@ApiTags('calls')
@Controller('sessions/:sessionId/calls')
export class CallController {
  constructor(private readonly callService: CallService) {}

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post('link')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Generate a shareable WhatsApp call link' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'The generated link', type: CallLinkResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started, or an invalid type / startTime' })
  @ApiResponse({ status: 403, description: 'WhatsApp generated no link for this request' })
  @ApiResponse({
    status: 501,
    description:
      'On whatsapp-web.js, answered when the WhatsApp Web build the session runs has no function to generate a call ' +
      'link with. Nothing was asked of WhatsApp.',
  })
  @ApiResponse({
    status: 503,
    description:
      'No link was generated, so retry after a pause. On Baileys, WhatsApp rate-limited the request (code 429). On ' +
      "whatsapp-web.js, the page's call link bundle failed to load or stayed pending for ten seconds, or the page " +
      'died or stopped answering before the link was asked for. A failure after that is a 500, because a link may ' +
      'have been generated.',
  })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  async createLink(
    @Param('sessionId') sessionId: string,
    @Body() dto: CreateCallLinkDto,
  ): Promise<CallLinkResponseDto> {
    const link = await this.callService.createCallLink(sessionId, dto.type, dto.startTime);
    return { link };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post()
  @RequireRole(ApiKeyRole.OPERATOR)
  @Throttle({ medium: { limit: CALL_PLACEMENTS_PER_MINUTE, ttl: 60_000, getTracker: perSession } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Place a voice or video call',
    description:
      'Sends a call offer and returns once it is away — NOT when the other party answers; the ' +
      'outcome arrives as a `call.*` event. The session must have a capture device ' +
      '(VOIP_AUDIO_ENABLED), or the call connects carrying silence. One call per session at a time.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'Offer sent', type: PlaceCallResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started, or an invalid chatId' })
  @ApiResponse({
    status: 403,
    description: 'WhatsApp refused the call, the id is not callable, or this session is already on a call',
  })
  @ApiResponse({ status: 501, description: 'The active engine cannot place calls (Baileys has no media stack)' })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  @ApiResponse({
    status: 429,
    description: `More than ${CALL_PLACEMENTS_PER_MINUTE} calls placed on this session within a minute. \`Retry-After\` says when the next is allowed.`,
  })
  @ApiResponse({
    status: 503,
    description: 'The WhatsApp Web page died or WhatsApp did not answer in time (retryable)',
  })
  async place(@Param('sessionId') sessionId: string, @Body() dto: PlaceCallDto): Promise<PlaceCallResponseDto> {
    const callId = await this.callService.placeCall(sessionId, dto.chatId, dto.isVideo === true);
    return { success: true, callId };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post('voip/warmup')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Boot the VoIP stack ahead of a call',
    description:
      'WhatsApp Web keeps VoIP in lazily-fetched chunks a headless session never loads on its own, ' +
      'so the first call of a session otherwise waits on that fetch. Idempotent.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'The VoIP stack is running', type: CallAckResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started' })
  @ApiResponse({ status: 403, description: 'VoIP initialization failed, or needs a session restart' })
  @ApiResponse({ status: 501, description: 'The active engine has no VoIP stack (Baileys)' })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  @ApiResponse({
    status: 503,
    description: 'The WhatsApp Web page died or WhatsApp did not answer in time (retryable)',
  })
  async warmup(@Param('sessionId') sessionId: string) {
    await this.callService.ensureVoipReady(sessionId);
    return { success: true };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post(':callId/answer')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Answer a ringing incoming call' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'callId', description: 'Call ID from the call.received event' })
  @ApiResponse({ status: 200, description: 'Call answered', type: CallAckResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started' })
  @ApiResponse({ status: 403, description: 'The VoIP stack refused the answer' })
  @ApiResponse({ status: 404, description: 'Call not found or no longer ringing' })
  @ApiResponse({ status: 501, description: 'The active engine cannot answer calls (Baileys has no media stack)' })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  @ApiResponse({
    status: 503,
    description: 'The WhatsApp Web page died or WhatsApp did not answer in time (retryable)',
  })
  async answer(
    @Param('sessionId') sessionId: string,
    @Param('callId') callId: string,
    @Body() dto: AnswerCallDto = {},
  ) {
    await this.callService.answerCall(sessionId, callId, dto?.withVideo === true);
    return { success: true };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post(':callId/end')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hang up the call this session is on',
    description: 'Ends a connected call. Use reject for one that is still ringing.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'callId', description: 'Call ID from the call.received event or a placed call' })
  @ApiResponse({ status: 200, description: 'Call ended', type: CallAckResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started' })
  @ApiResponse({ status: 403, description: 'The VoIP stack refused the hang-up, or no call is running' })
  @ApiResponse({ status: 501, description: 'The active engine cannot end calls (Baileys has no media stack)' })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  @ApiResponse({
    status: 503,
    description: 'The WhatsApp Web page died or WhatsApp did not answer in time (retryable)',
  })
  async end(@Param('sessionId') sessionId: string, @Param('callId') callId: string) {
    await this.callService.endCall(sessionId, callId);
    return { success: true };
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Get('state')
  @RequireRole(ApiKeyRole.OPERATOR)
  @ApiOperation({
    summary: "What this session's current call is doing",
    description:
      'Polled rather than pushed: an outgoing call raises no event when the far end answers — the ' +
      'call events report outcomes, which arrive once a call is over — so a client showing ' +
      '"ringing" and then a duration has to ask.',
  })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiResponse({ status: 200, description: 'The current call, or a null callId', type: CallStateResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started' })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  @ApiResponse({ status: 501, description: 'The active engine cannot report call state' })
  @ApiResponse({
    status: 503,
    description: 'The WhatsApp Web page died or WhatsApp did not answer in time (retryable)',
  })
  async state(@Param('sessionId') sessionId: string): Promise<CallStateResponseDto> {
    return this.callService.callState(sessionId);
  }

  @Capability(ApiKeyCapability.CALLS_MANAGE)
  @Post(':callId/reject')
  @RequireRole(ApiKeyRole.OPERATOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a ringing incoming call' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  @ApiParam({ name: 'callId', description: 'Call ID from the call.received event' })
  @ApiResponse({ status: 200, description: 'Call rejected', type: CallAckResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not started' })
  @ApiResponse({ status: 404, description: 'Call not found or no longer ringing' })
  @ApiResponse({ status: 501, description: 'The active engine cannot reject a call (whatsapp-web.js)' })
  @ApiResponse({
    status: 503,
    description:
      'WhatsApp did not answer within the request budget. The change may or may not have been applied — ' +
      'the gateway stopped waiting for a confirmation that never came.',
  })
  @ApiResponse({ status: 409, description: ENGINE_NOT_READY_409 })
  async reject(@Param('sessionId') sessionId: string, @Param('callId') callId: string) {
    await this.callService.rejectCall(sessionId, callId);
    return { success: true };
  }
}
