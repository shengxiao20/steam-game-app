import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AdminGuard, SessionGuard, SessionRefreshGuard } from './auth.guards';

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionRefreshGuard, SessionGuard, AdminGuard],
  exports: [AuthService, SessionRefreshGuard, SessionGuard, AdminGuard],
})
export class AuthModule {}
