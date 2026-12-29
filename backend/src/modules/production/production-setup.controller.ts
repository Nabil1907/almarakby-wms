import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators';
import {
  CreateStepDto,
  CreateWorkerDto,
  CreateWorkstationDto,
  FactoryQuery,
  OrderStepsDto,
  ProductionListQuery,
  SetSupervisorDto,
  UpdateStageDto,
  UpdateStepDto,
  UpdateWorkerDto,
  UpdateWorkstationDto,
} from './production-setup.dto';
import { ProductionSetupService } from './production-setup.service';

/** The factory of a record is known only after loading it, so the service checks the scope of every write. */
@ApiTags('production')
@Controller('production')
export class ProductionSetupController {
  constructor(private readonly setup: ProductionSetupService) {}

  @Get('stages')
  @RequirePermission('production.view')
  stages() {
    return this.setup.listStages();
  }

  @Patch('stages/:id')
  @RequirePermission('production.setup')
  updateStage(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStageDto) {
    return this.setup.updateStage(id, dto);
  }

  @Post('steps')
  @RequirePermission('production.setup')
  createStep(@Body() dto: CreateStepDto) {
    return this.setup.createStep(dto);
  }

  @Put('steps/order')
  @RequirePermission('production.setup')
  orderSteps(@Body() dto: OrderStepsDto) {
    return this.setup.orderSteps(dto);
  }

  @Patch('steps/:id')
  @RequirePermission('production.setup')
  updateStep(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStepDto) {
    return this.setup.updateStep(id, dto);
  }

  @Post('steps/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('production.setup')
  deactivateStep(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setStepActive(id, false);
  }

  @Post('steps/:id/activate')
  @HttpCode(200)
  @RequirePermission('production.setup')
  activateStep(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setStepActive(id, true);
  }

  @Get('workstations')
  @RequirePermission('production.view')
  workstations(@Query() q: ProductionListQuery) {
    return this.setup.listWorkstations(q);
  }

  @Post('workstations')
  @RequirePermission('production.setup')
  createWorkstation(@Body() dto: CreateWorkstationDto) {
    return this.setup.createWorkstation(dto);
  }

  @Patch('workstations/:id')
  @RequirePermission('production.setup')
  updateWorkstation(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWorkstationDto) {
    return this.setup.updateWorkstation(id, dto);
  }

  @Post('workstations/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('production.setup')
  deactivateWorkstation(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setWorkstationActive(id, false);
  }

  @Post('workstations/:id/activate')
  @HttpCode(200)
  @RequirePermission('production.setup')
  activateWorkstation(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setWorkstationActive(id, true);
  }

  @Get('workers')
  @RequirePermission('production.view')
  workers(@Query() q: ProductionListQuery) {
    return this.setup.listWorkers(q);
  }

  @Post('workers')
  @RequirePermission('production.setup')
  createWorker(@Body() dto: CreateWorkerDto) {
    return this.setup.createWorker(dto);
  }

  @Patch('workers/:id')
  @RequirePermission('production.setup')
  updateWorker(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWorkerDto) {
    return this.setup.updateWorker(id, dto);
  }

  @Post('workers/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('production.setup')
  deactivateWorker(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setWorkerActive(id, false);
  }

  @Post('workers/:id/activate')
  @HttpCode(200)
  @RequirePermission('production.setup')
  activateWorker(@Param('id', ParseUUIDPipe) id: string) {
    return this.setup.setWorkerActive(id, true);
  }

  @Get('supervisors')
  @RequirePermission('production.view')
  supervisors(@Query() q: ProductionListQuery) {
    return this.setup.listSupervisors(q);
  }

  @Get('supervisors/candidates')
  @RequirePermission('production.setup')
  supervisorCandidates(@Query() q: FactoryQuery) {
    return this.setup.supervisorCandidates(q.factoryId);
  }

  @Put('supervisors')
  @RequirePermission('production.setup')
  setSupervisor(@Body() dto: SetSupervisorDto) {
    return this.setup.setSupervisor(dto);
  }
}
