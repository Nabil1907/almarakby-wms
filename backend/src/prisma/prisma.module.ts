import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { REPOSITORIES } from './repositories';
import { TransactionManager } from './transaction-manager';

/** The database: the client, the transaction helper and every repository. */
@Global()
@Module({
  providers: [PrismaService, TransactionManager, ...REPOSITORIES],
  exports: [PrismaService, TransactionManager, ...REPOSITORIES],
})
export class PrismaModule {}
