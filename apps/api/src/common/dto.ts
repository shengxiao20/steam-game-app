import { Transform, Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

export class PaginationDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(1000000)
  page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(50)
  limit = 20;
}
export class AppIdDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(2147483647)
  appid!: number;
}
export class GameQueryDto extends PaginationDto {
  @ValidateIf((_, value) => value !== undefined) @IsString() @Length(1, 100)
  search?: string;
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number)
  @Transform(({ value }) => Array.isArray(value) ? value : [value])
  @IsArray() @ArrayNotEmpty() @IsInt({ each: true }) @Min(1, { each: true }) @Max(2147483647, { each: true })
  genre?: number[];
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(1) @Max(2147483647)
  platform?: number;
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  free?: boolean;
  @IsIn(['reviews', 'positive', 'release'])
  sort: 'reviews' | 'positive' | 'release' = 'reviews';
}
export class CredentialsDto {
  @IsString() @Matches(/^[a-zA-Z0-9_]{3,24}$/, { message: '用户名须为 3–24 位英文字母、数字或下划线' })
  username!: string;
  @IsString() @Length(12, 128, { message: '密码须为 12–128 个字符' })
  password!: string;
}
export class ReplyDto {
  @IsString() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @Length(1, 10000, { message: '正文须为 1–10000 个字符' })
  body!: string;
}
export class ThreadDto extends ReplyDto {
  @IsString() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @Length(1, 120, { message: '标题须为 1–120 个字符' })
  title!: string;
}
