import type { StoredInvoiceAttachment } from '../integration/jarvis/helpers/jarvis-invoice-attachment.helper';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Company } from '../company/entities/company.entity';
export type BillingOrderStatus =
  | 'AWAITING_PAYMENT'
  | 'PAYMENT_REPORTED'
  | 'PAID_PENDING_APPROVAL'
  | 'ACTIVATING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';
export interface BillingItem {
  provider: string;
  kind: 'PLAN' | 'TOP_UP';
  code: string;
  name: string;
  amountCents: number;
  planId: string;
  modules?: string[];
  units?: number;
  topUpKind?: string;
}
export interface BillingSnapshot {
  dueDate: string | null;
  integrations: {
    provider: string;
    planId: string | null;
    cycleId: string | null;
  }[];
}
@Entity('billing_orders')
@Index('UQ_billing_order_request', ['companyId', 'clientRequestId'], {
  unique: true,
})
export class BillingOrder {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'company_id', type: 'uuid' }) companyId: string;
  @ManyToOne(() => Company, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company: Company;
  @Column({ name: 'requested_by', type: 'uuid' }) requestedBy: string;
  @Column({ name: 'advisor_id', type: 'uuid', nullable: true }) advisorId:
    | string
    | null;
  @Column({ name: 'client_request_id', type: 'uuid' }) clientRequestId: string;
  @Column({ type: 'varchar', length: 10 }) kind: 'RENEWAL' | 'TOP_UP';
  @Column({ type: 'varchar', length: 32, default: 'AWAITING_PAYMENT' })
  status: BillingOrderStatus;
  @Column({ type: 'varchar', length: 3, default: 'COP' }) currency: 'COP';
  @Column({ name: 'amount_cents', type: 'bigint' }) amountCents: string;
  @Column({ type: 'jsonb' }) items: BillingItem[];
  @Column({ type: 'jsonb' }) snapshot: BillingSnapshot;
  @Column({ type: 'varchar', length: 64 }) fingerprint: string;
  @Column({ name: 'expires_at', type: 'timestamptz' }) expiresAt: Date;
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;
  @Column({
    name: 'provider_payment_id',
    type: 'varchar',
    nullable: true,
    unique: true,
  })
  providerPaymentId: string | null;
  @Column({ name: 'payment_report', type: 'jsonb', nullable: true })
  paymentReport: { reference: string; paidOn: string; notes: string; receipt?: StoredInvoiceAttachment } | null;
  @Column({ name: 'reported_at', type: 'timestamptz', nullable: true })
  reportedAt: Date | null;
  @Column({ name: 'verified_by', type: 'uuid', nullable: true }) verifiedBy:
    | string
    | null;
  @Column({
    name: 'activation_applied_at',
    type: 'timestamptz',
    nullable: true,
  })
  activationAppliedAt: Date | null;
  @Column({ name: 'review_message', type: 'text', nullable: true })
  reviewMessage: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
