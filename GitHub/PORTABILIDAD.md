# Importación y exportación de entrenamientos · Contrato para OpenCode

La API mueve el historial de entrenamientos entre cuentas o permite crear una copia en la misma cuenta. El formato de intercambio es JSON versionado. El asistente de Excel o CSV de la app puede convertir sus filas a este formato antes de enviarlas y convertir el JSON descargado al archivo que el usuario elija.

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/entrenamientos/exportacion` | Descarga JSON `gymapp-entrenamientos.json` con el historial de la cuenta |
| PUT | `/api/entrenamientos/importaciones/{id}` | Importa el JSON en la cuenta activa y devuelve el recuento de lo importado |

Ambas rutas requieren `Authorization: Bearer <token>` de una cuenta activa. Para importar envía `Content-Type: application/json` y un UUID de operación generado por la app en `{id}`. El archivo no incluye el identificador de propietario. El servidor asigna las copias a la cuenta del token.

## Formato 1

La raíz contiene `formato: 1` y cuatro arrays obligatorios. Pueden estar vacíos. En esta tabla, los UUID son claves para resolver referencias dentro del archivo.

| Array | Contenido |
| --- | --- |
| `ejerciciosPropios` | `{id, eliminado, ficha, factores}`. `ficha` sigue [Ejercicios](EJERCICIOS.md). Cada factor tiene `musculoId` y `factor` entre 0.01 y 1.00, con hasta dos decimales |
| `columnas` | `{id, eliminada, ficha}`. `ficha` sigue [Columnas](COLUMNAS.md) |
| `rutinas` | `{id, eliminada, nombre, diaSemana, orden, ejercicios}`. `ejercicios` sigue [Rutinas](RUTINAS.md); una rutina archivada lleva `[]` |
| `sesiones` | `{id, datos}`. `datos` sigue el PUT de [Sesiones](SESIONES.md) con `version: 0`. Incluye las series incompletas y `valoresColumnas` |

Ejemplo mínimo con una sesión libre, todavía en curso.

```json
{
  "formato": 1,
  "ejerciciosPropios": [],
  "columnas": [],
  "rutinas": [],
  "sesiones": [{
    "id": "3078af22-b45e-4faa-9c12-17bb486a2157",
    "datos": {
      "version": 0,
      "rutinaId": null,
      "inicio": "2026-12-23T12:00:00.123Z",
      "fin": null,
      "ejercicios": []
    }
  }]
}
```

Incluye todos los entrenamientos vigentes de la cuenta, incluidas sesiones libres, con rutina o en curso. Se conservan las fechas UTC del entrenamiento, el orden, el contexto, las notas y los valores de serie. Se incluyen las plantillas y las definiciones propias, también las archivadas, para mantener las referencias del historial. Este archivo traslada entrenamientos. El perfil, las respuestas de recuperación, los timestamps internos de sincronización y las marcas de borrado de sesiones o filas eliminadas quedan fuera del formato.

## Importación y reintentos

1. Conserva el UUID del catálogo común para ejercicios, músculos y patrones globales. Para un ejercicio propio, una columna o una rutina que se referencia, incluye su definición en el mismo archivo. Para crear un archivo desde Excel o CSV, asigna UUID únicos a las filas, enlázalas dentro del archivo y conserva el orden de ejercicios y series. Si creas un ejercicio propio con músculo principal, incluye su factor `1.00` para computarlo como directo.
2. Genera un UUID para la operación y envía el paquete completo. El servidor crea UUID nuevos para las definiciones propias, plantillas, sesiones, filas y series, actualiza sus referencias y conserva los datos que ya existían en destino. Las versiones de sincronización se inician de nuevo. El servidor guarda el paquete completo en una transacción.
3. Si se pierde la respuesta, reenvía el mismo paquete con el mismo UUID. Una respuesta `200` incluye `importacionId`, `repetida` y los recuentos `ejerciciosPropios`, `columnas`, `rutinas`, `sesiones`, `series` y `valoresColumna`. `repetida: true` confirma una operación ya guardada. Un UUID nuevo crea otra copia. Recarga las definiciones y las sesiones con las APIs habituales para obtener los UUID asignados.

El servidor devuelve `400` si el formato, los datos o las referencias son inválidos. Las referencias a recursos propios deben resolverse dentro del paquete, aunque ya existan en la cuenta de destino. `401` indica una cuenta inactiva o una sesión inválida. `409` indica que el UUID de importación ya fue confirmado con otro contenido. Conserva el paquete original para reintentos y genera otra operación al enviar una edición deliberada. Si llegan dos peticiones idénticas al mismo tiempo para la misma cuenta y UUID, solo una crea la copia y la otra devuelve `repetida: true`.

Spring MVC y Jackson leen el JSON. Jakarta Validation y las reglas de las APIs de entrenamiento validan los objetos y las referencias. Spring JDBC conserva la transacción MySQL y Flyway V12 registra los identificadores de importación confirmados por cuenta.
