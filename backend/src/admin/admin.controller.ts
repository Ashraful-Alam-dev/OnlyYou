import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Auth, NotSuspendedGuard, Roles, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { requestMeta } from '../common/request-meta';
import { Actor, AdminService } from './admin.service';
import { ApproveDto, AuditQuery, EmptyDto, ReasonDto, ReportsQuery, RequestsQuery, ResolveDto, SuspendDto, UsersQuery } from './dto';


const uuid = new ParseUUIDPipe();
const actor = (auth: AccessClaims, req: Request): Actor => ({ id: auth.sub, ...requestMeta(req) });

/** /api/admin/*: admins only (RolesGuard is global), every change audited (C4 part B). */
@Controller('admin')
@Roles('admin')
@UseGuards(VerifiedGuard, NotSuspendedGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  stats() {
    return this.admin.stats();
  }

  @Get('users')
  users(@Query() q: UsersQuery) {
    return this.admin.users(q);
  }

  @Get('users/:id')
  user(@Param('id', uuid) id: string) {
    return this.admin.user(id);
  }

  @Post('users/:id/suspend')
  @HttpCode(200)
  suspend(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() dto: SuspendDto) {
    return this.admin.suspend(actor(auth, req), id, dto.reason.trim(), dto.days ?? null);
  }

  @Post('users/:id/unsuspend')
  @HttpCode(200)
  unsuspend(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() _dto: EmptyDto) {
    return this.admin.unsuspend(actor(auth, req), id);
  }

  @Post('users/:id/delete')
  @HttpCode(200)
  remove(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() dto: ReasonDto) {
    return this.admin.softDelete(actor(auth, req), id, dto.reason.trim());
  }

  @Post('users/:id/restore')
  @HttpCode(200)
  restore(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() _dto: EmptyDto) {
    return this.admin.restore(actor(auth, req), id);
  }

  @Post('users/:id/unhide')
  @HttpCode(200)
  unhide(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() _dto: EmptyDto) {
    return this.admin.unhide(actor(auth, req), id);
  }

  @Get('reports')
  reports(@Query() q: ReportsQuery) {
    return this.admin.reports({ status: 'open', ...q });
  }

  @Post('reports/:id/resolve')
  @HttpCode(200)
  resolve(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() dto: ResolveDto) {
    return this.admin.resolve(actor(auth, req), id, dto.action, dto.note.trim(), dto.days ?? null);
  }

  @Get('university-requests')
  requests(@Query() q: RequestsQuery) {
    return this.admin.universityRequests({ status: 'open', ...q });
  }

  @Post('university-requests/:id/approve')
  @HttpCode(200)
  approve(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() dto: ApproveDto) {
    return this.admin.approveUniversity(actor(auth, req), id, dto);
  }

  @Post('university-requests/:id/reject')
  @HttpCode(200)
  reject(@Auth() auth: AccessClaims, @Req() req: Request, @Param('id', uuid) id: string, @Body() _dto: EmptyDto) {
    return this.admin.rejectUniversity(actor(auth, req), id);
  }

  @Get('audit')
  audit(@Query() q: AuditQuery) {
    return this.admin.auditLog(q);
  }
}
