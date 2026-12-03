import 'reflect-metadata';
import { CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Global, Inject, Injectable, Module, ValidationPipe, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Request, Response, NextFunction } from 'express';
import { CONFIG, type AppConfig } from './config';
import { Database, DatabaseModule } from './database';
import { AuthModule } from './auth/auth.module';
import { GamesModule } from './games/games.module';
import { ForumModule } from './forum/forum.module';
import { SeckillModule } from './seckill/seckill.module';

@Global()
@Module({})
class ConfigModule {
  static register(config: AppConfig): DynamicModule {
    return { module: ConfigModule, providers: [{ provide: CONFIG, useValue: config }], exports: [CONFIG] };
  }
}
@Injectable()
class OriginGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers.origin !== this.config.appOrigin) {
      throw new ForbiddenException('请求来源不受信任');
    }
    return true;
  }
}
@Controller('health')
class HealthController {
  constructor(private readonly db: Database) {}
  @Get() async health() { await this.db.query('SELECT 1'); return { status: 'ok' }; }
}

export async function createApp(config: AppConfig): Promise<NestExpressApplication> {
  @Module({
    imports: [ConfigModule.register(config), DatabaseModule, AuthModule, GamesModule, ForumModule, SeckillModule,
      ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }])],
    controllers: [HealthController],
    providers: [{ provide: APP_GUARD, useClass: OriginGuard }, { provide: APP_GUARD, useClass: ThrottlerGuard }],
  })
  class AppModule {}
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.set('trust proxy', 'loopback');
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '64kb' });
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true }));
  await app.init();
  return app;
}
