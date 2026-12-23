import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { CancelInvoiceDto, CreateInvoiceDto, InvoiceListQuery } from './invoices.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('invoices')
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @Authenticated()
  list(@Query() q: InvoiceListQuery) {
    return this.invoices.list(q);
  }

  /** Issues that wait for an invoice. Declared before `:id`. */
  @Get('waiting')
  @RequirePermission('sales.invoice')
  waiting() {
    return this.invoices.waiting();
  }

  /** The lines and suggested prices of a new invoice for this issue. */
  @Get('draft/:issueId')
  @RequirePermission('sales.invoice')
  draft(@Param('issueId', ParseUUIDPipe) issueId: string) {
    return this.invoices.draft(issueId);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(id);
  }

  @Get('price-suggestion/:itemId/:customerId')
  @RequirePermission('sales.invoice')
  priceSuggestion(
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
  ) {
    return this.invoices.priceSuggestion(itemId, customerId).then((unitPrice) => ({ unitPrice }));
  }

  @Post()
  @RequirePermission('sales.invoice')
  create(@Body() dto: CreateInvoiceDto) {
    return this.invoices.create(dto);
  }

  @Post(':id/cancel')
  @RequirePermission('invoices.cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelInvoiceDto) {
    return this.invoices.cancel(id, dto);
  }

  @Get(':id/pdf')
  @RequirePermission('prices.view')
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.invoices.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="invoice.pdf"',
    });
  }
}
