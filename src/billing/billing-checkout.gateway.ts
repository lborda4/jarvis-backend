import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { BillingOrder } from './billing-order.entity';
export interface BillingWidgetCheckout {
  provider: 'WOMPI';
  publicKey: string;
  reference: string;
  amountInCents: number;
  currency: 'COP';
  integritySignature: string;
  redirectUrl: string;
  expirationTime: string;
}
export const BILLING_CHECKOUT_GATEWAY = Symbol('BILLING_CHECKOUT_GATEWAY');
/** The Wompi adapter will implement this contract; secret signing and verification stay on the server. */
export interface BillingCheckoutGateway {
  readonly available: boolean;
  createCheckout(order: BillingOrder): Promise<BillingWidgetCheckout>;
}
@Injectable()
export class UnconfiguredBillingCheckoutGateway implements BillingCheckoutGateway {
  readonly available = false;
  async createCheckout(_order: BillingOrder): Promise<BillingWidgetCheckout> {
    throw new ServiceUnavailableException(
      'Los pagos en línea estarán disponibles próximamente. Tu compra está guardada y no se ha realizado ningún cobro.',
    );
  }
}
