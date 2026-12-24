# Sincronización de sesiones y series para OpenCode

## C3 · Contrato

Todas las rutas requieren Authorization Bearer con el JWT. El usuario se obtiene de la sesión autenticada. Cada respuesta representa la sesión con su cabecera, ejercicios y series.

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | /api/sesiones | Listado completo de la cuenta, incluidos borrados |
| GET | /api/sesiones?limite=50 | Primera página de la cuenta, incluidos borrados |
| GET | /api/sesiones/{uuid} | Recuperar una sesión completa |
| PUT | /api/sesiones/{uuid} | Crear o reemplazar el entrenamiento completo |
| DELETE | /api/sesiones/{uuid}?version=1 | Borrado lógico y respuesta con la nueva versión |

Ejemplo del cuerpo PUT. Los UUID del ejemplo deben sustituirse por los generados en SQLite.

```json
{
  "version": 0,
  "rutinaId": null,
  "inicio": "2026-12-23T12:00:00.000Z",
  "fin": null,
  "energia": null,
  "estres": null,
  "alimentacion": null,
  "notas": null,
  "ejercicios": [{
    "id": "970deff1-2321-458a-85e1-9c29aa2ba163",
    "ejercicioId": "d0e8f175-b9e6-5e60-92d2-90c779418b43",
    "notas": null,
    "series": [{
      "id": "4b228a2f-cb4b-4bdc-ac1d-1d973c17e064",
      "numero": 1,
      "pesoKg": 20.5,
      "repeticiones": 10,
      "rir": 2,
      "completada": true,
      "notas": null
    }]
  }]
}
```

Respuesta 200 con la estructura `{ "id": "...", "eliminada": false, "datos": { ... } }`. datos contiene el mismo formato del PUT con la versión confirmada. La primera versión es 1. Para actualizar usa esa versión. Las listas de ejercicios y series admiten estar vacías para conservar sesiones que acaban de empezar.

## Mapeo local y validación

- rutinaId corresponde a rutina_id. null indica sesión libre. Sincronizar primero la rutina si existe. Se admite una rutina propia borrada, para recuperar entrenamientos históricos.
- inicio y fin son instantes ISO 8601 con precisión máxima de milisegundos. fin null indica una sesión en curso. El servidor guarda el instante en UTC en DATETIME(3).
- energia, estres y alimentacion admiten null o enteros de 1 a 5.
- El índice del ejercicio establece orden. ejercicioId corresponde a ejercicio_id. Se conservan UUID de sesion_ejercicio y serie.
- Las series se envían ordenadas con numero consecutivo desde 1, hasta 127. pesoKg admite null o 0 a 9999.99 con dos decimales. repeticiones admite null o 0 a 32767. rir admite null o 0 a 10. Se guardan también las series incompletas.
- notas admite null o texto de hasta 16000 caracteres. Las colecciones admiten hasta 32768 ejercicios por sesión. Estos límites siguen las capacidades de las columnas actuales.
- Eliminar una fila de la lista del PUT aplica borrado lógico. Reincorporar la misma fila dentro del mismo padre la restaura. Los UUID pertenecientes a otra sesión nunca se reasignan.

Sincroniza los [ejercicios propios](EJERCICIOS.md) antes de las sesiones que los referencian. Se conservan las referencias a ejercicios propios borrados de la misma cuenta.

Cada serie admite `valoresColumnas` para las [columnas personalizadas](COLUMNAS.md). En un PUT, omitir ese campo o enviarlo como `null` conserva los valores existentes. Un array reemplaza los valores y `[]` los borra. Los valores viajan en la misma versión y transacción que la sesión.

## Reconexión y conflictos

Mantener una cola por cuenta y sesión, junto a la última versión confirmada. Capturar una copia del entrenamiento al enviarlo y confirmar solamente esa revisión local. Un fallo de red se reintenta con los mismos UUID, versión y contenido. Un reintento idéntico devuelve el estado confirmado sin duplicar filas ni aumentar la versión.

Una respuesta 409 indica un conflicto de versión o identificador. Conservar el borrador local, consultar la sesión del servidor y ofrecer elegir contenido o guardar una copia con UUID nuevos para la sesión, sus ejercicios y sus series. Evitar sobrescribir automáticamente una versión remota más reciente.

Un 400 señala datos inválidos. Un 401 requiere volver a iniciar sesión. Un 404 indica que la sesión no existe en esa cuenta. GET incluye las sesiones borradas para propagarlas a SQLite. El borrado de sesión es definitivo para su UUID. Repetir DELETE devuelve el borrado confirmado.

## C4 y C5 · Servidor

Spring MVC y Jakarta Validation reciben y validan los datos. Spring JDBC guarda cabecera, ejercicios y series en una transacción MySQL. La migración Flyway V7 agrega sesion.version. Las escrituras se serializan por cuenta y verifican la versión antes de modificar el entrenamiento. Se conservan las tablas y UUID existentes.

GET devuelve datos necesarios para reconstruir el historial local y recalcular la comparativa existente. La sincronización móvil, las gráficas y la comprobación entre instalaciones corresponden a la integración de OpenCode.

## C7 · Paginación del historial

Solicita `GET /api/sesiones?limite=50` para la primera página. `limite` admite enteros de 1 a 100. La respuesta contiene `sesiones`, un array con la misma estructura que el listado completo, y `siguienteCursor`, un texto o `null` si terminó el recorrido. Envía ese texto tal cual como parámetro `cursor`, codificado para URL. Si solo envías `cursor`, el servidor usa un límite de 50. Un límite o cursor inválido devuelve 400. Sin ambos parámetros, la ruta sigue devolviendo el array completo.

El orden es `inicio` descendente y UUID ascendente para desempatar. Aplica cada página por UUID y versión, incluidas las marcas de borrado. Cada petición lee el estado actual. Si otra instalación escribe mientras se descarga el historial, un alta o una edición de `inicio` puede mover una sesión fuera del tramo pendiente o hacer que vuelva a aparecer. Un nuevo recorrido desde la primera página vuelve a leer el estado actualizado.

Spring JDBC carga las cabeceras de la página y recupera sus ejercicios y series en bloque. Flyway V8 añade el índice MySQL que sigue el orden del recorrido por cuenta.

## C6 · Verificación

Maven ejecutó 26 pruebas aprobadas contra MySQL de Wamp, incluidas seis nuevas de sesiones. Cubren reintentos idénticos, actualización con versión, recuperación, separación de cuentas, conflictos, borrado y restauración de filas, validación y sesiones finalizadas de rutinas borradas. La prueba de colisión de UUID usa peticiones independientes y comprueba que la cabecera nueva se revierte con la transacción. Sus datos de prueba se limpian al finalizar.
