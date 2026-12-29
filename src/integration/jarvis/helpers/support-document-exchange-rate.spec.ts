import { supportDocumentExchangeRate } from './support-document-exchange-rate';

it('uses the actual catalog ID and preserves the agreed rate and date',()=>{
  expect(supportDocumentExchangeRate('USD',991,{currency:'USD',rate:3678.15,date:'2026-06-01'})).toEqual({idcurrency:'991',calculationrate:'3678.15',calculationratedate:'2026-06-01'});
});
it('does not send stale foreign exchange fields in COP',()=>{
  expect(supportDocumentExchangeRate('COP',35,{currency:'USD',rate:3678.15,date:'2026-06-01'})).toEqual({});
});
it.each([undefined,{currency:'EUR',rate:3,date:'2026-06-01'},{currency:'USD',rate:0,date:'2026-06-01'},{currency:'USD',rate:NaN,date:'2026-06-01'},{currency:'USD',rate:3,date:'2026-02-30'}])('rejects missing, stale or invalid exchange data',value=>{
  expect(()=>supportDocumentExchangeRate('USD',149,value)).toThrow('tasa de cambio');
});
it('does not guess a currency ID when the catalog has no match',()=>{
  expect(()=>supportDocumentExchangeRate('USD',null,{currency:'USD',rate:3,date:'2026-06-01'})).toThrow('catálogo');
});
