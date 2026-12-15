import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import { reportReason, reportStatus } from '../db/schema';

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
export class UsersQuery extends PageQuery {
  @IsOptional() @IsString() @Length(0, 100) q?: string;
  @IsOptional() @IsIn(['all', 'active', 'suspended', 'deleted']) status?: string;
}
export class ReportsQuery extends PageQuery {
  @IsOptional() @IsIn(['all', ...reportStatus.enumValues]) status?: string;
  @IsOptional() @IsIn(reportReason.enumValues) reason?: string;
}
export class RequestsQuery extends PageQuery {
  @IsOptional() @IsIn(['all', ...reportStatus.enumValues]) status?: string;
}
export class AuditQuery extends PageQuery {
  @IsOptional() @IsString() @Length(0, 100) action?: string;
  @IsOptional() @IsString() @Length(0, 64) actorId?: string;
  @IsOptional() @IsString() @Length(0, 64) targetId?: string;
}

const DAYS = [1, 3, 7, 30];
export class SuspendDto {
  @IsString() @Length(3, 300) reason!: string;
  @ValidateIf((_, v) => v !== null) @IsIn(DAYS) days!: number | null;
}
export class ReasonDto {
  @IsString() @Length(3, 300) reason!: string;
}
export class EmptyDto {}
export class ResolveDto {
  @IsIn(['dismiss', 'warn', 'suspend']) action!: 'dismiss' | 'warn' | 'suspend';
  @IsString() @Length(3, 300) note!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(DAYS) days?: number | null;
}
export class ApproveDto {
  @Matches(/^[a-z0-9-]{2,30}$/) slug!: string;
  @IsString() @Length(3, 120) name!: string;
  @IsString() @Length(2, 20) shortName!: string;
  @IsIn(['public', 'private']) type!: 'public' | 'private';
  @IsString() division!: string;
  @IsString() @Length(2, 40) district!: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) domains!: string[];
}
