import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { DocumentAttachmentsController, PhotosController } from './document-attachments.controller';
import { DocumentAttachmentsService } from './document-attachments.service';
import { DocumentPdfService } from './document-pdf.service';
import { HtmlPdfRenderer } from './html-pdf-renderer';
import { SimplePaperService } from './simple-paper.service';
import { GlobalNumberingService } from './numbering/global-numbering.service';
import { NumberingService } from './numbering/numbering.service';

/** Document-wide helpers every document module shares: numbering and PDF rendering. */
@Module({
  imports: [SettingsModule],
  controllers: [DocumentAttachmentsController, PhotosController],
  providers: [
    DocumentAttachmentsService,
    NumberingService,
    GlobalNumberingService,
    HtmlPdfRenderer,
    DocumentPdfService,
    SimplePaperService,
  ],
  exports: [
    SimplePaperService,
    DocumentAttachmentsService,
    NumberingService,
    GlobalNumberingService,
    DocumentPdfService,
  ],
})
export class DocumentsModule {}
