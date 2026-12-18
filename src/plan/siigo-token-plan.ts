import { IntegrationProvider } from '../integration/enums/integration-provider.enum';

export const SIIGO_TOKEN_PLAN_CODE = 'PURCHASE_DOWNLOADS';
export function isSiigoTokenPlan(plan?: { provider?: string; code?: string } | null): boolean {
  return plan?.provider === IntegrationProvider.SIIGO && (plan.code === SIIGO_TOKEN_PLAN_CODE || Boolean(plan.code?.startsWith(SIIGO_TOKEN_PLAN_CODE + '_')));
}
