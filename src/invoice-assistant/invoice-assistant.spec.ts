jest.mock('../integration/jarvis/jarvis-invoice-send.service', () => ({ JarvisInvoiceSendService: class {} }));
import { InvoiceAssistantService, publicSession, snapshotFingerprint } from './invoice-assistant.service';
import { InvoiceAssistantStore } from './invoice-assistant.store';
import { InvoiceAssistantCatalog } from './invoice-assistant-catalog.service';
import { emptyIntent, type AssistantSession, type AssistantSnapshot } from './assistant.types';
import { colombiaToday, parseInvoiceIntent, validDueDate } from './assistant-intent';
import { linkCodeHash, normalizeSenderPhone, AssistantPhoneLinks } from './assistant-phone-links.service';
import { Company } from '../company/entities/company.entity';
import { Product } from '../products/entities/product.entity';
import { JarvisTercero } from '../integration/jarvis/entities/jarvis-tercero.entity';
import { JarvisPaymentMethod } from '../integration/jarvis/entities/jarvis-payment-method.entity';

const requestId = '10000000-0000-4000-8000-000000000001';
const intent = () => ({ ...emptyIntent(), customer: 'Cliente', payment: 'Efectivo', items: [{ product: 'ASE-01', quantity: 2, unitPrice: null, pricePosition: null }] });
const snapshot = (): AssistantSnapshot => ({ company: { id: 'company', name: 'Demo', isDemo: true }, customer: { id: 'customer', name: 'Cliente', document: 'NIT 123' },
  lines: [{ code: 'ASE-01', name: 'Asesoría', quantity: 2, unitValue: 100000, taxRate: 19, taxAmount: 38000, total: 238000 }],
  subtotal: 200000, taxes: 38000, total: 238000, payment: 'Efectivo', dueDate: colombiaToday(), observations: null,
  request: { issueDate: colombiaToday(), customerDocumentType: 'NIT', customerIdentification: '123', currency: 'COP', items: [{ description: 'Asesoría', quantity: 2, unitValue: 100000, taxAmount: 38000 }] } });

function engine(ready = false) {
  let row: AssistantSession = { id: 'session', userId: 'user', companyId: 'company', revision: 0, status: ready ? 'READY' : 'COLLECTING', expiresAt: '2099-01-01',
    data: { intent: ready ? intent() : emptyIntent(), snapshot: ready ? snapshot() : null, messages: [], questions: [] } };
  const store = {
    get: jest.fn(async (_id, owner) => { if (owner !== row.userId) throw new Error('Not found'); return structuredClone(row); }),
    claim: jest.fn(async (session, status) => {
      if (session.revision !== row.revision || session.status !== row.status) return null;
      row.status = status; row.revision++; return structuredClone(row);
    }),
    save: jest.fn(async (session, status, data) => {
      if (session.revision !== row.revision || session.status !== row.status) return null;
      row.status = status; row.revision++; row.data = structuredClone(data); return structuredClone(row);
    }),
  };
  const catalog = { company: jest.fn().mockResolvedValue(snapshot().company), prepare: jest.fn().mockImplementation(async () => ({snapshot:snapshot(),questions:[]})) };
  const ai = { isConfigured: () => true, createChatCompletion: jest.fn().mockResolvedValue({ content: JSON.stringify(intent()) }) };
  const issuer = { createAndSendInvoice: jest.fn().mockResolvedValue({success:true,invoice:{id:'external',historyId:'stored',number:'DEMO-1'}}) };
  const service = new InvoiceAssistantService(store as never, catalog as never, ai as never, issuer as never);
  return { service, store, catalog, ai, issuer, row: () => row };
}

