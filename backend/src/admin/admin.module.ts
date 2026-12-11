import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import type { Request } from 'express';
import { AuthModule } from '../auth/auth.module';
import { Auth, NotSuspendedGuard, Roles, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { requestMeta } from '../common/request-meta';
import { reportReason, reportStatus } from '../db/schema';
import { ProfilesModule } from '../profiles/profiles.module';
import { Actor, AdminService } from './admin.service';

class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
class UsersQuery extends PageQuery {
  @IsOptional() @IsString() @Length(0, 100) q?: string;
  @IsOptional() @IsIn(['all', 'active', 'suspended', 'deleted']) status?: string;
}
class ReportsQuery extends PageQuery {
  @IsOptional() @IsIn(['all', ...reportStatus.enumValues]) status?: string;
  @IsOptional() @IsIn(reportReason.enumValues) reason?: string;
}
class RequestsQuery extends PageQuery {
  @IsOptional() @IsIn(['all', ...reportStatus.enumValues]) status?: string;
}
class AuditQuery extends PageQuery {
  @IsOptional() @IsString() @Length(0, 100) action?: string;
  @IsOptional() @IsString() @Length(0, 64) actorId?: string;
  @IsOptional() @IsString() @Length(0, 64) targetId?: string;
}

const DAYS = [1, 3, 7, 30];
class SuspendDto {
  @IsString() @Length(3, 300) reason!: string;
  @ValidateIf((_, v) => v !== null) @IsIn(DAYS) days!: number | null;
}
class ReasonDto {
  @IsString() @Length(3, 300) reason!: string;
}
class EmptyDto {}
class ResolveDto {
  @IsIn(['dismiss', 'warn', 'suspend']) action!: 'dismiss' | 'warn' | 'suspend';
  @IsString() @Length(3, 300) note!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(DAYS) days?: number | null;
}
class ApproveDto {
  @Matches(/^[a-z0-9-]{2,30}$/) slug!: string;
  @IsString() @Length(3, 120) name!: string;
  @IsString() @Length(2, 20) shortName!: string;
  @IsIn(['public', 'private']) type!: 'public' | 'private';
  @IsString() division!: string;
  @IsString() @Length(2, 40) district!: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) domains!: string[];
}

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

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
