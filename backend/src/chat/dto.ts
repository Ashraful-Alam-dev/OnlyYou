import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class HistoryQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
  /** catch up after a reconnect: messages newer than this id */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) after?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class ReadDto {
  @Type(() => Number) @IsInt() @Min(0) upToId!: number;
}
