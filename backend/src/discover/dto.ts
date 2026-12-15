import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { objective } from '../db/schema';
import { NEAR_VALUES } from './discover.service';

export class DiscoverQuery {
  @IsOptional() @IsIn(objective.enumValues) objective?: string;
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @IsIn(NEAR_VALUES) near?: string;
}

export class PageQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

export class MarkReadDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsInt({ each: true }) ids?: number[];
}
