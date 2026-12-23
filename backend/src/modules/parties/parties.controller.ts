import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import {
  CreateCustomerDto,
  CreateSupplierDto,
  CreateWorkshopDto,
  CustomerListQuery,
  SupplierListQuery,
  UpdateCustomerDto,
  UpdateSupplierDto,
  UpdateWorkshopDto,
  WorkshopListQuery,
} from './parties.dto';
import { PartiesService } from './parties.service';

const uuid = ParseUUIDPipe;

/** Reading is open to any logged-in user (managers need customer names on deliveries). */
@ApiTags('parties')
@Controller()
export class PartiesController {
  constructor(private readonly parties: PartiesService) {}

  // ── customers ──
  @Get('customers')
  @Authenticated()
  customers(@Query() q: CustomerListQuery) {
    return this.parties.list('customer', q, { type: q.type });
  }
  @Get('customers/:id')
  @Authenticated()
  customer(@Param('id', uuid) id: string) {
    return this.parties.get('customer', id);
  }
  @Post('customers')
  @RequirePermission('parties.manage')
  createCustomer(@Body() dto: CreateCustomerDto) {
    return this.parties.create('customer', { ...dto });
  }
  @Patch('customers/:id')
  @RequirePermission('parties.manage')
  updateCustomer(@Param('id', uuid) id: string, @Body() dto: UpdateCustomerDto) {
    return this.parties.update('customer', id, { ...dto });
  }
  @Post('customers/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  deactivateCustomer(@Param('id', uuid) id: string) {
    return this.parties.setActive('customer', id, false);
  }
  @Post('customers/:id/activate')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  activateCustomer(@Param('id', uuid) id: string) {
    return this.parties.setActive('customer', id, true);
  }
  @Post('customers/:id/fabric-code')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  assignFabricCode(@Param('id', uuid) id: string) {
    return this.parties.assignFabricCode(id);
  }

  // ── suppliers ──
  @Get('suppliers')
  @Authenticated()
  suppliers(@Query() q: SupplierListQuery) {
    return this.parties.list('supplier', q, { currencyCode: q.currencyCode });
  }
  @Get('suppliers/:id')
  @Authenticated()
  supplier(@Param('id', uuid) id: string) {
    return this.parties.get('supplier', id);
  }
  @Post('suppliers')
  @RequirePermission('parties.manage')
  createSupplier(@Body() dto: CreateSupplierDto) {
    return this.parties.create('supplier', { ...dto });
  }
  @Patch('suppliers/:id')
  @RequirePermission('parties.manage')
  updateSupplier(@Param('id', uuid) id: string, @Body() dto: UpdateSupplierDto) {
    return this.parties.update('supplier', id, { ...dto });
  }
  @Post('suppliers/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  deactivateSupplier(@Param('id', uuid) id: string) {
    return this.parties.setActive('supplier', id, false);
  }
  @Post('suppliers/:id/activate')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  activateSupplier(@Param('id', uuid) id: string) {
    return this.parties.setActive('supplier', id, true);
  }

  // ── workshops ──
  @Get('workshops')
  @Authenticated()
  workshops(@Query() q: WorkshopListQuery) {
    return this.parties.list('workshop', q, { kind: q.kind });
  }
  @Get('workshops/:id')
  @Authenticated()
  workshop(@Param('id', uuid) id: string) {
    return this.parties.get('workshop', id);
  }
  @Post('workshops')
  @RequirePermission('parties.manage')
  createWorkshop(@Body() dto: CreateWorkshopDto) {
    return this.parties.create('workshop', { ...dto });
  }
  @Patch('workshops/:id')
  @RequirePermission('parties.manage')
  updateWorkshop(@Param('id', uuid) id: string, @Body() dto: UpdateWorkshopDto) {
    return this.parties.update('workshop', id, { ...dto });
  }
  @Post('workshops/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  deactivateWorkshop(@Param('id', uuid) id: string) {
    return this.parties.setActive('workshop', id, false);
  }
  @Post('workshops/:id/activate')
  @HttpCode(200)
  @RequirePermission('parties.manage')
  activateWorkshop(@Param('id', uuid) id: string) {
    return this.parties.setActive('workshop', id, true);
  }
}
