import type { PurchaseInvoiceDownloadDto } from '../electronic-document/dto/purchase-invoice-download.dto';

export type MekanoClassification = 'MERCHANDISE' | 'EXPENSE';
export type MekanoOperation =
  | 'purchase'
  | 'expense'
  | 'sale'
  | 'purchaseCredit'
  | 'saleCredit'
  | 'purchaseDebit'
  | 'saleDebit'
  | 'support';
export interface MekanoSettings {
  configured: boolean;
  prefix: string;
  warehouse: string;
  costCenter: string;
  bankCode: string;
  seller: string;
  userCode: string;
  scenario: string;
  blocked: boolean;
  valuesIncludeTax: boolean;
  withholdingsInMekano: boolean;
  documentTypes: Record<MekanoOperation, string>;
  taxReferences: Record<string, string>;
  salesTaxReferences: Record<string, string>;
}
export const DEFAULT_MEKANO_SETTINGS: MekanoSettings = {
  configured: false,
  prefix: '_',
  warehouse: 'BG',
  costCenter: 'C1',
  bankCode: 'CG',
  seller: 'NA',
  userCode: 'SUPERVISOR',
  scenario: 'NA',
  blocked: true,
  valuesIncludeTax: true,
  withholdingsInMekano: false,
  documentTypes: {
    purchase: 'FC1',
    expense: 'GF1',
    sale: 'FVEC',
    saleCredit: 'NCEC',
    purchaseCredit: '',
    purchaseDebit: '',
    saleDebit: '',
    support: 'DSE1',
  },
  taxReferences: {},
  salesTaxReferences: {},
};
export interface MekanoRule {
  classification: MekanoClassification;
  account_code: string | null;
  document_kind?: string | null;
}
export interface MekanoAccount {
  code: string;
  name: string;
  reference: string;
  active: boolean;
}
export interface MekanoSource {
  id: string;
  detail: PurchaseInvoiceDownloadDto;
}
export interface MekanoNumber {
  document_type: string;
  prefix: string;
  number: number;
}
export interface MekanoRow {
  documentId: string;
  reference: string;
  taxSignature: string;
  quantityIn: number;
  quantityOut: number;
  base: number;
  tax: number;
  value: number;
}
export interface MekanoReview {
  id: string;
  invoiceNumber: string | null;
  cufe: string;
  issueDate: string | null;
  dueDate: string | null;
  total: number;
  partyNit: string;
  partyName: string;
  direction: 'RECEIVED' | 'ISSUED' | null;
  classification: MekanoClassification | null;
  accountCode: string | null;
  overridden: boolean;
  operation: MekanoOperation | null;
  documentKind: string | null;
  documentType: string;
  taxSignatures: string[];
  issues: string[];
  rows: MekanoRow[];
}
