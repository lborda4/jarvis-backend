import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'crypto';
import { OpenRouterHttpClient } from '../integration/openrouter/clients/openrouter-http.client';
import { JarvisInvoiceSendService } from '../integration/jarvis/jarvis-invoice-send.service';
import { InvoiceAssistantCatalog } from './invoice-assistant-catalog.service';
import { InvoiceAssistantStore } from './invoice-assistant.store';
import { ASSISTANT_PROMPT, colombiaToday, parseInvoiceIntent } from './assistant-intent';
import type { AssistantSession } from './assistant.types';

export interface AssistantTurn { requestId: string; revision: number; text: string }
export interface AssistantConfirmation { revision: number; confirm: boolean }
export function snapshotFingerprint(value: unknown): string {
  const ordered = (item: unknown): unknown => Array.isArray(item) ? item.map(ordered)
    : item && typeof item === 'object' ? Object.fromEntries(Object.keys(item).sort()
      .filter(key => (item as Record<string, unknown>)[key] !== undefined)
      .map(key => [key, ordered((item as Record<string, unknown>)[key])])) : item;
  return createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
}
export function assertRevision(revision: unknown): asserts revision is number {
  if (!Number.isSafeInteger(revision) || (revision as number) < 0) throw new BadRequestException('La versión de la conversación no es válida.');
}
export function publicSession(session: AssistantSession) {
  const { request: _request, ...summary } = session.data.snapshot ?? {};
  return { id: session.id, companyId: session.companyId, revision: session.revision, status: session.status,
    expiresAt: session.expiresAt, messages: session.data.messages, questions: session.data.questions,
    summary: session.data.snapshot ? summary : null, result: session.data.result ?? null };
}

@Injectable()
export class InvoiceAssistantService {
  constructor(private readonly store: InvoiceAssistantStore, private readonly catalog: InvoiceAssistantCatalog,
    private readonly ai: OpenRouterHttpClient, private readonly issuer: JarvisInvoiceSendService) {}

  async capabilities(userId: string) {
    return { aiConfigured: this.ai.isConfigured(), whatsappConnected: false,
      companies: await this.catalog.companies(userId) };
  }
  async create(userId: string, companyId: string) {
    await this.catalog.company(userId, companyId);
    return publicSession(await this.store.create(userId, companyId));
  }
  async get(userId: string, id: string) {
    const session = await this.store.get(id, userId);
    await this.catalog.company(userId, session.companyId);
    return publicSession(session);
  }

  async message(userId: string, id: string, input: AssistantTurn) {
    if (!input || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 2000 ||
      typeof input.requestId !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(input.requestId))
      throw new BadRequestException('Escribe un mensaje de hasta 2.000 caracteres con una referencia válida.');
    assertRevision(input.revision);
    const session = await this.store.get(id, userId);
    await this.catalog.company(userId, session.companyId);
    const hash = createHash('sha256').update(input.text.trim()).digest('hex');
    const processed = session.data.processedRequests?.find(request => request.id === input.requestId) ?? (session.data.lastRequest?.id === input.requestId ? session.data.lastRequest : undefined);
    if (processed) {
      if (processed.hash !== hash) throw new ConflictException('La referencia ya se usó con otro mensaje.');
      return publicSession(session);
    }
    if (!this.ai.isConfigured()) throw new ServiceUnavailableException('OpenRouter no está habilitado. Se utiliza la misma configuración de IA de Jarvis.');
    if (session.revision !== input.revision || !['COLLECTING', 'READY'].includes(session.status))
      throw new ConflictException('La conversación cambió o tiene una operación en curso. Actualízala antes de continuar.');
    if (session.data.messages.length >= 40) throw new BadRequestException('Esta conversación llegó a su límite. Inicia otra para crear una nueva factura.');
    const claimed = await this.store.claim(session, 'THINKING');
    if (!claimed) throw new ConflictException('Otro mensaje está siendo procesado. Actualiza la conversación.');
    try {
      const answer = await this.ai.createChatCompletion([
        { role: 'system', content: ASSISTANT_PROMPT },
        { role: 'user', content: JSON.stringify({ today: colombiaToday(), previousIntent: session.data.intent,
          conversation: session.data.messages.slice(-12), newMessage: input.text.trim() }) },
      ], { maxTokens: 1800, context: { purpose: 'whatsapp-invoice-intent', companyId: session.companyId } });
      const intent = parseInvoiceIntent(answer.content);
      const prepared = await this.catalog.prepare(userId, session.companyId, intent);
      const text = prepared.snapshot
        ? 'Revisa el resumen y confirma con el botón para emitir. Si necesitas cambiar algo, escríbelo antes de confirmar.'
        : prepared.questions.join('\n');
      const next = await this.store.save(claimed, prepared.snapshot ? 'READY' : 'COLLECTING', {
        ...session.data, intent, ...prepared, lastRequest: { id: input.requestId, hash },
        processedRequests: [...session.data.processedRequests ?? [], { id: input.requestId, hash }],
        messages: [...session.data.messages, { role: 'user', text: input.text.trim() }, { role: 'assistant', text }],
      });
      if (!next) throw new ConflictException('La respuesta llegó después de que la conversación cambió. Actualízala.');
      return publicSession(next);
    } catch (error) {
      await this.store.save(claimed, session.status, session.data);
      throw error;
    }
  }