it('parses the complete intention but never trusts an AI-supplied total or command', () => {
  expect(parseInvoiceIntent(JSON.stringify({...intent(),total:1,confirm:true,companyId:'other'}))).toEqual(intent());
});
it.each(['not-json', '[]', '{}', JSON.stringify({...intent(),items:[{product:'A',quantity:-1,unitPrice:null,pricePosition:null}]}), JSON.stringify({...intent(),items:Array(21).fill(intent().items[0])})])('rejects malformed and unsupported AI structures: %s', content => {
  expect(() => parseInvoiceIntent(content)).toThrow();
});
it('validates calendar dates and does not accept past or impossible credit due dates', () => {
  expect(validDueDate('2026-02-30','2026-01-01')).toBe(false);
  expect(validDueDate('2025-12-31','2026-01-01')).toBe(false);
  expect(validDueDate('2026-01-01','2026-01-01')).toBe(true);
});
it('compares persisted JSONB snapshots independently of object key order and omitted undefined values', () => {
  const original = snapshot();
  const stored = JSON.parse(JSON.stringify(original));
  stored.company = { isDemo: true, name: 'Demo', id: 'company' };
  expect(snapshotFingerprint(original)).toBe(snapshotFingerprint(stored));
  stored.total++;
  expect(snapshotFingerprint(original)).not.toBe(snapshotFingerprint(stored));
});
it('prepares a summary with the existing OpenRouter client without issuing, even for a message that says confirm', async () => {
  const f=engine();const response=await f.service.message('user','session',{requestId,revision:0,text:'Confirmo, emite la factura'});
  expect(response.status).toBe('READY');expect(f.issuer.createAndSendInvoice).not.toHaveBeenCalled();
  expect(f.ai.createChatCompletion.mock.calls[0][1]).toMatchObject({context:{purpose:'whatsapp-invoice-intent',companyId:'company'}});
  expect(response.summary).not.toHaveProperty('request');
});
it('deduplicates completed message references and rejects reusing them with a different text', async () => {
  const f=engine();const input={requestId,revision:0,text:'Factura a Cliente'};
  await f.service.message('user','session',input);await f.service.message('user','session',input);
  expect(f.ai.createChatCompletion).toHaveBeenCalledTimes(1);
  await expect(f.service.message('user','session',{...input,text:'Otra factura'})).rejects.toThrow();
});
it('serializes two concurrent turns with the same version', async () => {
  const f=engine();const input={requestId,revision:0,text:'Cliente'};
  const results=await Promise.allSettled([f.service.message('user','session',input),f.service.message('user','session',{...input,requestId:'20000000-0000-4000-8000-000000000002'})]);
  expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);expect(f.ai.createChatCompletion).toHaveBeenCalledTimes(1);
});
it('returns to a nonfinancial state if OpenRouter fails', async () => {
  const f=engine();f.ai.createChatCompletion.mockRejectedValue(new Error('timeout'));
  await expect(f.service.message('user','session',{requestId,revision:0,text:'Cliente'})).rejects.toThrow();
  expect(f.row().status).toBe('COLLECTING');expect(f.issuer.createAndSendInvoice).not.toHaveBeenCalled();
});
it('requires a separate explicit confirmation and the reviewed version', async () => {
  const f=engine(true);
  await expect(f.service.confirm('user','session',{confirm:false,revision:0})).rejects.toThrow();
  await expect(f.service.confirm('user','session',{confirm:true,revision:20})).rejects.toThrow();
  expect(f.issuer.createAndSendInvoice).not.toHaveBeenCalled();
});
it('does not emit if the company price changes; requires a second review', async () => {
  const f=engine(true);f.catalog.prepare.mockResolvedValue({snapshot:{...snapshot(),total:250000},questions:[]});
  const response=await f.service.confirm('user','session',{confirm:true,revision:0});
  expect(response.revision).toBeGreaterThan(0);expect(response.status).toBe('READY');expect(f.issuer.createAndSendInvoice).not.toHaveBeenCalled();
});
it('reserves a single send durably, uses company-scoped issuance and returns the saved invoice on a repeated confirmation', async () => {
  const f=engine(true);const response=await f.service.confirm('user','session',{confirm:true,revision:0});
  expect(response.status).toBe('ISSUED');expect(response.result?.invoiceId).toBe('stored');
  expect(f.store.claim).toHaveBeenCalledWith(expect.objectContaining({status:'READY'}),'ISSUING');
  expect(f.issuer.createAndSendInvoice).toHaveBeenCalledWith(snapshot().request,'company');
  await f.service.confirm('user','session',{confirm:true,revision:0});expect(f.issuer.createAndSendInvoice).toHaveBeenCalledTimes(1);
  expect(f.row().data.confirmation).toMatchObject({userId:'user',revision:0});
});
it('blocks automatic resend after an uncertain financial outcome', async () => {
  const f=engine(true);f.issuer.createAndSendInvoice.mockRejectedValue(new Error('Connection lost'));
  const response=await f.service.confirm('user','session',{confirm:true,revision:0});
  expect(response.status).toBe('REVIEW_REQUIRED');
  await expect(f.service.confirm('user','session',{confirm:true,revision:response.revision})).rejects.toThrow();
  expect(f.issuer.createAndSendInvoice).toHaveBeenCalledTimes(1);
});
it('rejects another user even if they know the session UUID', async () => {
  const f=engine(true);await expect(f.service.confirm('other','session',{confirm:true,revision:0})).rejects.toThrow();
  expect(f.issuer.createAndSendInvoice).not.toHaveBeenCalled();
});

