// Source: PORTAFOLIO INICIAL.xlsx. Resumen C7:C11 as const; Recargas B8:C17 and B24:C37.
// The payroll price comes from the confirmed product row Resumen C9, not the narrative note.
export const JARVIS_PLAN_PRICES = {
  "jarvis_billing_initial_annual": 139900,
  "jarvis_billing_regular_annual": 139900,
  "jarvis_payroll_basic_annual": 129900,
  "jarvis_compliance_initial_annual": 225900,
  "jarvis_compliance_unlimited_annual": 720000
} as const;
export const JARVIS_DOCUMENT_PRICES = [[10,25000],[25,45000],[50,80000],[75,117000],[100,150000],[150,202500],[200,240000],[250,275000],[350,350000],[500,400000]] as const;
export const JARVIS_PAYROLL_PRICES = [[1,20000],[2,38000],[3,55000],[4,72000],[5,88000],[6,104000],[7,119000],[8,134000],[9,148000],[10,162000],[11,175000],[15,225000],[20,290000],[30,405000]] as const;
