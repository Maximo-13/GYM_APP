# Seguimiento de recuperación · Contrato para OpenCode

La app presenta dos preguntas por músculo y período. Muestra cuántas series directas registró la persona, pregunta cómo se recuperó y después pregunta qué quiere hacer con el volumen. La respuesta expresa una preferencia. Las rutinas, metas y series se editan por sus flujos habituales.

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/recuperacion/{musculoId}?desde=...&hasta=...` | Conteo, preguntas y respuesta guardada si existe |
| PUT | `/api/recuperacion/{musculoId}?desde=...&hasta=...` | Guarda ambas respuestas y devuelve el seguimiento actualizado |

Usa `Authorization: Bearer <token>`. El UUID es el `musculoId` del catálogo o de la respuesta de volumen. `desde` y `hasta` son los mismos instantes usados en [Progreso](PROGRESO.md), con inicio incluido y fin excluido. Mantén los límites exactos al recuperar una respuesta. Por ejemplo, usa `desde=2026-12-21T05:00:00Z&hasta=2026-12-28T05:00:00Z` para esa semana en UTC−05:00.

## Presentación

GET devuelve `musculoId`, `musculo`, `desde`, `hasta`, `seriesDirectas`, `flujo`, `preguntaRecuperacion`, `preguntaAjuste` y `respuesta`. Muestra el nombre y el conteo junto a las preguntas. `seriesDirectas` usa las series completadas y la asociación muscular con factor `1.00`, igual que el endpoint de volumen. Cero indica que todavía no hay series directas sincronizadas para ese músculo y período. La app puede seguir mostrando el check-in en ese caso.

| Nivel del perfil | `flujo` | Enfoque de las preguntas |
| --- | --- | --- |
| `PRINCIPIANTE` | `PRINCIPIANTE` | Cómo se sintió después de entrenar y si quiere hacer las mismas, más o menos series la próxima vez |
| `INTERMEDIO` o `AVANZADO` | `INTERMEDIO_AVANZADO` | Cómo se recuperó entre sesiones y qué quiere hacer con el volumen del próximo período |

El backend obtiene el nivel del perfil en cada consulta. Si la persona cambia de nivel, verá las preguntas de su nivel actual y conservará sus respuestas anteriores. Ningún conteo, incluido 13, activa un ajuste automático.

## Guardado y reintentos

`respuesta` es `null` hasta el primer guardado. Este es un ejemplo de PUT.

```json
{"version":0,"recuperacion":"REGULAR","ajuste":"MANTENER"}
```

| Campo | Opciones sugeridas en la app |
| --- | --- |
| `recuperacion` | `BUENA` (Bien), `REGULAR` (Regular), `MALA` (Mal), `NO_SE` (No sé) |
| `ajuste` | `MANTENER` (Mantener), `SUBIR` (Subir), `BAJAR` (Bajar), `NO_SE` (Aún no lo sé) |

La primera escritura devuelve `respuesta.version: 1`. Usa esa versión para modificar las respuestas. Un reintento con el mismo contenido devuelve la versión confirmada. Ante `409`, consulta de nuevo y deja que la persona decida qué respuesta conservar. La clave de sincronización combina la cuenta, el músculo y los dos límites del período.

`respuesta.seriesDirectasAlResponder` conserva el conteo que registró el servidor al aceptar la respuesta. El conteo actual de `seriesDirectas` puede cambiar al sincronizar o editar un entrenamiento. Para que el conteo refleje lo último registrado en el teléfono, sincroniza los entrenamientos pendientes antes del check-in.

`400` indica un período o una respuesta inválidos. `401` indica que falta una sesión válida o que la cuenta ya no está activa. `404` indica que el músculo no existe. Spring MVC y Jakarta Validation reciben las respuestas. Spring JDBC reutiliza el cálculo de progreso y guarda el seguimiento por cuenta en MySQL con la migración Flyway V11.
