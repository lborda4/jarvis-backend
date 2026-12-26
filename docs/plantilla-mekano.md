# Plantilla Mekano

Producto adicional de Jarvis: **COP 105.000 por año y empresa** (`MEKANO_TEMPLATE`).

## Activación y uso

1. Aplicar la migración `1798900000000-AddMekanoTemplate` mediante el despliegue normal del backend. No requiere reemplazar planes, integraciones ni cupos existentes.
2. En **Administración → Plantilla Mekano**, verificar el pago y activar el producto para la empresa. La renovación agrega un año al vencimiento vigente; si ya venció, comienza en el momento de la renovación. Reactivar una compra todavía vigente conserva su vencimiento. Las operaciones administrativas quedan registradas y usan un identificador para evitar renovaciones duplicadas por reintentos.
3. El cliente entra en **Plantilla Mekano** (`/plantilla-mekano`). Los documentos se obtienen del almacenamiento de **Tu token** de la misma empresa; este producto no incluye ni consume nuevas consultas a NextPyme.
4. Confirmar los parámetros con el contador, ingresar el próximo consecutivo disponible y configurar las referencias de mercancía por combinación de impuestos. Hay reglas independientes para compras/documentos soporte y ventas. Los códigos iniciales son ejemplos y no habilitan la exportación hasta guardar la configuración.
5. Agregar las cuentas de gastos: código, nombre y referencia existente en Mekano. Se pueden editar o desactivar. Agregar una cuenta no crea registros en Mekano.
6. Clasificar los terceros nuevos como mercancía o gasto; un gasto requiere una cuenta activa. Las reglas se guardan por empresa e identificación. Una corrección individual no cambia la regla del tercero y se puede restablecer.
7. Seleccionar documentos, revisar los pendientes y descargar el Excel. La revisión se repite en el servidor al exportar. Un pendiente bloquea el lote completo y no consume números.

## Archivo y controles

- La hoja `PLANTILLA` respeta las columnas A:AH del archivo aportado, los encabezados en la fila 7, las fechas separadas en día/mes/año y los datos desde la fila 11.
- Agrupa las líneas por referencia y combinación de impuestos. Usa cantidad 1 por grupo y conserva la base y los impuestos en la hoja `CONTROL` con la factura original y el CUFE/CUDE.
- Los importes parten de `LineExtensionAmount` y los impuestos por línea. Los descuentos y recargos generales se distribuyen en los grupos una sola vez; las columnas de descuento del Excel quedan en cero para evitar duplicación.
- `UNITARIO` puede incluir impuestos o contener la base neta, según el parámetro confirmado por el contador. Las retenciones requieren confirmación explícita de su cálculo/revisión en Mekano. No se generan asientos adicionales por retenciones.
- Emisión, fechas, propiedad, cuentas activas, referencias, moneda COP y conciliación se validan antes de exportar. Moneda extranjera, impuestos incompletos, tipos desconocidos y totales inconsistentes quedan pendientes.
- Los documentos antiguos que no guardaron el tipo deben confirmarlo en una corrección individual. Las nuevas descargas conservan el tipo informado por NextPyme o el XML.
- La numeración se reserva bajo una transacción y un bloqueo por empresa. Una reexportación conserva el número del documento. Esto **no confirma su carga en Mekano ni hace idempotente la importación externa**; el usuario debe evitar cargarlo dos veces.
- Las columnas SQL COMPROBANTES y SQL MOVIMIENTO se entregan como texto oculto, con literales escapados; pueden mostrarse en Excel si el procedimiento validado por el contador las necesita. Jarvis no ejecuta SQL en Mekano. SQL CENTROS y SQL BODEGAS quedan vacías para que el archivo no cree ni modifique esos catálogos.
- Los documentos soporte generan entradas; las notas crédito invierten el movimiento respecto de la operación original. Los tipos de nota deben configurarse explícitamente.
- La exportación admite hasta 1.000 documentos seleccionados por archivo. El historial muestra las últimas 50 generaciones.

## API

Las rutas del cliente obtienen siempre la empresa desde la sesión autenticada; no aceptan una empresa arbitraria en el cuerpo.

| Método y ruta | Uso |
| --- | --- |
| `GET /mekano/status` | Precio, vigencia y disponibilidad |
| `GET /mekano/configuration` | Parámetros, cuentas y terceros de la empresa |
| `PUT /mekano/settings` | Confirmar parámetros y numeración |
| `PUT /mekano/accounts` | Agregar, editar o desactivar una cuenta |
| `PUT /mekano/parties` | Guardar la clasificación de un tercero |
| `PUT /mekano/documents/:id/classification` | Corregir un documento o restaurar su regla |
| `GET /mekano/documents` | Buscar por texto y fechas; paginación de 20 |
| `POST /mekano/preview` | Revisar IDs seleccionados |
| `POST /mekano/export` | Generar el XLSX |
| `GET /mekano/history` | Historial de exportaciones |
| `GET /admin/mekano/companies` | Catálogo del producto y vigencias; solo administrador |
| `PUT /admin/mekano/companies/:id/access` | Activar, renovar o desactivar; solo administrador |

## Validación y despliegue

Las pruebas cubren clasificación, múltiples tarifas, cuentas inactivas, descuentos, notas, aislamiento entre empresas, vencimiento anual, reintentos de renovación, numeración estable y lectura del XLSX generado. También se verifican las pruebas existentes de descargas y navegación.

La revisión visual utiliza datos ficticios. La carga real en Mekano debe probarse con el contador: los códigos, sus impuestos asociados y el procedimiento de importación dependen de la configuración del cliente. El despliegue y la migración a la base real se realizan por separado; este desarrollo no activa productos ni cobra a ninguna empresa automáticamente.
