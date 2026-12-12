import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { Session } from '@steam-forum/contracts';
import { CONFIG, type AppConfig } from '../config';
import { CredentialsDto } from '../common/dto';
import type { SessionRequest } from './auth.guards';
import { AuthService, SESSION_COOKIE, SESSION_MAX_AGE, type AuthenticatedSession } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(CONFIG) private readonly config: AppConfig) {}
  private setSession({ user, token }: AuthenticatedSession, response: Response): Session {
    response.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: this.config.cookieSecure, path: '/', maxAge: SESSION_MAX_AGE,
    });
    return { user };
  }
  @Post('register') @Throttle({ default: { limit: 5, ttl: 60000 } })
  async register(@Body() input: CredentialsDto, @Req() request: SessionRequest, @Res({ passthrough: true }) response: Response) {
    return this.setSession(await this.auth.register(input, request.cookies[SESSION_COOKIE]), response);
  }
  @Post('login') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60000 } })
  async login(@Body() input: CredentialsDto, @Req() request: SessionRequest, @Res({ passthrough: true }) response: Response) {
    return this.setSession(await this.auth.login(input, request.cookies[SESSION_COOKIE]), response);
  }
  @Get('session')
  async session(@Req() request: SessionRequest): Promise<Session> {
    if (request.sessionResolved) return { user: request.user ?? null };
    return { user: await this.auth.currentUser(request.cookies[SESSION_COOKIE]) };
  }
  @Post('logout') @HttpCode(204)
  async logout(@Req() request: SessionRequest, @Res({ passthrough: true }) response: Response) {
    await this.auth.revoke(request.cookies[SESSION_COOKIE]);
    response.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: this.config.cookieSecure, path: '/' });
  }
}
