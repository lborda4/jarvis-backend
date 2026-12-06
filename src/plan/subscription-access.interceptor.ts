import { CallHandler, ExecutionContext, ForbiddenException, Injectable, NestInterceptor } from '@nestjs/common';
import { IntegrationsRepository } from '../integration/repositories/integrations.repository';
import { IntegrationProvider } from '../integration/enums/integration-provider.enum';
import { isSiigoTokenPlan } from './siigo-token-plan';
import { isSubscriptionMutation, subscriptionAccess } from './subscription-access';

@Injectable()
export class SubscriptionAccessInterceptor implements NestInterceptor {
  constructor(private readonly integrations: IntegrationsRepository) {}
  async intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest();
    if (!request.user?.companyId) return next.handle();
    const path: string = request.originalUrl ?? request.url;
    if (/^\/integrations\/siigo(?:\/|$)/.test(path)) {
      const providers = await this.integrations.findActiveProvidersByCompanyId(request.user.companyId);
      if (providers.some(item => item.provider === IntegrationProvider.SIIGO && isSiigoTokenPlan({ provider: item.provider, code: item.plan?.code })))
        throw new ForbiddenException('Tu token permite descargar compras. No incluye causación ni envío a Siigo.');
    }
    if (!isSubscriptionMutation(request.method, path)) return next.handle();
    const rows = await this.integrations.findForSubscriptionAccess(request.user.companyId);
    const explicitProvider = path.startsWith('/integrations/siigo') ? IntegrationProvider.SIIGO
      : path.startsWith('/integrations/jarvis') || path.startsWith('/payroll') ? IntegrationProvider.JARVIS : null;
    const integration = explicitProvider ? rows.find(item => item.provider === explicitProvider)
      : rows.find(item => item.provider === IntegrationProvider.SIIGO) ?? rows.find(item => item.provider === IntegrationProvider.JARVIS);
    if (integration && !subscriptionAccess(integration).canWrite) {
      throw new ForbiddenException(integration.provider === IntegrationProvider.SIIGO
        ? 'La suscripción SIIGO está vencida o inactiva. Solo puedes consultar documentos; no puedes importar ni realizar cambios.'
        : 'La suscripción Jarvis está vencida o inactiva. Puedes consultar documentos, pero no enviar ni realizar cambios.');
    }
    return next.handle();
  }
}
