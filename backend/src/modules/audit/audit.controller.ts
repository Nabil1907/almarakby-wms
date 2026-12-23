import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuditResult } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import ExcelJS from 'exceljs';
import { RequirePermission, SuperAdminOnly } from '../../common/decorators';
import { ENUM_LABELS } from '../../common/labels.ar';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditVerifyJob } from './audit-verify.job';
import { AuditService, type AuditFilter } from './audit.service';

class AuditFilterDto {
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() entityId?: string;
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsEnum(AuditResult) result?: AuditResult;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

class AuditListDto extends AuditFilterDto {
  @IsOptional() @Matches(/^\d{1,19}$/) cursor?: string;
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(200) limit?: number;
}

class VerifyQueryDto {
  @IsOptional() @Matches(/^\d{1,19}$/) from?: string;
  @IsOptional() @Matches(/^\d{1,19}$/) to?: string;
  @IsOptional() @IsIn(['true', 'false']) full?: string;
}

const toFilter = (q: AuditFilterDto): AuditFilter => ({
  userId: q.userId,
  action: q.action,
  entityType: q.entityType,
  entityId: q.entityId,
  factoryId: q.factoryId,
  result: q.result,
  from: q.from ? new Date(q.from) : undefined,
  to: q.to ? new Date(q.to) : undefined,
});

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(
    private readonly audit: AuditService,
    private readonly tx: TransactionManager,
    private readonly verifyJob: AuditVerifyJob,
  ) {}

  @Get()
  @RequirePermission('audit.view')
  list(@Query() q: AuditListDto) {
    return this.audit.list(toFilter(q), q.cursor ? BigInt(q.cursor) : undefined, q.limit ?? 50);
  }

  /** Users for the audit filter (everyone who can appear in the log). */
  @Get('actors')
  @RequirePermission('audit.view')
  actors() {
    return this.tx.client.user.findMany({
      select: { id: true, fullNameAr: true, fullNameEn: true, username: true },
      orderBy: { fullNameAr: 'asc' },
    });
  }

  // Declared before ':id' so "export" is not read as an id.
  @Get('export')
  @RequirePermission('audit.view', { and: ['export.excel'] })
  async export(@Query() q: AuditFilterDto): Promise<StreamableFile> {
    const rows = await this.audit.exportRows(toFilter(q));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('سجل النشاط', { views: [{ rightToLeft: true }] });
    ws.columns = [
      { header: '#', key: 'id', width: 10 },
      { header: 'الوقت', key: 'at', width: 22 },
      { header: 'المستخدم', key: 'user', width: 22 },
      { header: 'تفويض', key: 'deleg', width: 8 },
      { header: 'الإجراء', key: 'action', width: 28 },
      { header: 'نوع الكيان', key: 'type', width: 18 },
      { header: 'الكيان', key: 'entity', width: 38 },
      { header: 'النتيجة', key: 'result', width: 10 },
      { header: 'السبب', key: 'reason', width: 30 },
      { header: 'IP', key: 'ip', width: 16 },
    ];
    for (const r of rows) {
      ws.addRow({
        id: Number(r.id),
        at: r.occurredAt,
        user: r.user?.fullNameAr ?? '',
        deleg: r.viaDelegation ? 'نعم' : '',
        action: r.action,
        type: r.entityType,
        entity: r.entityId ?? '',
        result: ENUM_LABELS.AuditResult[r.result],
        reason: r.reason ?? '',
        ip: r.ip ?? '',
      });
    }
    ws.getRow(1).font = { bold: true };
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit.recordStandalone({
      action: 'audit.export',
      entityType: 'AuditLog',
      after: { filter: toFilter(q), rows: rows.length },
    });
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="audit-log.xlsx"',
    });
  }

  /**
   * No query: only the rows since the last checkpoint. `?from=&to=`: just that id range (does not
   * move the checkpoint). `?full=true`: the whole table, as a background job (super admin only, like
   * the rest of this endpoint) - returns at once with a job id; poll `GET /audit/verify/jobs/:jobId`.
   */
  @Post('verify')
  @HttpCode(200)
  @SuperAdminOnly()
  async verify(@Query() q: VerifyQueryDto) {
    if (q.full === 'true') {
      const jobId = await this.verifyJob.enqueueFullCheck();
      return { queued: true, jobId };
    }
    if (q.from || q.to) {
      if (!q.from || !q.to)
        throw new BadRequestException({ code: 'RANGE_REQUIRED', message: 'لازم from و to معًا' });
      return this.audit.verifyRange(BigInt(q.from), BigInt(q.to));
    }
    return this.audit.verifyIncremental();
  }

  @Get('verify/jobs/:jobId')
  @SuperAdminOnly()
  verifyJobStatus(@Param('jobId') jobId: string) {
    return this.verifyJob.status(jobId);
  }

  @Get(':id')
  @RequirePermission('audit.view')
  async get(@Param('id') id: string) {
    if (!/^\d{1,19}$/.test(id)) throw new BadRequestException();
    const row = await this.audit.get(BigInt(id));
    if (!row) throw new NotFoundException();
    return row;
  }
}
