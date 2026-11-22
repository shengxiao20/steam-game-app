import { Global, Inject, Injectable, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Pool, type QueryResultRow } from 'pg';
import { CONFIG, type AppConfig } from './config';

export type QueryExecutor = <T extends QueryResultRow>(sql: string, values?: unknown[]) => Promise<T[]>;

@Injectable()
export class Database implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;
  constructor(@Inject(CONFIG) config: AppConfig) {
    this.pool = new Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 5000 });
    this.pool.on('error', (error) => { throw error; });
  }
  async onModuleInit() {
    await this.pool.query(`SELECT 1 FROM steam_forum.games, steam_forum.users,
      steam_forum.sessions, steam_forum.threads, steam_forum.replies LIMIT 0`);
  }
  async onModuleDestroy() { await this.pool.end(); }
  async query<T extends QueryResultRow>(sql: string, values: unknown[] = []): Promise<T[]> {
    return (await this.pool.query<T>(sql, values)).rows;
  }
  async transaction<T>(operation: (query: QueryExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const query: QueryExecutor = async (sql, values = []) => (await client.query(sql, values)).rows;
      const result = await operation(query);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
}

@Global()
@Module({ providers: [Database], exports: [Database] })
export class DatabaseModule {}
