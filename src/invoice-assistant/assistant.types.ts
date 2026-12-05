import type { CreateJarvisInvoiceRequestDto } from '../integration/jarvis/dto/create-jarvis-invoice.dto';

export interface InvoiceIntent {
  customer: string | null;
  items: Array<{ product: string; quantity: number | null; unitPrice: number | null; pricePosition: number | null }>;
  payment: string | null;
  dueDate: string | null;
  observations: string | null;
  unsupported: string[];
}
export interface AssistantSnapshot {
  company: { id: string; name: string; isDemo: boolean };
  customer: { id: string; name: string; document: string };
  lines: Array<{ code: string; name: string; quantity: number; unitValue: number; taxRate: number; taxAmount: number; total: number }>;
  subtotal: number;
  taxes: number;
  total: number;
  payment: string;
  dueDate: string;
  observations: string | null;
  request: CreateJarvisInvoiceRequestDto;
}
export type AssistantStatus = 'COLLECTING' | 'THINKING' | 'READY' | 'ISSUING' | 'ISSUED' | 'REVIEW_REQUIRED' | 'CANCELLED';
export interface AssistantData {
  intent: InvoiceIntent;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  snapshot: AssistantSnapshot | null;
  questions: string[];
  lastRequest?: { id: string; hash: string };
  processedRequests?: Array<{ id: string; hash: string }>;
  confirmation?: { userId: string; revision: number; at: string; channel: 'ADMIN_TEST' };
  result?: { invoiceId: string; number: string; message: string };
}
export interface AssistantSession { id: string; userId: string; companyId: string; revision: number; status: AssistantStatus; data: AssistantData; expiresAt: string }
export const emptyIntent = (): InvoiceIntent => ({ customer: null, items: [], payment: null, dueDate: null, observations: null, unsupported: [] });
