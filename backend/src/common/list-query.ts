import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const PAGE_SIZE = 50;

/** `?active=true|false|all` (default true), `?page=1`, `?sort=nameAr&dir=asc`, `?q=` */
export class ListQuery {
  @IsOptional() @IsEnum(['true', 'false', 'all']) active?: 'true' | 'false' | 'all';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) pageSize?: number;
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsEnum(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @IsString() q?: string;
}

export const activeWhere = (active: ListQuery['active']) =>
  active === 'all' ? {} : { isActive: active !== 'false' };

/** Whitelisted sorting: unknown columns fall back to the default, never reach the DB. */
export function orderBy(
  q: ListQuery,
  allowed: readonly string[],
  fallback: string,
): Record<string, 'asc' | 'desc'>[] {
  const field = q.sort && allowed.includes(q.sort) ? q.sort : fallback;
  const dir = q.dir ?? 'asc';
  return field === 'id' ? [{ id: dir }] : [{ [field]: dir }, { id: 'asc' }];
}

export function pageArgs(q: ListQuery): { skip: number; take: number; page: number } {
  const page = q.page ?? 1;
  const take = q.pageSize ?? PAGE_SIZE;
  return { skip: (page - 1) * take, take, page };
}

export function pageResult<T>(items: T[], total: number, page: number, pageSize = PAGE_SIZE) {
  return { items, total, page, pageSize };
}
