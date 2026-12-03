// Prices and examples transcribed from the supplied workbook; no spreadsheet instructions are executed.
export const jeniusWorkbook = {
  "source": "JARVIS Calculadora de comisiones.xlsx",
  "sheet": "Comisiones",
  "rates": {
    "BASIC": {
      "initial": 0.1,
      "renewal": 0.05
    },
    "PLUS": {
      "initial": 0.15,
      "renewal": 0.075
    },
    "PRO": {
      "initial": 0.2,
      "renewal": 0.1
    }
  },
  "products": [
    {
      "row": 9,
      "class": "BASIC",
      "name": "Facturación electrónica",
      "priceCop": 139900
    },
    {
      "row": 10,
      "class": "PLUS",
      "name": "Recarga 10",
      "priceCop": 25000
    },
    {
      "row": 11,
      "class": "PLUS",
      "name": "Recarga 25",
      "priceCop": 45000
    },
    {
      "row": 12,
      "class": "PLUS",
      "name": "Recarga 50",
      "priceCop": 80000
    },
    {
      "row": 13,
      "class": "PLUS",
      "name": "Recarga 100",
      "priceCop": 150000
    },
    {
      "row": 14,
      "class": "PRO",
      "name": "Recarga 250",
      "priceCop": 300000
    },
    {
      "row": 15,
      "class": "PRO",
      "name": "Recarga 500",
      "priceCop": 480000
    },
    {
      "row": 16,
      "class": "BASIC",
      "name": "Nómina electrónica",
      "priceCop": 129900
    },
    {
      "row": 17,
      "class": "PLUS",
      "name": "Recarga 1 empleado",
      "priceCop": 20000
    },
    {
      "row": 18,
      "class": "PLUS",
      "name": "Recarga 2 empleados",
      "priceCop": 38000
    },
    {
      "row": 19,
      "class": "PLUS",
      "name": "Recarga 3 empleados",
      "priceCop": 55000
    },
    {
      "row": 20,
      "class": "PLUS",
      "name": "Recarga 4 empleados",
      "priceCop": 72000
    },
    {
      "row": 21,
      "class": "PLUS",
      "name": "Recarga 5 empleados",
      "priceCop": 88000
    },
    {
      "row": 22,
      "class": "PLUS",
      "name": "Recarga 6 empleados",
      "priceCop": 104000
    },
    {
      "row": 23,
      "class": "PLUS",
      "name": "Recarga 7 empleados",
      "priceCop": 119000
    },
    {
      "row": 24,
      "class": "PLUS",
      "name": "Recarga 8 empleados",
      "priceCop": 134000
    },
    {
      "row": 25,
      "class": "PLUS",
      "name": "Recarga 9 empleados",
      "priceCop": 148000
    },
    {
      "row": 26,
      "class": "PLUS",
      "name": "Recarga 10 empleados",
      "priceCop": 162000
    },
    {
      "row": 27,
      "class": "PRO",
      "name": "Recarga 11 empleados",
      "priceCop": 175000
    },
    {
      "row": 28,
      "class": "PRO",
      "name": "Recarga 15 empleados",
      "priceCop": 225000
    },
    {
      "row": 29,
      "class": "PRO",
      "name": "Recarga 20 empleados",
      "priceCop": 290000
    },
    {
      "row": 30,
      "class": "PRO",
      "name": "Recarga 30 empleados",
      "priceCop": 405000
    },
    {
      "row": 31,
      "class": "PRO",
      "name": "Combo facturacion y nomina",
      "priceCop": 225900
    },
    {
      "row": 32,
      "class": "PRO",
      "name": "Nómina y facturacion ilimitada",
      "priceCop": 720000
    },
    {
      "row": 33,
      "class": "PLUS",
      "name": "Causación automática",
      "priceCop": 400000
    }
  ],
  "example": {
    "expectedCommissionCop": 1454200,
    "rows": [
      {
        "name": "Facturación electrónica",
        "priceCop": 139900,
        "quantity": 40,
        "class": "BASIC"
      },
      {
        "name": "Recarga 25",
        "priceCop": 45000,
        "quantity": 1,
        "class": "PLUS"
      },
      {
        "name": "Recarga 50",
        "priceCop": 80000,
        "quantity": 1,
        "class": "PLUS"
      },
      {
        "name": "Recarga 250",
        "priceCop": 300000,
        "quantity": 1,
        "class": "PRO"
      },
      {
        "name": "Nómina electrónica",
        "priceCop": 129900,
        "quantity": 10,
        "class": "BASIC"
      },
      {
        "name": "Recarga 3 empleados",
        "priceCop": 55000,
        "quantity": 1,
        "class": "PLUS"
      },
      {
        "name": "Combo facturacion y nomina",
        "priceCop": 225900,
        "quantity": 15,
        "class": "PRO"
      }
    ]
  }
} as const;
