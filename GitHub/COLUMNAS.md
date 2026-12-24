# Columnas personalizadas · Contrato para OpenCode

Todas las rutas requieren `Authorization: Bearer <token>` de una cuenta activa. El servidor toma la cuenta del token. Una definición se sincroniza por su UUID de SQLite y cada valor se sincroniza dentro de la serie que lo contiene.

## Definiciones

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/columnas` | Columnas de la cuenta, incluidos los borrados, ordenadas por `orden` y UUID |
| GET | `/api/columnas/{id}` | Estado de la columna propia |
| PUT | `/api/columnas/{id}` | Crea o reemplaza la ficha con control de versión |
| DELETE | `/api/columnas/{id}?version=1` | Borrado lógico de la definición |

Ejemplo de PUT con el UUID de `columna_personalizada.id` en la ruta.

```json
{
  "version": 0,
  "ficha": { "nombre": "Descanso", "tipo": "NUMERO", "unidad": "s", "orden": 0 }
}
```

La respuesta `200` incluye `id`, `version`, `eliminada` y `ficha`. La primera versión es `1`. GET de detalle, GET de listado y DELETE usan el mismo formato para cada columna. `nombre` es obligatorio y admite 50 caracteres tras recortar los extremos. `tipo` es `NUMERO` o `TEXTO` y queda fijo cuando se crea la columna. `unidad` admite 20 caracteres o `null` y queda vacía si se omite. `orden` es obligatorio y admite enteros de 0 a 32767. Para elegir otro tipo, crea una definición con UUID nuevo.

Aplica altas y cambios por UUID y versión. Una repetición idéntica devuelve el estado confirmado con la misma versión. El borrado lógico es definitivo para el UUID y su reintento devuelve la marca confirmada. Conserva la ficha borrada localmente para poder mostrar los valores anteriores y ocúltala al elegir nuevas columnas. El detalle y el borrado de un UUID ajeno o inexistente devuelven `404`.

## Valores por serie

Usa `PUT /api/sesiones/{id}` con la versión de la sesión. Cada entrada de `ejercicios[].series[]` puede incluir `valoresColumnas`. Ejemplo del fragmento que va dentro de una serie.

```json
{
  "valoresColumnas": [
    { "columnaId": "017debba-d380-4fd3-8b78-58ac9da8fd0e", "valorNumero": 90 },
    { "columnaId": "ccbdb150-f640-4308-8d65-363b4b0766f6", "valorTexto": "3-1-1" }
  ]
}
```

La clave en SQLite es `(serie_id, columna_id)`. Usa exactamente un campo de valor por entrada. `valorNumero` es un número JSON entre `-99999999.99` y `99999999.99` con hasta dos decimales. `valorTexto` admite hasta 255 caracteres. Puedes omitir el otro campo o enviarlo como `null`. Una columna solo puede aparecer una vez por serie y debe pertenecer a la cuenta. Puedes enviar valores de una columna propia borrada para completar una carga pendiente o conservar datos históricos.

| `valoresColumnas` en el PUT | Efecto en la serie |
| --- | --- |
| Omitido o `null` | Conserva los valores guardados. Una serie nueva empieza vacía |
| `[]` | Borra todos los valores |
| Array con entradas | Reemplaza todos los valores. Para quitar uno, envía el resto |

Las respuestas de sesiones incluyen `valoresColumnas` en cada serie activa, también en el listado paginado. Siempre es un array, ordenado por UUID de columna. Un cambio solo en valores incrementa la versión de la sesión. El orden de las entradas y los ceros decimales de relleno no cambian el significado del envío. Si se borra lógicamente una serie y se restaura con el mismo UUID, omitir `valoresColumnas` conserva sus valores previos.

## Cola sin conexión

1. Sube las definiciones antes de las sesiones que las usan y descarga las definiciones antes de aplicar sesiones a SQLite. Aplica los borrados sin eliminar las fichas referenciadas por el historial.
2. Las colas se separan por cuenta. Usa la versión confirmada de la columna para su ficha y la de la sesión para sus series y valores. Si falla la conexión, conserva UUID, versión y contenido para reintentar. Confirma únicamente la revisión enviada.
3. `400` indica datos inválidos, como una columna ajena, un tipo incorrecto o un duplicado. Un fallo de validación descarta la escritura completa. `401` exige volver a iniciar sesión. Ante `409`, conserva el borrador, recupera el estado remoto y resuelve el conflicto antes de volver a enviar. Una copia de sesión dentro de la misma cuenta usa UUID nuevos para sesión, ejercicios y series, y conserva los UUID de las columnas.

Spring MVC y Jakarta Validation reciben los datos. Spring JDBC guarda los valores junto con la sesión en una sola transacción MySQL. Flyway V10 versiona las definiciones. La tabla `valor_columna` conserva su clave compuesta y usa la versión de la sesión para resolver conflictos.
