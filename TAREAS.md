# GymApp · Plan de trabajo

## Próxima entrega · Acceso y perfil en Android

El objetivo es poder instalar una APK nueva, registrarse, volver a entrar y guardar el perfil en MySQL sin perder los entrenamientos locales.

| Estado | Evidencia |
| --- | --- |
| Backend de cuentas y perfil verificado | 14 pruebas aprobadas con MySQL de Wamp. Consulta, reemplazo y edición parcial documentados en [README](GitHub/README.md). |
| Frontend de acceso integrado en el código | Gravity reportó 15 pruebas unitarias aprobadas, compilación web y sincronización con Capacitor en su [informe](GitHub/frontend/CAMBIOS_AUTH_GRAVITY.md). |
| APK de acceso y APK Live generadas | Pendiente validar la instalación y los flujos en teléfono físico por USB. |
| Entrenamiento local disponible | Hay catálogo, rutinas, sesiones, series y comparativa. Falta recuperar estos datos desde otra instalación. |

### Gravity · Android y frontend

- [x] **G1. Desbloquear la APK.** Codex compiló el frontend de acceso de 8118a4b con Temurin 21.0.13.1. Generó APK/GymApp-auth-debug.apk y APK/GymApp-Live.apk. Ver [Live Reload por USB](GitHub/README.md#live-reload-por-usb-en-windows). El backend sigue usando JDK 25.
- [x] **G2. Probar el acceso.** Se sustituyó la prueba de bienvenida de Ionic en `GitHub/frontend/e2e/app.spec.ts` por pruebas del flujo real de redirección a `/entrar`, registro con correo duplicado (`409`) y registro exitoso (`201`), y login inválido (`401`), error de red (`0`) y login válido (`200`). `npm run typecheck:e2e` aprobado. Falta verificación manual en teléfono físico.
- [x] **G3. Verificar Mi cuenta.** Se añadió `CuentaService.tienePerfilPendiente()` y confirmación con `AlertController` en `MiCuentaPage.cerrarSesion()` para evitar la pérdida silenciosa de cambios de perfil hechos sin conexión. `npm run test:unit` (15/15) y `npm run build` aprobados. Falta prueba manual con dos cuentas y reconexión en teléfono físico.

### Codex · Backend y datos, en paralelo con G1

- [x] **C1. Validar dos cuentas.** AuthControllerTest comprueba aislamiento, persistencia al volver a entrar y rechazo de un JWT caducado en consulta y edición. Pasaron las 16 pruebas con MySQL.
- [x] **C2. Preparar la sincronización de rutinas.** [Contrato y ejemplos para Gravity](GitHub/RUTINAS.md) documentados. API implementada y migración V6 aplicada en Wamp. Pasaron las 20 pruebas, incluidas cuatro de rutinas con MySQL.
- [x] **G4. Integrar rutinas después de G1–G3.** Migración local SQLite v2 (`version`, `sync_rev`, `sync_ok_rev`, `sync_operacion`, `sync_conflicto_json`, `sync_error`) y aislamiento estricto por `usuario_id` en `RutinasService`. Nuevo `RutinasSyncService` alineado con `GitHub/RUTINAS.md`: descarga sin pisar pendientes, envío con versión de partida, protección ante ediciones en vuelo, manejo de `400`/`401`/`409`/`0`, resolución de conflictos (`aceptarRemota`, `sobrescribirConLocal`, `guardarCopiaLocal` con UUID nuevos) y validación de sesión activa en cada paso. UI mínima conectada en `InicioPage` y `RutinaPage`. Pruebas con SQLite real (`sql.js`) aprobadas: **23/23** (`rutinas-sync.service.spec.ts` 8/8) y `npm run build` exitoso. Falta verificación conjunta entre dos instalaciones/teléfonos físicos.

### Comprobación conjunta

- [x] **G4 verificado contra la API real desde dos instalaciones.** Tres contextos aislados sobre Live Reload (`127.0.0.1:8100`), Spring Boot y MySQL de Wamp: creación, edición sin conexión y reconexión, reordenación con UUID estables, conflictos `409` de edición y borrado con resolución, borrado lógico conservando sesiones y aislamiento entre cuentas. Sin fallos funcionales ni errores en la API; se corrigió el lint del espec de G4. Ver detalles en [CAMBIOS_RUTINAS_G4](GitHub/frontend/CAMBIOS_RUTINAS_G4.md#verificación-contra-la-api-real-opencode).
- [x] **Sincronización offline de sesiones y series verificada en profundidad.** Sin teléfonos físicos: dos **instalaciones de navegador con almacenamiento aislado** (contextos Playwright independientes, SQLite/IndexedDB propios) sobre Live Reload (`127.0.0.1:8100`), Spring Boot (`localhost:8080`, `health UP`) y MySQL de Wamp, con la misma cuenta de prueba. Sin cambios de código necesarios. Resultados:
  1. **Referencia:** sesión libre con «Sentadilla con barra», 3 series completadas de `40 kg × 10`, RIR `2`; sincronizada a la API (`v2`).
  2. **Sin conexión en A:** sesión nueva con 3 series (`50 kg × 10` RIR 3 completada, `50 kg × 8` RIR 4 incompleta, `52.5 kg × 6` RIR 1 completada), comparativa en vivo contra `40 kg × 10`; cerrar y reabrir la app sin conexión conservó sesión, valores, RIR y estados en SQLite, y el servidor siguió teniendo solo la referencia.
  3. **Reconexión y reintento con respuesta perdida:** se interceptó el `PUT` para que el servidor lo aceptara pero A no recibiera la respuesta (`version=1` en la API, A siguió pendiente); al reintentar se envió el **mismo UUID, `version: 0` y payload idéntico**, la API mantuvo **una sola sesión en `version=1`**, **tres series con UUID únicos** y sin incremento de versión.
  4. **Recuperación en B desde SQLite vacío:** inició sesión con la misma cuenta, descargó `GET /api/sesiones?limite=50` y reconstruyó ejercicio, orden, `inicio`/`fin`, peso, repeticiones, RIR y estado completada/incompleta de ambas sesiones (con la API bloqueada para leer solo SQLite). Al abrir la sesión recuperada, la comparativa usó la referencia (`40 kg × 10`, «Superado» / «Meta 40 kg × 11») y una sesión nueva en B tomó como anterior `50 kg × 10`.
  - **Comandos ejecutados:** `npm.cmd run test:unit` (29/29), `npm.cmd run lint` (eslint + `typecheck:e2e` + Prettier), `npm.cmd run build`, `npm.cmd run test:e2e` (3/3; un primer intento encadenado tras `build` falló por arranque del dev server y se repitió en solitario con éxito), `curl.exe -s http://localhost:8080/actuator/health` (`UP`) y guion de verificación Playwright/Chrome contra la API real. Ver detalles en [CAMBIOS_SESIONES](GitHub/frontend/CAMBIOS_SESIONES.md#verificación-contra-la-api-real-opencode).
- [ ] Instalar la APK nueva con datos de prueba en dos teléfonos físicos de la misma Wi-Fi y repetir la comprobación conjunta (incluido el perfil sin conexión y el acceso desde la APK). Registrar resultados y errores sin publicar datos personales, contraseñas ni tokens.
  - Primera prueba en dos Android físicos: se confirmó el guardado del perfil en MySQL y su recuperación desde otro teléfono. El entrenamiento reportado no llegó a MySQL y un teléfono recibió «Correo o contraseña incorrectos» tras cerrar sesión. Se confirmó que el teléfono principal volvió a entrar. Queda repetir la recuperación de entrenamientos entre dos teléfonos con la APK actualizada.

## Orden de las siguientes entregas

### Codex · Sesiones y series

- [x] **C3. Contrato.** Publicado en GitHub/SESIONES.md con el mapeo SQLite, UUID, fechas UTC, versiones, conflictos y ejemplos para OpenCode.
- [x] **C4. Guardado.** PUT /api/sesiones/{id} guarda sesiones libres y con rutina, cabecera, ejercicios y series en una transacción MySQL. Incluye versiones y borrados lógicos. Migración V7.
- [x] **C5. Recuperación.** GET de listado y detalle por cuenta conserva orden, fechas y series incompletas. Incluye marcas de borrado para sincronizar.
- [x] **C6. Pruebas.** 26 pruebas del backend aprobadas con MySQL. Seis pruebas nuevas comprueban reintentos, recuperación, conflictos, aislamiento, borrados, validación, rollback con peticiones independientes, restauración de filas y sesiones de rutinas borradas.
- [x] **C7. Paginar el historial de sesiones.** El [contrato de sesiones](GitHub/SESIONES.md#c7--paginación-del-historial) documenta el cursor, las marcas de borrado y la compatibilidad con el listado completo. Spring JDBC carga la página en bloque con un índice MySQL de Flyway V8. Pasaron 28 pruebas de backend contra MySQL de Wamp, incluidas dos nuevas de paginación.
- [x] **OpenCode. Integrar sesiones tras G4.** Migración local SQLite v3, cola por cuenta con `sync_rev` en `SesionesService` y nuevo `SesionesSyncService` alineado con GitHub/SESIONES.md (descarga paginada, PUT/DELETE idempotentes, `409` con resoluciones, aislamiento por `usuario_id` y `valor_columna`). UI de reintento y conflictos en Inicio y auto-reintento en Sesión. Verificado contra Spring Boot/MySQL vía Live Reload desde dos instalaciones + cuenta ajena: entrenamiento sin conexión, reenvío sin duplicar series, comparativa reconstruida (`Anterior = 50 kg × 10`, «Superado») y sin fuga entre cuentas; G4 repetido sin regresiones. `npm run test:unit` (29/29), `lint`, `build` y `test:e2e` (3/3) aprobados. Ver [CAMBIOS_SESIONES](GitHub/frontend/CAMBIOS_SESIONES.md#verificación-contra-la-api-real-opencode). Falta repetir en dos teléfonos físicos.

| Prioridad | Codex | Gravity | Criterio de cierre |
| --- | --- | --- | --- |
| 1. Rutinas | API por usuario y pruebas de conflictos | Sincronizar plantillas locales al recuperar conexión | Crear, editar, reordenar y borrar desde dos instalaciones sin duplicados. |
| 2. Sesiones y series | Persistir entrenamientos, incluidas las sesiones libres | Cola de cambios y recuperación de sesiones | Reintentar una carga sin duplicar series y recuperar la comparativa tras reinstalar. |
| 3. Registro flexible | Ejercicios propios y columnas personalizadas | Creación, opción «No sé», columnas y temporizador | Completar un entrenamiento personalizado sin conexión. |
| 4. Progreso y portabilidad | Historial, volumen e importación y exportación | Gráficas por ejercicio y asistente de Excel/CSV | Importar una muestra, validar los totales y exportarla sin perder datos. |

### Codex · Registro flexible

- [x] **API de ejercicios propios.** [Contrato para OpenCode](GitHub/EJERCICIOS.md) con UUID, opción «No sé», versiones, borrado lógico y orden de sincronización con rutinas y sesiones. Spring JDBC y Flyway V9. Las cuatro pruebas nuevas contra MySQL cubren validación, aislamiento, reintentos y referencias tras el borrado.
- [x] **API de columnas personalizadas.** [Contrato para OpenCode](GitHub/COLUMNAS.md) con columnas numéricas o de texto, versiones y borrado lógico. Los valores se guardan por serie en la transacción de la sesión con Spring JDBC y MySQL. Flyway V10. Cuatro pruebas nuevas cubren definiciones, compatibilidad, validación e historial.
- [x] **Integrar ejercicios propios y columnas personalizadas.** SQLite V4 y sincronización de definiciones antes de rutinas y sesiones. Verificado con Spring Boot y MySQL 8.4.7 desde dos contextos de navegador independientes. Se recuperaron los valores offline y se conservó el historial tras archivar. Pasaron 31 pruebas unitarias, 4 de navegador, lint y build. Ver [prueba y comandos](GitHub/frontend/CAMBIOS_DEFINICIONES.md).

### Codex · Progreso y portabilidad

- [x] **API de historial y volumen por período.** El [contrato para OpenCode](GitHub/PROGRESO.md) describe el historial paginado por ejercicio y los totales y series directas y efectivas por músculo. Tres pruebas nuevas con Spring JDBC y MySQL cubren el cálculo, los límites de período, los borrados, la paginación y el aislamiento.
- [x] **Integrar historial y gráficas.** La pantalla Progreso muestra el historial por ejercicio y el volumen por período tras recuperar los entrenamientos sincronizados.
- [x] **API de seguimiento de recuperación.** [Contrato para OpenCode](GitHub/RECUPERACION.md) con preguntas por nivel, conteo de series directas y respuesta versionada por músculo y período. Spring JDBC y Flyway V11. Tres pruebas nuevas con MySQL cubren los niveles, el guardado, la validación y el aislamiento.
- [x] **Integrar el check-in de recuperación.** La pantalla Progreso muestra las series directas, pregunta por la recuperación y el ajuste de volumen, y guarda el check-in en MySQL. Verificado en los tres niveles.
- [x] **API de importación y exportación de entrenamientos.** [Contrato de portabilidad](GitHub/PORTABILIDAD.md) con JSON versionado e importación transaccional. Cuatro pruebas con MySQL cubren ida y vuelta entre cuentas, valores, volumen, rollback, aislamiento y dos peticiones concurrentes con el mismo UUID. La suite completa pasó 46/46 con MySQL 8.4.7 aislado y Flyway V12.
- [x] **Integrar portabilidad en la app.** Asistente Excel/CSV/JSON. Verificada la recuperación sin conexión de sesiones importadas desde Excel y CSV con ejercicios propios y valores personalizados. Ver [implementación y pruebas en navegador](GitHub/frontend/CAMBIOS_PORTABILIDAD.md).

## Pendientes posteriores

- [x] **Ensayar el respaldo y la restauración de MySQL.** Procedimiento con `mysqldump`, verificación SHA-256 y restauración en un esquema nuevo. Verificado con datos ficticios en MySQL 8.4.7 y Flyway V12. [Procedimiento y evidencia](GitHub/RESPALDO_MYSQL.md).
- [x] **Verificar y corregir la eliminación de datos sincronizados.** MySQL 8.4.7 y Flyway V13. Comprobados el borrado de una cuenta sin afectar a otra, el rechazo de la cola del UUID anterior y la recuperación de la marca de borrado desde dos instalaciones de navegador. [Contrato y pruebas](GitHub/ELIMINACION.md).
- [ ] Antes de uso público, preparar HTTPS, las credenciales de despliegue y la operación de respaldos en el entorno definitivo.
- Después del flujo funcional, abordar diseño, accesibilidad, idiomas, Google, Apple e iOS.
- Contexto del entrenamiento, estancamientos, patrones repetidos, hábitos, integraciones de salud, videos educativos y anuncios previos a videos quedan para entregas posteriores.
- Mantener separado el prototipo local con MediaPipe Pose. El análisis de movimiento queda aplazado.

Al cerrar cada tarea, actualizar este documento con evidencia y bloqueos. Seguir [AGENTS.md](AGENTS.md) para las pruebas, el commit y el push.
