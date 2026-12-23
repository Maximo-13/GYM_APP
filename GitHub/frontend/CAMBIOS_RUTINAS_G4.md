# Cambios en frontend — Sincronización de rutinas (G4)

Resumen para revisión de Codex, alineado con `AGENTS.md`, `TAREAS.md` y `GitHub/RUTINAS.md`.

## Alcance

- Trabajo realizado **exclusivamente** en `GitHub/frontend`.
- Sin cambios en `GitHub/backend`, migraciones de MySQL ni configuración de Live Reload.
- Sin dependencias nuevas (`sql.js` ya estaba instalado y se reutiliza en pruebas unitarias reales de SQLite).

## Resumen de implementación

1. **Migración local SQLite v2 (`src/app/core/db/esquema.ts`)**
   - Añade `version`, `sync_rev`, `sync_ok_rev`, `sync_operacion` (`PUT` | `DELETE`), `sync_conflicto_json`, `sync_error` e índice `idx_rutina_sync` en `rutina`.
   - Conserva migración v1 intacta.

2. **Contexto atómico de sesión (`src/app/core/cuenta.service.ts`)**
   - `contextoSync()` y `sesionCoincide()` con `sesionEpoch` para evitar enviar cambios de una cuenta con el token de otra o escribir respuestas tras cerrar sesión/cambiar de cuenta.

3. **Aislamiento y validación local (`src/app/core/rutinas.service.ts` y `src/app/core/sesiones.service.ts`)**
   - `RutinasService`: todas las consultas, escrituras y borrados filtran por `usuario_id`, validan límites de `GitHub/RUTINAS.md` y preservan `orden` y UUID de `rutina_ejercicio`.
   - `SesionesService`: `iniciar`, `obtener` y `tonelajeAnterior` ahora validan/filtran por `usuario_id` en sus relaciones con `rutina` y `rutina_ejercicio`.

4. **Sincronización y resolución de conflictos (`src/app/core/rutinas-sync.service.ts`)**
   - Descarga `GET /api/rutinas` sin pisar borradores pendientes; aplica plantillas limpias en transacción SQLite y respeta `eliminada` sin borrar sesiones.
   - Envía pendientes (`PUT` / `DELETE`) con la versión confirmada y solo limpia la marca si no hubo ediciones concurrentes (`sync_rev`).
   - Maneja `400`, `401`, `0` (conserva la cola) y `409` (guarda el borrador, consulta `GET /api/rutinas/{id}` y corta el bucle si ese `GET` falla con `401`/`0`).
   - Impide `sobrescribirConLocal()` cuando el servidor ya eliminó el UUID (`eliminada: true`, borrado definitivo) y expone `listarConflictos()` para resolver incluso rutinas borradas en local.

5. **UI mínima de sincronización (`inicio.page.*`, `rutina.page.*`)**
   - Auto-sincronización al entrar a Inicio y tras guardar/eliminar una rutina.
   - Aviso compacto con botón de reintento, listado directo de conflictos (incluidas rutinas borradas localmente) y advertencia clara si una rutina fue eliminada definitivamente en otro dispositivo.

## Notas para Codex (API y Live Reload)

- **API `/api/rutinas`:** no se requieren cambios. El contrato de `GitHub/RUTINAS.md` (campos, `version`, `eliminada`, `409`, `401`, `400`) encajó directamente.
- **Live Reload / Android:** sin cambios realizados por Gravity.

## Pruebas pendientes

- Verificación conjunta entre dos instalaciones/teléfonos físicos en la misma red Wi-Fi (`create`, `edit`, `reorder`, `delete`, conflicto `409` real y reconexión).
