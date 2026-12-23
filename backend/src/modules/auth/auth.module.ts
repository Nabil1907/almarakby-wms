import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { AuthController, MeController } from './auth.controller';
import { AuthService } from './auth.service';
import { MeService } from './me.service';

@Module({
  imports: [SettingsModule],
  controllers: [AuthController, MeController],
  providers: [AuthService, MeService],
  exports: [AuthService],
})
export class AuthModule {}