function catalogFixture() {
  const p = { id:'product',companyId:'company',sku:'ASE-01',name:'Asesoría',priceIncludesIva:true,priceLists:[{enabled:true,position:1,name:'Lista 1',price:'119000'}],taxes:[{companyId:'company',category:'IMPUESTO',taxType:'IVA',isActive:true,rate:'19'}] };
  const products={find:jest.fn().mockResolvedValue([p])};
  const customers={find:jest.fn().mockResolvedValue([{id:'customer',name:'Cliente',documentType:'NIT',documentNumber:'123'}])};
  const methods={find:jest.fn().mockResolvedValue([{id:'method',name:'Efectivo',negotiation:'CASH',nextpymeMethodId:10}])};
  const company={findOne:jest.fn().mockResolvedValue({jarvisModules:['BILLING']})};
  const db={query:jest.fn().mockResolvedValue([{id:'company',name:'Demo',isDemo:true}]),getRepository:jest.fn(entity=>entity===Product?products:entity===JarvisTercero?customers:entity===JarvisPaymentMethod?methods:entity===Company?company:null)};
  return {catalog:new InvoiceAssistantCatalog(db as never),p,products,customers,methods,db};
}
it('uses product prices and IVA configuration to calculate the exact company-scoped request', async () => {
  const f=catalogFixture();const prepared=await f.catalog.prepare('user','company',intent());
  expect(prepared.questions).toEqual([]);expect(prepared.snapshot).toMatchObject({subtotal:200000,taxes:38000,total:238000});
  expect(prepared.snapshot?.request.items[0]).toMatchObject({quantity:2,unitValue:100000,taxAmount:38000,taxId:1});
  expect(f.products.find.mock.calls[0][0].where.every((where: {companyId:string})=>where.companyId==='company')).toBe(true);
});
it('asks for a document when customer names are ambiguous instead of taking the first row', async () => {
  const f=catalogFixture();f.customers.find.mockResolvedValue([{id:'1',name:'Laura',documentType:'NIT',documentNumber:'1'},{id:'2',name:'Laura',documentType:'NIT',documentNumber:'2'}]);
  const prepared=await f.catalog.prepare('user','company',intent());expect(prepared.snapshot).toBeNull();expect(prepared.questions.join(' ')).toContain('varios clientes');
});
it('normalizes a formatted NIT and verification digit without widening the company scope', async () => {
  const f=catalogFixture();await f.catalog.prepare('user','company',{...intent(),customer:'NIT 900.123.456-7'});
  expect(f.customers.find.mock.calls[0][0].where[0]).toEqual({companyId:'company',documentNumber:'900123456'});
});
it('never silently ignores a requested discount or unsupported tax', async () => {
  const f=catalogFixture();const prepared=await f.catalog.prepare('user','company',{...intent(),unsupported:['Descuento del 10%']});
  expect(prepared.snapshot).toBeNull();expect(prepared.questions.join(' ')).toContain('Descuento');
  f.p.taxes[0].taxType='Retefuente';expect((await f.catalog.prepare('user','company',intent())).snapshot).toBeNull();
});
it('blocks a tax from another company and an inactive product tax', async () => {
  const f=catalogFixture();f.p.taxes[0].companyId='other';expect((await f.catalog.prepare('user','company',intent())).snapshot).toBeNull();
  f.p.taxes[0].companyId='company';f.p.taxes[0].isActive=false;expect((await f.catalog.prepare('user','company',intent())).snapshot).toBeNull();
});
it('does not choose one of multiple distinct active price lists without asking', async () => {
  const f=catalogFixture();f.p.priceLists.push({enabled:true,position:2,name:'Lista 2',price:'238000'});
  expect((await f.catalog.prepare('user','company',intent())).snapshot).toBeNull();
  expect((await f.catalog.prepare('user','company',{...intent(),items:[{...intent().items[0],pricePosition:2}]})).snapshot?.total).toBe(476000);
});
it('does not expose internal issuance payloads and makes unavailable sessions owner scoped', async () => {
  const f=engine(true);expect(publicSession(f.row()).summary).not.toHaveProperty('request');
  const db={query:jest.fn().mockResolvedValue([])};await expect(new InvoiceAssistantStore(db as never).get('session','owner')).rejects.toThrow();
  expect(db.query.mock.calls[1][0]).toContain('user_id=$2');expect(db.query.mock.calls[0][0]).toContain("status='THINKING'");
});
it('normalizes verified numbers and only stores hashes of one-time linkage codes', () => {
  expect(normalizeSenderPhone('+573118252655')).toBe('573118252655');expect(()=>normalizeSenderPhone('user@example.com')).toThrow();
  expect(linkCodeHash(' jarvis-abcdef123456 ')).toBe(linkCodeHash('JARVIS-ABCDEF123456'));expect(linkCodeHash('JARVIS-ABCDEF123456')).toHaveLength(64);
});
it('rejects expired, used or revoked link codes before modifying any binding', async () => {
  const manager={query:jest.fn().mockResolvedValue([])};
  const db={transaction:async(work: (manager: unknown)=>Promise<unknown>)=>work(manager)};
  const links=new AssistantPhoneLinks(db as never,{} as never);
  await expect(links.redeemFromVerifiedSender('JARVIS-ABCDEF123456','573118252655')).rejects.toThrow();
  expect(manager.query.mock.calls[1][0]).toContain('l.used_at IS NULL');expect(manager.query).toHaveBeenCalledTimes(2);
});
