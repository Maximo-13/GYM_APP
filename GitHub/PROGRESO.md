# Historial y volumen · Contrato para OpenCode

Estas consultas requieren `Authorization: Bearer <token>` de una cuenta activa. El backend lee los entrenamientos que ya llegaron a MySQL. La app puede calcular la vista local con SQLite cuando esté sin conexión y distinguir los cambios que todavía estén pendientes de sincronizar.

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/progreso/ejercicios/{id}/historial` | Página de series completadas de un ejercicio |
| GET | `/api/progreso/volumen` | Totales del período y desglose por músculo |

En ambas rutas, `desde` y `hasta` son instantes ISO 8601 con precisión máxima de milisegundos, por ejemplo `desde=2026-12-21T05:00:00Z&hasta=2026-12-28T05:00:00Z`. El intervalo incluye `desde` y excluye `hasta`. Se aplica a `sesion.inicio` y admite hasta 366 días. Para una semana local, convierte a UTC la medianoche del primer día y la del primer día de la semana siguiente. Esto permite mantener los límites locales aunque cambie el desfase horario.

## Historial por ejercicio

Requiere el UUID del catálogo o de un ejercicio de la cuenta. Conserva el historial de ejercicios propios archivados. Devuelve `404` para un UUID inexistente o de otra cuenta.

El resultado contiene `ejercicioId`, `desde`, `hasta`, `pagina`, `limite`, `hayMas` y `series`. `pagina` empieza en `0`, `limite` vale `50` por defecto y admite de `1` a `100`. Si `hayMas` es `true`, pide la siguiente página con el mismo período y límite. Una sesión puede aparecer en varias páginas, así que agrupa por `sesionId` y deduplica por `serieId` si combinas resultados. Cada página lee el estado actual y un cambio entre consultas puede desplazar filas.

Cada serie devuelve `sesionId`, `sesionEjercicioId`, `serieId`, `inicio`, `fin`, `numero`, `pesoKg`, `repeticiones`, `rir` y `notas`. `inicio` y `fin` son UTC. `fin` puede ser `null`. Las series se ordenan por inicio de sesión descendente, UUID de sesión, orden y UUID de la fila de ejercicio, número y UUID de serie. La app puede calcular marcas o gráficas a partir de estas series. Para leer la sesión completa, con sus columnas personalizadas, usa `GET /api/sesiones/{sesionId}`.

## Volumen del período

La respuesta contiene `desde`, `hasta`, `totales` y `musculos`. Ambas consultas cuentan las series marcadas como completadas, incluso en sesiones en curso. Excluyen las sesiones, filas de ejercicio y series eliminadas.

| Campo | Cálculo |
| --- | --- |
| `totales.seriesCompletadas` | Número de series completadas, incluyendo ejercicios sin clasificación muscular |
| `totales.repeticionesTotales` | Suma de repeticiones registradas |
| `totales.seriesConTonelaje` | Series con peso y repeticiones registrados |
| `totales.tonelajeKg` | Suma de `pesoKg × repeticiones` con ambos datos presentes |
| `musculos[].seriesDirectas` | Una serie por cada asociación con factor `1.00` |
| `musculos[].seriesEfectivas` | Suma de factores de cada asociación, incluidas las indirectas |
| `musculos[].seriesDirectasConTonelaje` | Series directas con peso y repeticiones registrados |
| `musculos[].tonelajeDirectoKg` | Suma de `pesoKg × repeticiones` de las series directas con ambos datos |

Cada elemento de `musculos` también incluye `musculoId` y `nombre`. Los totales se calculan por serie antes del desglose, porque un ejercicio puede contribuir a varios músculos. El desglose usa las asociaciones musculares actuales, de modo que reclasificar un ejercicio cambia su desglose histórico. Si no hay actividad, devuelve totales en cero y `musculos: []`. Usa `seriesConTonelaje` o `seriesDirectasConTonelaje` para distinguir un cero calculado de la falta de datos de carga.

`seriesDirectas` permite mostrar un hecho como «13 series directas en este período». La API devuelve el mismo cálculo para todos los niveles. El [seguimiento de recuperación](RECUPERACION.md) reutiliza ese conteo para preguntar cómo se recuperó la persona y si quiere ajustar el volumen.

Los parámetros inválidos devuelven `400` y una sesión ausente, inválida o de una cuenta eliminada devuelve `401`. Spring MVC expone las consultas y Spring JDBC lee las tablas e índices existentes de MySQL en transacciones de solo lectura.
