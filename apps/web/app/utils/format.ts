import type { ApiError } from '@steam-forum/contracts';

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) throw new TypeError('Expected an Error object');
  const payload = (error as Error & { data?: ApiError }).data;
  if (payload) return Array.isArray(payload.message) ? payload.message.join('；') : payload.message;
  return error.message;
}
export function formatCount(value: number) { return value.toLocaleString('zh-CN'); }
export function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(value));
}
export function queryValue(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw createError({ statusCode: 400, statusMessage: 'Query parameters must be single strings' });
  return value;
}
