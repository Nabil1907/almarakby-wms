import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { conflict } from '../../common/errors';
import { BalanceRepository } from './balance.repository';
import { RollRepository } from './roll.repository';

interface AskedLine {
  itemId: string;
  rollId?: string | null;
  /** The piece cut from the roll; the whole roll when absent. */
  length?: string | null;
  qty?: string | null;
}

/**
 * Refuses a paper that asks for more than its store has, before anybody is asked to approve it. The stock may
 * still change until the paper is posted, and the stock engine checks again then.
 */
@Injectable()
export class InStoreService {
  constructor(
    private readonly rolls: RollRepository,
    private readonly balances: BalanceRepository,
  ) {}

  async require(warehouseId: string, lines: readonly AskedLine[]): Promise<void> {
    const cut = new Map<string, Decimal | null>();
    const asked = new Map<string, Decimal>();
    const add = (to: Map<string, Decimal | null>, key: string, n: string) =>
      to.set(key, (to.get(key) ?? new Decimal(0)).plus(n));
    for (const l of lines) {
      if (l.rollId && l.length) add(cut, l.rollId, l.length);
      else if (l.rollId) cut.set(l.rollId, null);
      else if (l.qty) add(asked, l.itemId, l.qty);
    }

    const rolls = new Map((await this.rolls.findByIds([...cut.keys()])).map((r) => [r.id, r]));
    for (const [rollId, length] of cut) {
      const roll = rolls.get(rollId);
      if (roll?.status !== 'AVAILABLE' || roll.warehouseId !== warehouseId)
        throw conflict(
          'ROLL_NOT_AVAILABLE',
          `التوب ${roll?.code ?? ''} مش موجود في المخزن ده`,
          { rollId },
          `Roll ${roll?.code ?? ''} is not in this store`,
        );
      if (length?.gt(roll.remainingLength))
        throw this.short(length, roll.remainingLength.toString(), { rollId }, roll.code);
    }
    const onHand = await this.balances.sumOnHandByItem([...asked.keys()], warehouseId);
    for (const [itemId, qty] of asked) {
      const available = onHand.get(itemId) ?? 0;
      if (qty.gt(available)) throw this.short(qty, String(available), { itemId });
    }
  }

  private short(asked: Decimal, available: string, of: object, code?: string) {
    return conflict(
      'INSUFFICIENT_STOCK',
      `${code ? `التوب ${code}: ` : ''}الرصيد مش كفاية. المطلوب ${asked.toString()} والموجود ${available}`,
      { ...of, requested: asked.toString(), available },
      `${code ? `Roll ${code}: ` : ''}not enough stock. ${asked.toString()} asked for, ${available} on hand`,
    );
  }
}
