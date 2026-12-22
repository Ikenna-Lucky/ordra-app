import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { IsString, Matches, MinLength, MaxLength } from 'class-validator';
import { EndpointPolicy } from '../access/route-policy.guard';
import { AccessRequestThrottleGuard } from '../access-requests/access-request-throttle.guard';
import { MemberInvitationsService } from './member-invitations.service';
export class MemberInvitationTokenDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
}
export class AcceptMemberInvitationDto extends MemberInvitationTokenDto {
  @IsString() @MinLength(1) @MaxLength(128) password!: string;
}
@Controller('member-invitations')
@EndpointPolicy('public')
@UseGuards(AccessRequestThrottleGuard)
export class MemberInvitationsController {
  constructor(private readonly invitations: MemberInvitationsService) {}
  @Post('inspect') inspect(@Body() dto: MemberInvitationTokenDto) {
    return this.invitations.inspect(dto.token);
  }
  @Post('accept') accept(@Body() dto: AcceptMemberInvitationDto) {
    return this.invitations.accept(dto.token, dto.password);
  }
}
