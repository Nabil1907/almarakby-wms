import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Body,
  HttpCode,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, MaskRawPrices, RequirePermission } from '../../common/decorators';
import { CustomerFabricOrdersService } from './customer-fabric-orders.service';
import {
  CreateCustomerFabricOrderDto,
  CustomerFabricOrderListQuery,
} from './customer-fabric-orders.dto';

@ApiTags('customer-fabric-orders')
@MaskRawPrices()
@Controller('customer-fabric-orders')
export class CustomerFabricOrdersController {
  constructor(private readonly orders: CustomerFabricOrdersService) {}

  @Get()
  @Authenticated()
  list(@Query() q: CustomerFabricOrderListQuery) {
    return this.orders.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(id);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return new StreamableFile(await this.orders.pdf(id), {
      type: 'application/pdf',
      disposition: 'inline; filename="customer-fabric-order.pdf"',
    });
  }

  @Post()
  @RequirePermission('fabric_orders.manage', {
    scope: (req) => ({ factoryId: req.body.factoryId as string }),
  })
  create(@Body() dto: CreateCustomerFabricOrderDto) {
    return this.orders.create(dto);
  }

  @Post(':id/close')
  @HttpCode(200)
  @Authenticated()
  close(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.close(id);
  }
}
