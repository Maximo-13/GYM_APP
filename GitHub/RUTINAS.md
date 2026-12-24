# Rutinas · Contrato de sincronización para Gravity

El cliente llama a /api/rutinas con Authorization Bearer y el token de sesión. El propietario se toma del JWT. Las operaciones requieren una cuenta activa.

## Mapeo y ejemplo

SQLite y MySQL usan rutina y rutina_ejercicio con UUID de texto, orden desde cero, updated_at y deleted_at. SQLite guarda fechas ISO UTC y MySQL usa DATETIME(3). La versión del servidor evita comparar relojes. La migración V6 añade rutina.version. El cliente tendrá que guardar la última versión confirmada por cuenta y rutina, junto con los cambios locales pendientes.

PUT /api/rutinas/3e82c1bf-e406-43ce-96bd-ac1d7672b39f envía la plantilla completa. Usa version 0 al crear y la última recibida al editar.

```json
{
  "version": 0, "nombre": "Pierna A", "diaSemana": 1, "orden": 0,
  "ejercicios": [
    {"id":"aaec79dc-1851-4612-abc8-5ed9f9551483","ejercicioId":"d0e8f175-b9e6-5e60-92d2-90c779418b43","seriesObjetivo":3,"notas":null}
  ]
}
```

Respuesta 200 de creación y ejemplo del objeto que devuelve GET /api/rutinas/{id}.

```json
{
  "id":"3e82c1bf-e406-43ce-96bd-ac1d7672b39f","version":1,"eliminada":false,
  "nombre":"Pierna A","diaSemana":1,"orden":0,
  "ejercicios":[
    {"id":"aaec79dc-1851-4612-abc8-5ed9f9551483","ejercicioId":"d0e8f175-b9e6-5e60-92d2-90c779418b43","seriesObjetivo":3,"notas":null}
  ]
}
```

- diaSemana corresponde a dia_semana (1 lunes a 7 domingo, o null). orden pertenece a la rutina. Nombre obligatorio de hasta 100 caracteres.
- Cada fila tiene su propio UUID estable y ejercicioId corresponde a ejercicio_id del catálogo o un ejercicio propio. seriesObjetivo corresponde a series_objetivo (1 a 10 o null). Conservar los UUID al reordenar. El índice en la lista define el orden. La lista debe tener al menos un elemento. Omitir una fila la marca como eliminada.
- GET /api/rutinas devuelve un array completo de la cuenta, incluidos los borrados. GET individual devuelve 404 si la rutina no pertenece al usuario o no existe.
- DELETE /api/rutinas/{id}?version=1 devuelve 200 con eliminada true, versión incrementada y ejercicios vacíos. Se conservan las sesiones. El borrado es definitivo para ese UUID. Una rutina local nunca enviada se puede descartar localmente.

Sincroniza los [ejercicios propios](EJERCICIOS.md) antes de las plantillas que los referencian. Una plantilla puede conservar referencias a ejercicios propios borrados de la misma cuenta.

## Reconexión

1. Separar las plantillas pendientes por cuenta. Descargar el listado sin pisar cambios locales. Aplicar cada plantilla limpia en una transacción SQLite, marcando las filas ausentes como eliminadas. Los borrados se identifican por eliminada.
2. Enviar las pendientes con la versión de partida. Tras un fallo de red, repetir con los mismos UUID y contenido. Una escritura idéntica o un borrado ya aplicado devuelve el estado actual sin duplicar ni aumentar la versión. Confirmar solo el cambio enviado si el usuario siguió editando.
3. Ante 409 conservar el borrador, consultar el estado remoto y ofrecer elegir versión o guardar una copia con UUID nuevos. No reintentar a ciegas con la versión nueva. Un conflicto de identificadores tampoco permite acceder a datos de otra cuenta.
4. Ante 400 corregir los datos, ante 401 renovar la sesión iniciando sesión otra vez. Conservar la cola si se pierde la conexión. No enviar cambios de una cuenta con el token de otra.

El servidor admite un orden de rutina entre 0 y 32767, hasta 32768 filas y notas opcionales de hasta 16000 caracteres por fila.

El servidor usa Spring MVC, Jakarta Validation, Spring JDBC, transacciones MySQL y Flyway. La integración móvil y las pruebas entre dos instalaciones son tareas separadas.
