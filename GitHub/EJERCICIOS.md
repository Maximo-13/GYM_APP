# Ejercicios propios · Contrato para OpenCode

Todas las rutas requieren `Authorization: Bearer <token>` de una cuenta activa. El servidor toma el propietario de la sesión. El catálogo global sigue disponible en el archivo local de la app. Esta API solo sincroniza los ejercicios que pertenecen a la cuenta.

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/ejercicios/propios` | Array de ejercicios propios, incluidos los borrados, ordenado por UUID |
| GET | `/api/ejercicios/propios/{id}` | Estado de un ejercicio propio, incluido un borrado |
| PUT | `/api/ejercicios/propios/{id}` | Crea o reemplaza la ficha completa |
| DELETE | `/api/ejercicios/propios/{id}?version=1` | Marca el ejercicio como borrado y devuelve su estado |

Ejemplo de `PUT /api/ejercicios/propios/aaec79dc-1851-4612-abc8-5ed9f9551483` con el UUID generado en SQLite. El primer envío usa `version: 0`.

```json
{
  "version": 0,
  "ficha": {
    "nombre": "Remo con banda",
    "musculoId": null,
    "patronArticularId": null,
    "enfasis": null,
    "equipo": "Banda",
    "notas": null
  }
}
```

Respuesta `200` de creación. El detalle, cada elemento del listado y la respuesta de borrado usan la misma estructura.

```json
{
  "id": "aaec79dc-1851-4612-abc8-5ed9f9551483",
  "version": 1,
  "eliminado": false,
  "ficha": {
    "nombre": "Remo con banda",
    "musculoId": null,
    "patronArticularId": null,
    "enfasis": null,
    "equipo": "Banda",
    "notas": null
  }
}
```

## Mapeo a SQLite

| Campo | Columna y validación |
| --- | --- |
| `id` | `ejercicio.id`, UUID estable |
| `nombre` | `nombre`, obligatorio, hasta 150 caracteres tras recortar los extremos |
| `musculoId` | `musculo_id`, UUID del catálogo o `null` |
| `patronArticularId` | `patron_articular_id`, UUID del catálogo o `null` |
| `enfasis` | `enfasis`, `ESTIRADO`, `ACORTADO`, `NEUTRO` o `null` |
| `equipo` | `equipo`, hasta 50 caracteres o `null` |
| `notas` | `notas`, hasta 16 000 caracteres o `null` |

Para «No sé», envía `null` en el campo de clasificación. En PUT, un campo opcional omitido se guarda como `null`. El cliente asigna `usuario_id` desde la cuenta activa y guarda `codigo` como `null`. Conserva la versión confirmada y la revisión pendiente por cuenta y UUID.

Con un músculo principal, MySQL registra un factor `1.00` en `ejercicio_musculo`. Al cambiarlo o vaciarlo, se retira la asociación anterior. Aplica el mismo cambio en SQLite si se calcula volumen por músculo en la app. El factor se conserva al borrar el ejercicio para que el historial siga siendo consultable.

## Sincronización y borrados

1. Descarga las fichas propias antes de aplicar rutinas y sesiones remotas, para resolver sus referencias SQLite. Aplica los cambios sin pisar revisiones locales pendientes. Al subir, confirma primero el ejercicio propio y después envía las rutinas o sesiones que lo referencien.
2. Usa la versión confirmada al editar o borrar. Un PUT idéntico con la misma versión de partida o una anterior devuelve el estado actual sin duplicar ni incrementar la versión. Tras un error de red conserva UUID, versión y contenido. Confirma únicamente la revisión que salió en la petición.
3. Si llega `eliminado: true`, marca `deleted_at` en SQLite y excluye la ficha del selector. Conserva el UUID y la ficha para mostrar entrenamientos previos. Las rutinas y sesiones de esa misma cuenta pueden seguir enviando referencias existentes o pendientes a ese UUID. El borrado incrementa la versión, se puede reintentar y es definitivo para ese UUID.
4. Ante `409`, conserva el borrador y consulta el detalle para resolver el conflicto. Si el UUID pertenece al catálogo u otra cuenta, el GET devuelve `404`. Para guardar una copia, genera otro UUID y actualiza las referencias locales pendientes que deban apuntar a la copia.

Un `400` indica datos inválidos, incluido un UUID de catálogo desconocido en la ficha. Un `401` requiere volver a iniciar sesión. GET y DELETE devuelven `404` para ejercicios que no pertenecen a la cuenta o no existen.

Spring MVC y Jakarta Validation reciben las peticiones. Spring JDBC escribe la ficha y su asociación muscular en una transacción MySQL. Flyway V9 añade la versión a la tabla `ejercicio` existente.
