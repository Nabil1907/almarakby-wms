import { BadRequestException, Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import { UsageService, type UsageEntity } from './usage.service';

const ENTITIES: UsageEntity[] = ['category', 'itemBase', 'item', 'warehouse', 'location', 'customer', 'supplier', 'workshop'];

/** Lets a drawer show the lock icon: is this record already used by stock or documents? */
@ApiTags('usage')
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get(':entity/:id')
  @Authenticated()
  async used(@Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) {
    if (!ENTITIES.includes(entity as UsageEntity))
      throw new BadRequestException({ code: 'BAD_ENTITY', message: 'نوع غير معروف' });
    return { used: await this.usage.isUsed(entity as UsageEntity, id) };
  }
}
