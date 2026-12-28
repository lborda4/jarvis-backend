import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { MekanoController, AdminMekanoController } from './mekano.controller';
import { MekanoImportService } from './mekano-import.service';
import { MekanoService } from './mekano.service';
import { AdminGuard } from '../admin/guards/admin.guard';
import { UsersRepository } from '../auth/repositories/users.repository';
import { UserRole } from '../auth/enums/user-role.enum';

const own = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
describe('Plantilla Mekano: límites HTTP', () => {
  let app: INestApplication;
  let admin = false;
  const importer = { start: jest.fn().mockResolvedValue({id: own}), jobs: jest.fn().mockResolvedValue([]), retry: jest.fn().mockResolvedValue({id: own}) };
  const service = {
    status: jest.fn().mockResolvedValue({ enabled: false }),
    saveSettings: jest.fn().mockResolvedValue({ saved: true }),
    adminCompanies: jest.fn().mockResolvedValue({ items: [] }),
    activate: jest.fn().mockResolvedValue({ active: true }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [MekanoController, AdminMekanoController],
      providers: [
        AdminGuard,
        { provide: MekanoImportService, useValue: importer },
        { provide: MekanoService, useValue: service },
        {
          provide: UsersRepository,
          useValue: {
            findById: async () => ({
              role: admin ? UserRole.ADMIN : UserRole.USER,
            }),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((req: { user?: unknown }, _res: unknown, next: () => void) => {
      req.user = {
        userId: own,
        companyId: own,
        email: 'test@example.invalid',
        role: UserRole.ADMIN,
      };
      next();
    });
    await app.init();
  });
  beforeEach(() => {
    admin = false;
    jest.clearAllMocks();
  });
  afterAll(async () => {
    await app.close();
  });
  it('uses the authenticated company for uploaded files, progress and retries', async () => {
    await request(app.getHttpServer()).post('/mekano/import').field('companyId', other).attach('file', Buffer.from('fixture'), 'dian.xlsx').expect(201);
    expect(importer.start).toHaveBeenCalledWith(own, expect.objectContaining({ originalname: 'dian.xlsx' }));
    await request(app.getHttpServer()).get('/mekano/imports?companyId='+other).expect(200);
    expect(importer.jobs).toHaveBeenCalledWith(own);
    await request(app.getHttpServer()).post('/mekano/imports/'+own+'/retry').send({companyId:other}).expect(201);
    expect(importer.retry).toHaveBeenCalledWith(own,own);
  });
  it('ignora la empresa de la consulta y usa la de la sesión', async () => {
    await request(app.getHttpServer())
      .get(`/mekano/status?companyId=${other}`)
      .expect(200);
    expect(service.status).toHaveBeenCalledWith(own);
  });
  it('no permite cambiar la empresa de escritura desde el cuerpo', async () => {
    await request(app.getHttpServer())
      .put('/mekano/settings')
      .send({ companyId: other, settings: {}, nextNumber: 1 })
      .expect(200);
    expect(service.saveSettings.mock.calls[0][0]).toBe(own);
  });
  it('un usuario no puede listar ni activar productos administrativos aunque su token declare admin', async () => {
    await request(app.getHttpServer())
      .get('/admin/mekano/companies')
      .expect(403);
    await request(app.getHttpServer())
      .put(`/admin/mekano/companies/${other}/access`)
      .send({ active: true })
      .expect(403);
    expect(service.activate).not.toHaveBeenCalled();
  });
  it('el administrador sí puede activar el producto para la empresa indicada', async () => {
    admin = true;
    await request(app.getHttpServer())
      .put(`/admin/mekano/companies/${other}/access`)
      .send({ active: true })
      .expect(200);
    expect(service.activate).toHaveBeenCalledWith(other, own, { active: true });
  });
});
