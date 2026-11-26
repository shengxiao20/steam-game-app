import type { ApiError } from '@steam-forum/contracts';

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) throw new TypeError('Expected an Error object');
  const payload = (error as Error & { data?: ApiError }).data;
  if (payload) return Array.isArray(payload.message) ? payload.message.join('；') : payload.message;
  return error.message;
}
export function formatCount(value: number | null) { return value === null ? '未提供' : value.toLocaleString('zh-CN'); }
export function formatGameName(name: string | null, appid: number) {
  return name === null ? `名称未提供（App ${appid}）` : name;
}
export function formatFree(value: boolean | null) {
  return value === null ? '免费状态未提供' : value ? '免费' : '非免费';
}
export function formatPercent(value: string | null) { return value === null ? '未提供' : `${value}%`; }
export function formatPrice(value: string | null, currency: string | null) {
  if (value === null) return '未提供';
  return `${value} ${currency === null ? '· 币种未提供' : currency}`;
}
export function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(value));
}
export function queryValue(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw createError({ statusCode: 400, statusMessage: 'Query parameters must be single strings' });
  return value;
}
