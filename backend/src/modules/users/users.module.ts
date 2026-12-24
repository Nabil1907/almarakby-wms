import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UserPhotosController } from './user-photos.controller';
import { UserPhotosService } from './user-photos.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule],
  controllers: [UsersController, UserPhotosController],
  providers: [UsersService, UserPhotosService],
})
export class UsersModule {}
