import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { DocumentPdfService } from './document-pdf.service';
import { HtmlPdfRenderer } from './html-pdf-renderer';
import { GlobalNumberingService } from './numbering/global-numbering.service';
import { NumberingService } from './numbering/numbering.service';

/** Document-wide helpers every document module shares: numbering and PDF rendering. */
@Module({
  imports: [SettingsModule],
  providers: [NumberingService, GlobalNumberingService, HtmlPdfRenderer, DocumentPdfService],
  exports: [NumberingService, GlobalNumberingService, DocumentPdfService],
})
export class DocumentsModule {}
