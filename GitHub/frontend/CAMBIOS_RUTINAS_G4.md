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

## Verificación contra la API real (OpenCode)

Comprobado con Spring Boot en `localhost:8080` + MySQL de Wamp, mediante Live Reload (`127.0.0.1:8100` con proxy `/api`) y tres contextos aislados de navegador (dos instalaciones con una misma cuenta de prueba y una tercera con otra cuenta). Tecnologías usadas: Angular 22 / Ionic 9, SQLite local vía `sql.js` + IndexedDB (`jeep-sqlite`), Playwright con Chrome y `fetch` contra `/api`. Los datos de prueba se borraron del servidor al terminar; no se publicaron correos reales, contraseñas ni tokens.

| Caso | Resultado |
| --- | --- |
| `health` de la API | `UP` |
| Crear rutina en instalación A y descargarla en B | OK (`version=1`, 2 ejercicios) |
| Editar sin conexión en A, marcar pendiente, reconectar y propagar a B | OK (`version=2`) |
| Reordenar ejercicios arrastrando en A y conservar orden y UUID de filas en A y B | OK |
| Conflicto `409` real por edición simultánea, resolver con «Guardar copia nueva» y sincronizar copia a B | OK (original v4 de B, copia v1 de A, sin duplicados) |
| Borrar rutina en A, propagar `eliminada=true` a B y conservar la sesión en curso | OK (`version=5`, `ejercicios=[]`) |
| Conflicto `409` real en `DELETE`, resolver con «Conservar del servidor» | OK |
| Aislamiento: lista vacía en otra cuenta, `GET` ajeno `404` y `PUT` con UUID ajeno `409` | OK |
| Errores de página en las tres instalaciones | Ninguno |

**Hallazgos en el frontend:** no se detectaron fallos funcionales de G4 contra la API real. Se corrigió el orden de importaciones en `src/app/core/rutinas-sync.service.spec.ts` (`import-x/first`) y se aplicó Prettier a los cinco archivos de G4 que no cumplían el formato, para que `npm run lint` pase completo.

**Hallazgos en la API:** ninguno; el contrato de `GitHub/RUTINAS.md` se cumplió sin excepciones.

## Pruebas pendientes

- Verificación en dos teléfonos físicos conectados por USB / misma Wi-Fi (no había dispositivos ADB conectados durante esta comprobación) y comprobación manual del perfil sin conexión y del acceso desde la APK.
