import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import type { AppRequest } from '../../common/request-context';
import { NotificationService } from './notification.service';

@ApiTags('notifications')
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationService) {}

  @Get()
  @Authenticated()
  list(@Req() req: AppRequest, @Query('unread') unread?: string) {
    return this.notifications.list(req.user!.id, unread === 'true');
  }

  @Post('read-all')
  @HttpCode(200)
  @Authenticated()
  readAll(@Req() req: AppRequest) {
    return this.notifications.markAllRead(req.user!.id);
  }

  @Post(':id/read')
  @HttpCode(200)
  @Authenticated()
  read(@Req() req: AppRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(req.user!.id, id);
  }
}
