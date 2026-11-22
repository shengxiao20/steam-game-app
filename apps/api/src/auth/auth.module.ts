import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AdminGuard, SessionGuard } from './auth.guards';

@Module({ controllers: [AuthController], providers: [AuthService, SessionGuard, AdminGuard], exports: [AuthService, SessionGuard, AdminGuard] })
export class AuthModule {}
