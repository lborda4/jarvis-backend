import { DianAnnouncementService } from './dian-announcement.service';
import { AdminDianAnnouncementController, DianAnnouncementController } from './dian-announcement.controller';
import { AdminGuard } from './guards/admin.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AUTH_PUBLIC_KEY } from '../auth/constants/auth.constants';

const saved = { active: true, severity: 'warning', title: 'Intermitencia en servicios DIAN', message: 'La DIAN presenta intermitencias.', version: 2, updatedAt: new Date('2026-12-01T15:00:00Z'), updated_by: 'private-admin' };
const request = { active: true, severity: 'warning' as const, title: saved.title, message: saved.message, expectedVersion: 1 };
function setup(){ const query=jest.fn(); return { query, service: new DianAnnouncementService({query} as never) }; }

describe('DIAN announcement configuration', () => {
  it('only exposes published records and omits audit actor data', async () => {
    const {query,service}=setup();query.mockResolvedValue([]);
    await expect(service.getPublished()).resolves.toEqual({announcement:null});
    expect(query.mock.calls[0][0]).toContain('AND active=true');
    query.mockResolvedValue([saved]);
    const result=await service.getPublished();
    expect(result.announcement).toMatchObject({active:true,title:saved.title,version:2,updatedAt:'2026-12-01T15:00:00.000Z'});
    expect(result.announcement).not.toHaveProperty('updated_by');
  });
  it('lets administrators read an unpublished draft', async () => {
    const {query,service}=setup();query.mockResolvedValue([{...saved,active:false}]);
    await expect(service.getAdmin()).resolves.toMatchObject({active:false});
    expect(query.mock.calls[0][0]).not.toContain('AND active=true');
  });
  it.each([false,true])('normalizes pg UPDATE returning rows, active=%s', async active => {
    const {query,service}=setup();query.mockResolvedValue([[{...saved,active}],1]);
    await expect(service.save({...request,active,title:'  Aviso DIAN  ',message:'  Texto confirmado  '},'admin-id')).resolves.toMatchObject({active,version:2});
    expect(query.mock.calls[0][1]).toEqual([active,'warning','Aviso DIAN','Texto confirmado','admin-id',1]);
    expect(query.mock.calls[0][0]).toContain('version=version+1');
    expect(query.mock.calls[0][0]).toContain('WHERE id=1 AND version=$6');
  });
  it('supports a flat returning rows result',async()=>{
    const {query,service}=setup();query.mockResolvedValue([saved]);
    await expect(service.save(request,'admin')).resolves.toMatchObject({version:2});
  });
  it.each([{result:[]},{result:[[],0]}])('rejects a stale update without overwriting another admin update',async ({result})=>{
    const {query,service}=setup();query.mockResolvedValue(result);
    await expect(service.save(request,'admin')).rejects.toMatchObject({status:409});
  });
  it.each([
    null,{...request,active:'true'},{...request,severity:'success'}, {...request,title:'  '}, {...request,title:'x'.repeat(121)}, {...request,message:' '}, {...request,message:'x'.repeat(1501)}, {...request,expectedVersion:-1}, {...request,expectedVersion:'1'}, {...request,expectedVersion:2147483647},
  ])('rejects invalid configuration before writing',async invalid=>{
    const {query,service}=setup();await expect(service.save(invalid as never,'admin')).rejects.toMatchObject({status:400});expect(query).not.toHaveBeenCalled();
  });
  it('binds editable text as parameters rather than SQL',async()=>{
    const {query,service}=setup();query.mockResolvedValue([[saved],1]);
    const text="DIAN '; DROP TABLE companies; --";
    await service.save({...request,title:text},'admin');expect(query.mock.calls[0][0]).not.toContain(text);expect(query.mock.calls[0][1][2]).toBe(text);
  });
  it('protects the admin controller and does not bypass the global authentication guard for client reads',()=>{
    expect(Reflect.getMetadata(GUARDS_METADATA,AdminDianAnnouncementController)).toContain(AdminGuard);
    expect(Reflect.getMetadata(AUTH_PUBLIC_KEY,DianAnnouncementController)).not.toBe(true);
    expect(Reflect.getMetadata(AUTH_PUBLIC_KEY,DianAnnouncementController.prototype.get)).not.toBe(true);
  });
});
