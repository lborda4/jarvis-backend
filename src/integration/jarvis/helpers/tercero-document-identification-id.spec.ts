import { terceroDocumentIdentificationId } from './tercero-document-identification-id';
const company='company-a';
function setup(id?:number|null){
  const tercero={id:'third',companyId:company,documentType:'NIT',documentNumber:'900123456',typeDocumentIdentificationId:id} as any;
  const catalogs={resolveDocumentIdentificationId:jest.fn().mockResolvedValue(606)};
  const repository={cacheDocumentIdentificationId:jest.fn().mockResolvedValue(undefined)};
  return {tercero,catalogs,repository};
}
it('uses the stored provider ID without looking up its text again',async()=>{
  const f=setup(808);expect(await terceroDocumentIdentificationId(f.tercero,company,f.catalogs as any,f.repository as any)).toBe(808);
  expect(f.catalogs.resolveDocumentIdentificationId).not.toHaveBeenCalled();expect(f.repository.cacheDocumentIdentificationId).not.toHaveBeenCalled();
});
it('resolves legacy types once and persists the ID for later sends',async()=>{
  const f=setup(null);expect(await terceroDocumentIdentificationId(f.tercero,company,f.catalogs as any,f.repository as any)).toBe(606);
  expect(f.repository.cacheDocumentIdentificationId).toHaveBeenCalledWith(expect.objectContaining({id:'third',companyId:company}),606);
  expect(await terceroDocumentIdentificationId(f.tercero,company,f.catalogs as any,f.repository as any)).toBe(606);
  expect(f.catalogs.resolveDocumentIdentificationId).toHaveBeenCalledTimes(1);
});
it.each([0,-1,1.5,NaN])('rejects an invalid saved ID instead of falling back to NIT: %s',async id=>{
  const f=setup(id);await expect(terceroDocumentIdentificationId(f.tercero,company,f.catalogs as any,f.repository as any)).rejects.toThrow('identificador');
  expect(f.catalogs.resolveDocumentIdentificationId).not.toHaveBeenCalled();
});
