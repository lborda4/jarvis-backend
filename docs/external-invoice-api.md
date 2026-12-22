# Jarvis Invoice API v1

Consulta de facturas por CUFE para integraciones de servidor a servidor. No requiere entregar credenciales del servicio interno a los consumidores. No genera facturas ni modifica documentos o cupos de importación de Tu Token.

## Autenticación y autorización

- Cada integración recibe una API key de Jarvis, asociada a una sola empresa y con alcance fijo `invoices:read`.
- Solo administradores autenticados con el JWT de Jarvis pueden crear, listar o revocar claves. La empresa debe ser real y tener configurado el servicio de consulta.
- Se entregan 32 bytes aleatorios en formato `jrv_live_…`. La clave completa se devuelve **una sola vez** al crearla. La base guarda su hash SHA-256 y un prefijo identificador; listar claves nunca recupera el secreto.
- La API verifica en cada solicitud vencimiento, revocación, empresa, alcance y límites. Solo entrega facturas donde la empresa sea emisor o adquirente. No acepta otra empresa, credencial, URL o configuración en el cuerpo.
- Vencimiento predeterminado: 90 días; máximo: 365 días. Para rotar, crea una nueva clave, actualiza el cliente y revoca la anterior.
- Usa HTTPS y guarda la clave en el gestor de secretos del servidor consumidor. No la pongas en URLs, repositorios ni JavaScript del navegador. En producción la ruta rechaza conexiones que no se reconozcan como HTTPS; el proxy TLS debe enviar correctamente `X-Forwarded-Proto` y ser el único acceso al proceso Node.

## Crear la clave (administración)

Reemplaza el dominio y los valores entre `<…>`. Este JWT administrativo **no se entrega al tercero**.

```bash
curl --request POST 'https://<DOMINIO_BACKEND>/admin/companies/<COMPANY_ID>/invoice-api-keys' \
  --header 'Authorization: Bearer <JWT_ADMIN_JARVIS>' \
  --header 'Content-Type: application/json' \
  --data '{"name":"Integracion ERP cliente","requestsPerMinute":30,"dailyLimit":1000}'
```

La respuesta incluye `id`, `apiKey`, `keyPrefix`, `scope`, `requestsPerMinute`, `dailyLimit` y `expiresAt`. Guarda `apiKey` al recibirla. Se puede enviar `expiresAt` en ISO 8601 con zona horaria.

```bash
# Listar metadatos sin secretos
curl 'https://<DOMINIO_BACKEND>/admin/companies/<COMPANY_ID>/invoice-api-keys' \
  --header 'Authorization: Bearer <JWT_ADMIN_JARVIS>'

# Revocar el acceso para nuevas consultas
curl --request DELETE 'https://<DOMINIO_BACKEND>/admin/companies/<COMPANY_ID>/invoice-api-keys/<KEY_ID>' \
  --header 'Authorization: Bearer <JWT_ADMIN_JARVIS>'
```

## Consultar una factura (tercero)

### Demo sin API key

La ruta de demo usa la empresa Jarvis (NIT `902086460`) y su credencial configurada en el servidor. No requiere API key ni JWT. Solo permite facturas donde Jarvis sea emisor o adquirente y conserva el control global de concurrencia. No permite elegir otra empresa ni enviar credenciales en el cuerpo.

```bash
curl --request POST 'https://<DOMINIO_BACKEND>/api/v1/demo/invoices/lookup' \
  --header 'Content-Type: application/json' \
  --data '{"cufe":"<CUFE_DE_96_CARACTERES_HEXADECIMALES>"}'
```

Para probar en local usa `http://localhost:3000` como dominio (o el puerto configurado). En produccion requiere HTTPS. La demo esta habilitada salvo que se configure `INVOICE_API_DEMO_ENABLED=false`. Al activar el acceso del cliente, deshabilita la demo y usa la ruta con API key de su propia empresa.

### Consulta con API key

```bash
curl --request POST 'https://<DOMINIO_BACKEND>/api/v1/invoices/lookup' \
  --header 'X-API-Key: <API_KEY_JARVIS>' \
  --header 'Accept: application/json' \
  --header 'Content-Type: application/json' \
  --data '{"cufe":"<CUFE_DE_96_CARACTERES_HEXADECIMALES>"}'
```

HTTP 200:

```json
{
  "success": true,
  "data": {
    "cufe": "…",
    "invoiceNumber": "FE123",
    "prefix": "FE",
    "issueDate": "2026-12-21",
    "issuer": { "name": "Proveedor", "documentNumber": "900111222" },
    "buyer": { "name": "Cliente", "documentNumber": "900333444" },
    "currency": "COP",
    "items": [],
    "taxes": [],
    "withholdings": [],
    "subtotal": 100000,
    "iva": 19000,
    "total": 119000
  },
  "requestId": "…"
}
```

