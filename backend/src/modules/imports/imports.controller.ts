import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import { badRequest } from '../../common/errors';
import { ImportsService } from './imports.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Every import needs `imports.run`, plus `items.manage` for items or `parties.manage` for parties: the type is in the URL (or in the job),
 * so the service does the check. The routes carry @Authenticated for the boot check.
 */
@ApiTags('import')
@Controller('import')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get('jobs')
  @Authenticated()
  jobs() {
    return this.imports.list();
  }

  @Get(':type/template')
  @Authenticated()
  async template(@Param('type') type: string) {
    const t = this.imports.parseType(type);
    const buf = await this.imports.template(t);
    return new StreamableFile(buf, {
      type: XLSX,
      disposition: `attachment; filename="template-${type}.xlsx"`,
    });
  }

  @Post(':type/validate')
  @HttpCode(200)
  @Authenticated()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  validate(@Param('type') type: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف');
    return this.imports.validate(this.imports.parseType(type), file.originalname, file.buffer);
  }

  @Post(':jobId/commit')
  @HttpCode(200)
  @Authenticated()
  commit(@Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.imports.commit(jobId);
  }
}
