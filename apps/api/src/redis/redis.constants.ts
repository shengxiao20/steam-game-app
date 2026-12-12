export function safeDatabaseTag(databaseUrl: string): string {
  const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\/+/, '')) || 'default';
  return databaseName.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function redisKeyNamespace(databaseUrl: string): string {
  return `steam-forum:{${safeDatabaseTag(databaseUrl)}}`;
}

export function sessionRedisKey(databaseUrl: string, tokenHash: string): string {
  return `${redisKeyNamespace(databaseUrl)}:session:${tokenHash}`;
}
