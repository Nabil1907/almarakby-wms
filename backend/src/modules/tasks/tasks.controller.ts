import { Controller, Get, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import type { AppRequest } from '../../common/request-context';
import { TaskService } from './task.service';

@ApiTags('tasks')
@Controller('me/tasks')
export class TasksController {
  constructor(private readonly tasks: TaskService) {}

  @Get()
  @Authenticated()
  list(@Req() req: AppRequest) {
    return this.tasks.tasksFor(req.user!.id);
  }
}
