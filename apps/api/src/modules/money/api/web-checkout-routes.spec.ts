import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { AnnualCatalogProviderController } from '../../annual-plans/annual-catalog.controller';
import { ShamCashProviderController } from '../../annual-plans/shamcash.controller';
import { WebCheckoutGuard } from '../../iam/authentication/guards/web-checkout.guard';
import {
  ManualPaymentController,
  ManualReceiptReadController,
} from '../manual-review/manual-review.controller';
import { StripeSessionController } from '../runtime/stripe-session.controller';
import { SubscriptionsController } from '../subscriptions/subscriptions.controller';
import { MoneyController } from './money.controller';

function webOnly(target: object): boolean {
  const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
  return guards.includes(WebCheckoutGuard);
}

describe('External digital plan checkout boundaries', () => {
  it('protects all external plan catalogs, transfer instructions, uploads and collection paths', () => {
    for (const target of [
      AnnualCatalogProviderController,
      ShamCashProviderController.prototype.submit,
      ManualPaymentController,
      StripeSessionController,
      SubscriptionsController.prototype.listPlans,
      MoneyController.prototype.quote,
      MoneyController.prototype.createIntent,
      MoneyController.prototype.startCollection,
      MoneyController.prototype.resumeCollection,
    ]) {
      expect(webOnly(target)).toBe(true);
    }
  });

  it('keeps history, membership, receipt access, cancellation and refunds available', () => {
    for (const target of [
      ShamCashProviderController,
      ShamCashProviderController.prototype.history,
      ShamCashProviderController.prototype.receipt,
      ManualReceiptReadController,
      SubscriptionsController,
      SubscriptionsController.prototype.myPlan,
      MoneyController,
      MoneyController.prototype.subscriptions,
      MoneyController.prototype.usage,
      MoneyController.prototype.cancelIntent,
      MoneyController.prototype.requestRefund,
    ]) {
      expect(webOnly(target)).toBe(false);
    }
  });
});
