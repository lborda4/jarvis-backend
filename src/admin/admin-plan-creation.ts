import { planCommissionValues } from '../plan/plan-commission';
import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { validateJarvisModules } from '../company/jarvis-modules';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { ElectronicDocumentType } from '../electronic-document/enums/electronic-document-type.enum';
import type { Plan } from '../plan/entities/plan.entity';
import type { CreateAdminPlanRequestDto } from './dto/admin-plan.dto';

function quota(value: unknown, label: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2147483647)
    throw new BadRequestException(label + ': indica un entero positivo o null para ilimitado.');
  return value;
}
export function createAdminPlanValues(request: CreateAdminPlanRequestDto): Partial<Plan> {
  if (typeof request?.name !== 'string' || !request.name.trim() || request.name.trim().length > 255)
    throw new BadRequestException('Indica un nombre de hasta 255 caracteres.');
  if (!['JARVIS', 'SIIGO', 'PURCHASE_DOWNLOADS'].includes(request.product)) throw new BadRequestException('Selecciona un producto válido.');
  const price = request.salePriceCop;
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > 999999999999.99 || Math.abs(Math.round(price * 100) / 100 - price) > 0.0000001)
    throw new BadRequestException('Indica un precio válido en COP con máximo dos decimales.');
  if (!request.commissionClass) throw new BadRequestException('Selecciona una comisión.');
  const commission = planCommissionValues(request.commissionClass, request.commissionPercentage);
  const jarvis = request.product === 'JARVIS', token = request.product === 'PURCHASE_DOWNLOADS';
  const values: Partial<Plan> = { name: request.name.trim(), provider: jarvis ? IntegrationProvider.JARVIS : IntegrationProvider.SIIGO,
    code: (token ? 'PURCHASE_DOWNLOADS_CUSTOM_' : request.product + '_CUSTOM_') + randomUUID().replace(/-/g, ''),
    documentLimit: quota(request.documentLimit, 'Documentos incluidos'), salePriceCop: price.toFixed(2), ...commission,
    commercialTerms: null, includedDocumentTypes: [], active: true };
  if (jarvis) {
    const terms = request.jarvis;
    if (!terms || typeof terms !== 'object' || Array.isArray(terms)) throw new BadRequestException('Configura los términos del plan Jarvis.');
    const modules = validateJarvisModules(terms.modules), billing = modules.includes('BILLING'), payroll = modules.includes('PAYROLL');
    if (!Number.isInteger(terms.billingMonths) || terms.billingMonths < 1 || terms.billingMonths > 1200) throw new BadRequestException('Indica una periodicidad de entre 1 y 1200 meses.');
    if (typeof terms.includesDigitalCertificate !== 'boolean' || typeof terms.includesRadian !== 'boolean') throw new BadRequestException('Indica los servicios incluidos en el plan.');
    const employeeLimit = quota(terms.employeeLimit, 'Empleados incluidos');
    if (!billing && (values.documentLimit !== null || terms.includesRadian)) throw new BadRequestException('Los documentos y Radian requieren el módulo de Facturación.');
    if (!payroll && employeeLimit !== null) throw new BadRequestException('El cupo de empleados requiere el módulo de Nómina.');
    values.commercialTerms = { priceCop: price, modules, billingMonths: terms.billingMonths, employeeLimit,
      includesDigitalCertificate: terms.includesDigitalCertificate, includesRadian: terms.includesRadian };
  } else {
    if (request.jarvis != null) throw new BadRequestException('Los términos Jarvis solo aplican a los planes Jarvis.');
    const allowed = Object.values(ElectronicDocumentType);
    if (token) values.includedDocumentTypes = [ElectronicDocumentType.PURCHASE_INVOICE];
    else {
      if (!Array.isArray(request.includedDocumentTypes) || !request.includedDocumentTypes.length || request.includedDocumentTypes.some(type => !allowed.includes(type)))
        throw new BadRequestException('Selecciona al menos un tipo de documento válido de Siigo.');
      values.includedDocumentTypes = [...new Set(request.includedDocumentTypes)];
    }
  }
  return values;
}
