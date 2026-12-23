import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import { AccountListQuery, CancelPaymentDto, CreatePaymentDto } from './accounts.dto';
import { AccountsService } from './accounts.service';

/** The service checks the permission: it has to be held for the whole company. */
@ApiTags('accounts')
@Controller('accounts/suppliers')
export class SupplierAccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  @Authenticated()
  list(@Query() q: AccountListQuery) {
    return this.accounts.list('suppliers', q.q);
  }

  @Get(':id')
  @Authenticated()
  statement(@Param('id', ParseUUIDPipe) id: string) {
    return this.accounts.statement('suppliers', id);
  }

  @Post(':id/payments')
  @Authenticated()
  pay(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreatePaymentDto) {
    return this.accounts.pay('suppliers', id, dto);
  }

  @Post('payments/:id/cancel')
  @HttpCode(200)
  @Authenticated()
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelPaymentDto) {
    return this.accounts.cancel('suppliers', id, dto.reason);
  }
}
