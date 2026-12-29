import { Injectable } from '@nestjs/common';
import { ProductionMoveRepository } from './production-move.repository';

/**
 * Rebuilds every production balance from its moves and compares it with the stored one. Like the stock check there
 * is no "fix": a difference means a bug.
 */
@Injectable()
export class ProductionIntegrityService {
  constructor(private readonly moves: ProductionMoveRepository) {}

  async check() {
    const differences = await this.moves.findDifferences();
    return { ok: differences.length === 0, differences };
  }
}
