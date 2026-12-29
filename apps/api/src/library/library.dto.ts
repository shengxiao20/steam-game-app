import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import type { LibraryInput, LibraryStatus, Progress } from '@steam-forum/contracts';
import { PaginationDto } from '../common/dto';

const progress = ['backlog', 'playing', 'completed', 'paused', 'dropped'];
const optional = () => ValidateIf((_, v) => v !== undefined);

export class RevisionDto {
  @Matches(/^(0|[1-9]\d{0,18})$/) version!: string;
}
export class LibraryInputDto extends RevisionDto implements LibraryInput {
  @optional() @IsIn(['owned', 'wishlist', 'ignored']) status?: LibraryStatus;
  @optional() @IsIn(progress) progress?: Progress;
  @optional() @IsBoolean() favorite?: boolean;
  @optional() @IsString() @MaxLength(1000) note?: string;
  @ValidateIf((_, v) => v !== null && v !== undefined) @IsInt() @Min(1) @Max(10) rating?: number | null;
}
export class LibraryQueryDto extends PaginationDto {
  @IsIn(['owned', 'wishlist', 'favorite', 'ignored', 'history', 'rated']) tab = 'owned';
  @optional() @IsIn(progress) progress?: Progress;
  @optional() @IsString() @MaxLength(100) search?: string;
  @optional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) genre?: number;
  @optional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) platform?: number;
  @IsIn(['updated', 'added', 'rating', 'positive']) sort = 'updated';
}
export class LookupDto {
  @Matches(/^[1-9]\d{0,9}(,[1-9]\d{0,9}){0,49}$/) ids!: string;
}
