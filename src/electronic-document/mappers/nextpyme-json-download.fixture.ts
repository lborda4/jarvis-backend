import type { NextPymeInvoiceQueryResult } from '../../integration/jarvis/nextpyme/nextpyme-api.client';

// Provider response with anonymized parties and document identifiers.
export const DOWNLOAD_JSON: NextPymeInvoiceQueryResult = {
  "type_document_id": 1,
  "prefix": "TEST",
  "number": "123",
  "date": "2024-12-31",
  "time": "15:51:03-05:00",
  "resolution": "123456",
  "notes": "",
  "seller": {
    "identification_number": "900555111",
    "name": "Proveedor de prueba",
    "type_identification": "31",
    "address": "Calle de prueba",
    "municipality": {
      "name": "Ciudad",
      "department": {
        "name": "Departamento"
      }
    }
  },
  "customer": {
    "identification_number": "900123456",
    "name": "Empresa de prueba",
    "type_identification": "31"
  },
  "payment_form": {
    "payment_form_id": "1",
    "payment_method_id": "ZZZ",
    "payment_due_date": "2024-12-31",
    "duration_measure": 0
  },
  "legal_monetary_totals": {
    "line_extension_amount": "99268.92",
    "tax_exclusive_amount": "96268.92",
    "tax_inclusive_amount": "126000.00",
    "allowance_total_amount": "0.00",
    "charge_total_amount": "0.00",
    "payable_amount": "126000.00"
  },
  "tax_totals": [
    {
      "tax_code": "01",
      "tax_name": "IVA",
      "tax_amount": "16787.37",
      "percent": "19.00",
      "amount": "88354.63"
    },
    {
      "tax_code": "01",
      "tax_name": "IVA",
      "tax_amount": "395.71",
      "percent": "5.00",
      "amount": "7914.29"
    },
    {
      "tax_code": "ZZ",
      "tax_name": "ICLicores",
      "tax_amount": "4781.00",
      "percent": "0.00",
      "amount": "6.00"
    },
    {
      "tax_code": "ZZ",
      "tax_name": "ICLicores",
      "tax_amount": "845.00",
      "percent": "0.00",
      "amount": "1.00"
    },
    {
      "tax_code": "ZZ",
      "tax_name": "ICLicores",
      "tax_amount": "2232.00",
      "percent": "0.00",
      "amount": "1.00"
    },
    {
      "tax_code": "ZZ",
      "tax_name": "ICLicores",
      "tax_amount": "1690.00",
      "percent": "0.00",
      "amount": "1.00"
    }
  ],
  "invoice_lines": [
    {
      "invoiced_quantity": "1.00",
      "line_extension_amount": "3000.00",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [],
      "description": "BRETAÑA X600 ML X600ML",
      "code": "0124",
      "price_amount": "3000.00",
      "base_quantity": "1.00"
    },
    {
      "invoiced_quantity": "6.00",
      "line_extension_amount": "29595.82",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [
        {
          "tax_code": "01",
          "tax_name": "IVA",
          "tax_amount": "5623.20",
          "percent": "19.00",
          "amount": "29595.82"
        },
        {
          "tax_code": "ZZ",
          "tax_name": "ICLicores",
          "tax_amount": "4781.00",
          "percent": "0.00",
          "amount": "6.00"
        }
      ],
      "description": "CERVEZA AGUILA LATA X355ML X355ML",
      "code": "0145",
      "price_amount": "4932.636",
      "base_quantity": "6.00"
    },
    {
      "invoiced_quantity": "1.00",
      "line_extension_amount": "6012.60",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [
        {
          "tax_code": "01",
          "tax_name": "IVA",
          "tax_amount": "1142.39",
          "percent": "19.00",
          "amount": "6012.60"
        },
        {
          "tax_code": "ZZ",
          "tax_name": "ICLicores",
          "tax_amount": "845.00",
          "percent": "0.00",
          "amount": "1.00"
        }
      ],
      "description": "CERVEZA AGUILA LIGH LATA X 330ML LATA X 330ML",
      "code": "1326",
      "price_amount": "6012.605",
      "base_quantity": "1.00"
    },
    {
      "invoiced_quantity": "1.00",
      "line_extension_amount": "14931.09",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [
        {
          "tax_code": "01",
          "tax_name": "IVA",
          "tax_amount": "2836.91",
          "percent": "19.00",
          "amount": "14931.09"
        },
        {
          "tax_code": "ZZ",
          "tax_name": "ICLicores",
          "tax_amount": "2232.00",
          "percent": "0.00",
          "amount": "1.00"
        }
      ],
      "description": "CERVEZA POKER LATA X330ML X330ML",
      "code": "1325",
      "price_amount": "14931.092",
      "base_quantity": "1.00"
    },
    {
      "invoiced_quantity": "12.00",
      "line_extension_amount": "14285.71",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [
        {
          "tax_code": "01",
          "tax_name": "IVA",
          "tax_amount": "2714.28",
          "percent": "19.00",
          "amount": "14285.71"
        }
      ],
      "description": "HYDRATADE POOL X500ML X500ML",
      "code": "1642",
      "price_amount": "1190.476",
      "base_quantity": "12.00"
    },
    {
      "invoiced_quantity": "24.00",
      "line_extension_amount": "23529.41",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [
        {
          "tax_code": "01",
          "tax_name": "IVA",
          "tax_amount": "4470.59",
          "percent": "19.00",
          "amount": "23529.41"
        }
      ],
      "description": "SODA CARBONATADA POOL X400ML X400ML",
      "code": "1864",
      "price_amount": "980.392",
      "base_quantity": "24.00"
    },
    {
      "invoiced_quantity": "1.00",
      "line_extension_amount": "7914.29",
      "free_of_charge_indicator": false,
      "allowance_charges": [],
      "tax_totals": [
        {
          "tax_code": "01",
          "tax_name": "IVA",
          "tax_amount": "395.71",
          "percent": "5.00",
          "amount": "7914.29"
        },
        {
          "tax_code": "ZZ",
          "tax_name": "ICLicores",
          "tax_amount": "1690.00",
          "percent": "0.00",
          "amount": "1.00"
        }
      ],
      "description": "VODKA SMIRNOFF  LATA * 250 ML 250 ML",
      "code": "0570",
      "price_amount": "7914.286",
      "base_quantity": "1.00"
    }
  ]
};