El ejemplo abrevia los campos de `data`. El servicio incluye productos, códigos, cantidades, precios, impuestos por tarifa y totales, descuentos, recargos, retenciones, datos de las partes, fechas, forma de pago y QR de consulta DIAN. Los campos no disponibles permanecen vacíos; no entrega el XML original. Devuelve `Cache-Control: no-store` y `X-Request-Id`.

## Límites y errores

### Descargar el XML original

```bash
curl --request POST 'https://jarvis-backend-y77r.onrender.com/api/v1/demo/invoices/xml' \
  --header 'Content-Type: application/json' \
  --data '{"cufe":"<CUFE_DE_96_CARACTERES_HEXADECIMALES>"}' \
  --output factura.xml
```

La ruta de demo no requiere clave y solo consulta facturas de Jarvis. Para clientes usa `POST /api/v1/invoices/xml` con `X-API-Key`. La respuesta exitosa es `application/xml` con `Content-Disposition: attachment`; los errores conservan el contrato JSON. Se validan el CUFE del XML y la pertenencia a la empresa antes de entregarlo. No se reconstruye ni se modifica el documento original, incluidos sus metadatos y firma. Comparte los limites de consulta y no emite ni registra facturas.

Por defecto cada clave permite 30 solicitudes/minuto, separadas por al menos 2 segundos, y 1.000 solicitudes/día. Administración puede configurar 1–60/minuto y 1–10.000/día. El cupo diario se restablece a las **00:00 UTC**. Los límites persisten en la base y se actualizan atómicamente entre instancias. Una solicitud autenticada consume cupo aunque el CUFE sea inválido, no esté autorizado o el servicio esté ocupado.

La consulta comparte el control global de concurrencia con las importaciones: una petición externa a la vez y hasta 200/minuto. Si está ocupado, devuelve 429 con `Retry-After`; no crea una espera ilimitada ni hace reintentos internos. El consumidor debe respetar esa cabecera y limitar sus propios reintentos (por ejemplo, a tres).

| HTTP | Código                               | Acción                                                              |
| ---- | ------------------------------------ | ------------------------------------------------------------------- |
| 400  | `INVALID_REQUEST` / `HTTPS_REQUIRED` | Corregir CUFE, cuerpo o transporte.                                 |
| 401  | `INVALID_API_KEY`                    | Revisar clave, vencimiento o revocación.                            |
| 404  | `INVOICE_NOT_FOUND`                  | No existe una factura disponible para esa empresa.                  |
| 422  | `UNSUPPORTED_DOCUMENT`               | El CUFE no corresponde a una factura de venta.                      |
| 429  | `RATE_LIMITED` / `SERVICE_BUSY`      | Esperar los segundos de `Retry-After`.                              |
| 502  | `INVOICE_QUERY_FAILED`               | Consulta fallida o respuesta incompleta. Reintento acotado.         |
| 503  | `SERVICE_UNAVAILABLE`                | Revisar configuración o esperar `Retry-After` cuando esté presente. |
| 500  | `INTERNAL_ERROR`                     | Reportar `requestId` a soporte.                                     |

Ejemplo de error:

```json
{
  "success": false,
  "error": {
    "code": "INVALID_API_KEY",
    "message": "La API key es inválida, está vencida o fue revocada."
  },
  "requestId": "…"
}
```

Los errores no incluyen credenciales, respuestas internas, nombres de servicios internos ni trazas. Se registra metadata operativa y último uso de cada clave. El identificador de solicitud permite correlacionar incidentes sin registrar el contenido de la factura en el registro de esta API.

## Despliegue y documentación

Desplegar el backend con la migración `1798800000000-ExternalInvoiceApiKeys`. La configuración existente ejecuta migraciones al arrancar cuando `DB_MIGRATIONS_RUN=true`. No se generan claves automáticamente ni se habilita ninguna empresa sin una acción del administrador.

La documentación exclusiva de esta API está en `/external-api/docs`, y el contrato OpenAPI en `/external-api/docs-json`. No contiene las rutas de administración ni la documentación de otras integraciones. HTTPS debe terminar en el proxy del despliegue, y se recomienda limitar solicitudes no autenticadas en el proxy/WAF antes de que lleguen a Node o a la base. CORS no reemplaza la autenticación: las claves están diseñadas para servidores, no para aplicaciones públicas en el navegador.

Referencia de diseño: [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html).
