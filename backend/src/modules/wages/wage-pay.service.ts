import { Injectable } from '@nestjs/common';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { WorkerRepository } from '../production/worker.repository';
import { AccessService } from '../rbac/access.service';
import { D, money } from '../stock/stock-view';
import { WageAccountRepository } from './wage-account.repository';
import { WageAccountsService } from './wage-accounts.service';
import { WageSettlementRepository } from './wage-settlement.repository';
import { WageSetupService } from './wage-setup.service';
import { payWeek } from './wage-weeks';
import type { PayDto } from './wages.dto';

const PAY = 'wages.pay' as const;
/** Many people and all their rows, in one transaction. */
const LONG = { timeout: 60_000, maxWait: 10_000 };

/** The Saturday payday: settles every open row of an account, once (section "Craftsmen's pay" in the README). */
@Injectable()
export class WagePayService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly accounts: WageAccountsService,
    private readonly people: WageAccountRepository,
    private readonly settlements: WageSettlementRepository,
    private readonly workers: WorkerRepository,
    private readonly setup: WageSetupService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** One or many. If any account is not what the screen showed, nobody is paid and the answer says who changed. */
  async pay(dto: PayDto) {
    await this.access.require(PAY, { factoryId: dto.factoryId });
    const userId = this.ctx.requireUserId();
    const week = payWeek();
    if (dto.week !== week.from)
      throw badRequest(
        'NOT_THE_PAY_WEEK',
        'اللي بيتقبض هو آخر أسبوع خلص بس',
        undefined,
        'Only the last week that ended can be paid',
      );
    const asked = [...dto.people].sort((a, b) => (a.workerId < b.workerId ? -1 : 1));
    return this.tx.run(async () => {
      const start = await this.setup.holdStart();
      this.setup.weekFrom(week.from, start);
      // In id order, so two paydays never wait for each other. The rows are read only after the locks: a count that
      // is being saved holds its craftsman too, so it is either in this payment or open for the next one.
      for (const p of asked) await this.workers.lock(p.workerId);
      const names = new Map(
        (
          await this.people.findWorkers(
            dto.factoryId,
            asked.map((p) => p.workerId),
          )
        ).map((w) => [w.id, w.name]),
      );
      if (names.size !== asked.length)
        throw badRequest(
          'WORKER_NOT_FOUND',
          'الصنايعي مش موجود في المصنع ده',
          undefined,
          'That craftsman is not in this factory',
        );

      const sent = new Map(
        (await this.settlements.findByIds(asked.map((p) => p.id))).map((s) => [s.id, s]),
      );
      for (const p of asked) {
        const s = sent.get(p.id);
        if (!s) continue;
        const same =
          s.workerId === p.workerId &&
          s.weekFrom === week.from &&
          !s.cancelledAt &&
          D(s.net).eq(p.net);
        if (!same)
          throw conflict(
            'REQUEST_REUSED',
            'القبض ده اتبعت قبل كده بأرقام تانية. افتح الصفحة تاني',
            undefined,
            'This payment was already sent with other figures. Reload the page',
          );
      }

      const todo = asked.filter((p) => !sent.has(p.id));
      const found = new Map(
        (todo.length
          ? await this.accounts.load(
              dto.factoryId,
              week,
              start,
              todo.map((p) => p.workerId),
            )
          : []
        ).map((a) => [a.worker.id, a]),
      );
      const refused = (state: 'PAID' | 'CHANGED') =>
        todo
          .filter((p) => {
            const a = found.get(p.workerId);
            if (a?.state === 'PAID') return state === 'PAID';
            return state === 'CHANGED' && !(a?.state === 'DUE' && a.net?.eq(p.net));
          })
          .map((p) => names.get(p.workerId)!);
      const paid = refused('PAID');
      if (paid.length)
        throw conflict(
          'ALREADY_PAID',
          `${paid.join('، ')}: قبض خلاص الأسبوع ده. محدش اتصرف له دلوقتي`,
          { workers: paid },
          `Already paid this week: ${paid.join(', ')}. Nobody was paid now`,
        );
      const changed = refused('CHANGED');
      if (changed.length)
        throw conflict(
          'PAY_CHANGED',
          `الحساب اتغيّر من شوية: ${changed.join('، ')}. محدش اتصرف له. راجع الأرقام واصرف تاني`,
          { workers: changed },
          `These accounts changed a moment ago: ${changed.join(', ')}. Nobody was paid. Check them and pay again`,
        );

      for (const p of todo) {
        const a = found.get(p.workerId)!;
        const net = money(a.net!);
        await this.settlements.create({
          id: p.id,
          workerId: p.workerId,
          factoryId: dto.factoryId,
          week,
          pieces: a.pieces,
          piecePay: money(a.piecePay!),
          pocketMoney: money(a.pocketMoney),
          advances: money(a.advances),
          before: money(a.before!),
          net,
          paidById: userId,
          outputs: a.outputs.map((o) => ({
            outputId: o.id,
            price: money(o.price!),
            amount: money(o.price!.mul(o.qty)),
          })),
          moneyIds: a.money.map((m) => m.id),
        });
        await this.audit.record({
          action: PAY,
          entityType: 'WageSettlement',
          entityId: p.id,
          factoryId: dto.factoryId,
          after: { worker: a.worker.name, week: week.from, net },
        });
      }
      return {
        people: asked.length,
        net: money(asked.reduce((s, p) => s.plus(p.net), D(0))),
      };
    }, LONG);
  }

  /** WG-13: the rows are open again. Only the last payment, since the ones after it counted on it. */
  async cancel(id: string, reason: string) {
    const [seen] = await this.settlements.findByIds([id]);
    if (!seen) throw notFound('القبض ده مش موجود', 'Payment not found');
    await this.access.require(PAY, { factoryId: seen.factoryId });
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      await this.workers.lock(seen.workerId);
      const all = await this.settlements.findOf(seen.workerId);
      const s = all.find((x) => x.id === id)!;
      if (s.cancelledAt)
        throw conflict(
          'ALREADY_CANCELLED',
          'القبض ده اتلغى قبل كده',
          undefined,
          'This payment was already cancelled',
        );
      if (all.some((x) => !x.cancelledAt && x.weekFrom > s.weekFrom))
        throw conflict(
          'NOT_THE_LAST_PAYMENT',
          'فيه قبض بعده. الغي الأخير الأول',
          undefined,
          'There is a later payment. Cancel the last one first',
        );
      await this.settlements.cancel(id, userId, reason);
      await this.audit.record({
        action: PAY,
        entityType: 'WageSettlement',
        entityId: id,
        factoryId: s.factoryId,
        before: { week: s.weekFrom, net: money(D(s.net)) },
        after: { cancelled: true },
        reason,
      });
      return { id };
    }, LONG);
  }
}
