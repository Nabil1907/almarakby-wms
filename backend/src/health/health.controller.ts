import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators';
import { HealthService, type HealthResult } from './health.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** 200 when both DB and Redis answer, otherwise 503 with the same body under `details`. */
  @Get()
  async check(): Promise<HealthResult> {
    const result = await this.health.check();
    if (result.status !== 'ok') throw new ServiceUnavailableException({ details: result });
    return result;
  }
}
