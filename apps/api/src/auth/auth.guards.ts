import { applyDecorators, CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { User } from '@steam-forum/contracts';
import { AuthService, SESSION_COOKIE } from './auth.service';

export interface SessionRequest extends Request {
  user?: User;
  sessionResolved?: boolean;
}

/**
 * Layer 1 global guard (mirrors RefreshTokenInterceptor):
 * Runs on every request, loads Redis session Hash, refreshes sliding TTL,
 * and attaches request.user without blocking unauthenticated public routes.
 */
@Injectable()
export class SessionRefreshGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const user = await this.auth.refreshAndResolveUser(request.cookies?.[SESSION_COOKIE]);
    request.user = user ?? undefined;
    request.sessionResolved = true;
    return true;
  }
}

/**
 * Layer 2 route guard (mirrors LoginInterceptor):
 * Checks request.user already resolved by SessionRefreshGuard without re-querying Redis.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    if (!request.sessionResolved) {
      const user = await this.auth.refreshAndResolveUser(request.cookies?.[SESSION_COOKIE]);
      request.user = user ?? undefined;
      request.sessionResolved = true;
    }
    if (!request.user) throw new UnauthorizedException('请先登录');
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.switchToHttp().getRequest<SessionRequest>().user?.role !== 'admin') {
      throw new ForbiddenException('需要管理员权限');
    }
    return true;
  }
}

export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): User => {
  const user = context.switchToHttp().getRequest<SessionRequest>().user;
  if (!user) throw new UnauthorizedException('请先登录');
  return user;
});

export function SignedIn() { return applyDecorators(UseGuards(SessionGuard)); }
export function AdminOnly() { return applyDecorators(UseGuards(SessionGuard, AdminGuard)); }
