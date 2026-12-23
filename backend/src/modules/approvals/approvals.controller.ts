import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import { ApprovalService } from './approval.service';

@ApiTags('approvals')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalService) {}

  /** What the approvals page says needs a decision: the active approval rules. */
  @Get('rules')
  @Authenticated()
  async rules() {
    return { docTypes: await this.approvals.activeDocTypes() };
  }
}
