import { IsIn, IsInt, IsOptional, IsPositive, IsString, IsUUID, MaxLength } from 'class-validator';
import { reportReason } from '../db/schema';

export class ReportDto {
  @IsUUID() userId!: string;
  @IsIn(reportReason.enumValues) reason!: (typeof reportReason.enumValues)[number];
  @IsOptional() @IsString() @MaxLength(1000) details?: string;
  /** a message they sent me; the report keeps a copy of it */
  @IsOptional() @IsInt() @IsPositive() messageId?: number;
}
