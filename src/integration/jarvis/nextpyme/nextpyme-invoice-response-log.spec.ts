import { invoiceResponseForLog } from './nextpyme-invoice-response-log';

describe('resumen de respuesta de factura de venta', () => {
  const selected = {
    success: true,
    message: 'AttachedDocument #FVJ13 generada con éxito',
    send_email_success: false,
    send_email_date_time: null,
    ResponseDian: {
      Envelope: {
        Header: {
          Action: {
            _attributes: { mustUnderstand: '1' },
            _value: 'SendBillSyncResponse',
          },
          Security: {
            _attributes: { mustUnderstand: '1' },
            Timestamp: {
              _attributes: { Id: '_0' },
              Created: '2026-12-14T21:51:44.158Z',
              Expires: '2026-12-14T21:56:44.158Z',
            },
          },
        },
        Body: {
          SendBillSyncResponse: {
            SendBillSyncResult: {
              ErrorMessage: { string: ['Regla: RUT01, Notificación del RUT.'] },
              IsValid: 'true',
              StatusCode: '00',
              StatusDescription: 'Procesado Correctamente.',
              StatusMessage:
                'La Factura electrónica FVJ13, ha sido autorizada.',
            },
          },
        },
      },
    },
  };

  it('conserva los campos pedidos, incluyendo false, null y las notificaciones de DIAN', () => {
    expect(invoiceResponseForLog(selected)).toEqual(selected);
  });

  it('excluye XML, base64, archivos y datos adicionales en cualquier nivel sin modificar la respuesta', () => {
    const response = structuredClone(selected) as Record<string, any>;
    response.xml = 'XML_PRIVATE';
    response.pdf = 'PDF_BASE64_PRIVATE';
    response.customer = { name: 'CUSTOMER_PRIVATE' };
    response.ResponseDian.Envelope.Header.Security.BinarySecurityToken =
      'SECURITY_PRIVATE';
    response.ResponseDian.Envelope.Body.SendBillSyncResponse.SendBillSyncResult.XmlBytesBase64 =
      'XML_BASE64_PRIVATE';
    response.ResponseDian.Envelope.Body.SendBillSyncResponse.SendBillSyncResult.ErrorMessage.extra =
      'EXTRA_PRIVATE';
    const before = structuredClone(response);
    expect(invoiceResponseForLog(response)).toEqual(selected);
    expect(JSON.stringify(invoiceResponseForLog(response))).not.toContain(
      'PRIVATE',
    );
    expect(response).toEqual(before);
  });

  it('admite la validación directa y normaliza IsValid sin incluir campos desconocidos', () => {
    expect(
      invoiceResponseForLog({
        success: false,
        ResponseDian: {
          isValid: false,
          StatusCode: '99',
          XmlBase64: 'PRIVATE',
        },
      }),
    ).toEqual({
      success: false,
      ResponseDian: { IsValid: false, StatusCode: '99' },
    });
  });

  it('no copia objetos arbitrarios que aparezcan dentro de un campo escalar', () => {
    expect(
      invoiceResponseForLog({
        message: { xml: 'PRIVATE' },
        success: true,
        unknown: 'PRIVATE',
      }),
    ).toEqual({ success: true });
  });

  it.each([undefined, null, 'RAW_RESPONSE_PRIVATE', []])(
    'omite respuestas sin estructura conocida: %j',
    (response) => {
      expect(invoiceResponseForLog(response)).toEqual({});
    },
  );

  it('oculta el token si el proveedor lo repite en un mensaje seleccionado', () => {
    expect(
      invoiceResponseForLog(
        { success: false, message: 'Error private-token' },
        ' private-token ',
      ),
    ).toEqual({ success: false, message: 'Error [REDACTED]' });
  });
});