  async confirm(userId: string, id: string, input: AssistantConfirmation) {
    if (input?.confirm !== true) throw new BadRequestException('Confirma expresamente la emisión después de revisar el resumen.');
    assertRevision(input.revision);
    const session = await this.store.get(id, userId);
    await this.catalog.company(userId, session.companyId);
    if (session.status === 'ISSUED') return publicSession(session);
    if (session.status !== 'READY' || session.revision !== input.revision || !session.data.snapshot)
      throw new ConflictException('No hay un resumen vigente para confirmar. Actualiza la conversación y revisa el estado antes de enviar.');
    // Revalidate ownership, prices, products, taxes and date before reserving a financial send.
    const prepared = await this.catalog.prepare(userId, session.companyId, session.data.intent);
    if (snapshotFingerprint(prepared.snapshot) !== snapshotFingerprint(session.data.snapshot)) {
      const changed = await this.store.save(session, prepared.snapshot ? 'READY' : 'COLLECTING', { ...session.data, ...prepared,
        messages: [...session.data.messages, { role: 'assistant', text: 'Los datos del catálogo o la fecha cambiaron. Revisa el resumen actualizado antes de confirmar de nuevo.' }] });
      if (!changed) throw new ConflictException('La conversación cambió. Actualízala.');
      return publicSession(changed);
    }
    const claimed = await this.store.claim(session, 'ISSUING');
    if (!claimed) throw new ConflictException('La factura ya tiene un envío en curso. Revisa su estado.');
    const confirmation = { userId, revision: session.revision, at: new Date().toISOString(), channel: 'ADMIN_TEST' as const };
    // The durable ISSUING reservation precedes external I/O. Never retry an uncertain financial operation automatically.
    try {
      const response = await this.issuer.createAndSendInvoice(structuredClone(session.data.snapshot.request), session.companyId);
      if (!response.success || !response.invoice) throw new Error('Unconfirmed invoice response');
      const invoiceId = response.invoice.historyId ?? response.invoice.id;
      const number = `${response.invoice.prefix ?? ''}${response.invoice.number ?? response.invoice.consecutive ?? ''}`;
      const message = session.data.snapshot.company.isDemo ? 'Factura de demostración creada. No fue enviada a la DIAN.' : 'Factura emitida. Puedes consultar el PDF y el estado en Jarvis.';
      const saved = await this.store.save(claimed, 'ISSUED', { ...session.data, confirmation, result: { invoiceId, number, message },
        messages: [...session.data.messages, { role: 'assistant', text: message }] });
      if (!saved) throw new Error('Invoice outcome could not be persisted');
      return publicSession(saved);
    } catch {
      const saved = await this.store.save(claimed, 'REVIEW_REQUIRED', { ...session.data, confirmation, messages: [...session.data.messages,
        { role: 'assistant', text: 'No se pudo confirmar el resultado del envío. Revisa el historial de facturas antes de intentar crear otra. Esta conversación no volverá a emitir automáticamente.' }] });
      if (!saved) throw new ServiceUnavailableException('Revisa el historial de facturas: el envío quedó pendiente de verificación. No lo repitas automáticamente.');
      return publicSession(saved);
    }
  }
}
