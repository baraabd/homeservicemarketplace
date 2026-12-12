import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { ReconciliationModule } from './reconciliation.module';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationOutboxHandler } from './reconciliation-outbox.handler';
import { ReconciliationController } from './reconciliation.controller';
import { StripeRuntimeModule } from '../runtime/stripe-runtime.module';
import { MoneyModule } from '../money.module';
jest.mock('../../../config/config.module', () => ({ ConfigModule: class ConfigModule {} }));
describe('R34 runtime composition', () => {
  it('reuses one sandbox transport, exports the worker and outbox handler, and introduces no MoneyModule cycle', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, ReconciliationModule) as unknown[];
    expect(imports.filter((entry) => entry === StripeRuntimeModule)).toHaveLength(1);
    expect(imports).not.toContain(MoneyModule);
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, ReconciliationModule)).toEqual([
      ReconciliationService,
      ReconciliationOutboxHandler,
    ]);
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, ReconciliationModule)).toEqual([
      ReconciliationController,
    ]);
  });
});
