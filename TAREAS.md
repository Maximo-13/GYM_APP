# GymApp · Plan de trabajo

## Próxima entrega · Acceso y perfil en Android

El objetivo es poder instalar una APK nueva, registrarse, volver a entrar y guardar el perfil en MySQL sin perder los entrenamientos locales.

| Estado | Evidencia |
| --- | --- |
| Backend de cuentas y perfil verificado | 14 pruebas aprobadas con MySQL de Wamp. Consulta, reemplazo y edición parcial documentados en [README](GitHub/README.md). |
| Frontend de acceso integrado en el código | Gravity reportó 15 pruebas unitarias aprobadas, compilación web y sincronización con Capacitor en su [informe](GitHub/frontend/CAMBIOS_AUTH_GRAVITY.md). |
| APK nueva pendiente | Falló la compilación con JDK 26. La APK anterior no sirve para validar estos cambios. |
| Entrenamiento local disponible | Hay catálogo, rutinas, sesiones, series y comparativa. Falta recuperar estos datos desde otra instalación. |

### Gravity · Android y frontend

- [ ] **G1. Desbloquear la APK.** **Bloqueado por entorno:** solo están instalados JDK 25 y JDK 26 (`C:\Program Files\Java\jdk-25.0.2`, `jdk-26.0.1` y `C:\Users\Usuario\.jdks\ms-25.0.3`); no hay JDK 21 en el equipo. `npx cap sync android` pasó, pero `gradlew.bat assembleDebug` falla en `jlink` (`androidJdkImage`). Falta instalar JDK 21 para generar `APK/GymApp-auth-debug.apk`.
- [x] **G2. Probar el acceso.** Se sustituyó la prueba de bienvenida de Ionic en `GitHub/frontend/e2e/app.spec.ts` por pruebas del flujo real de redirección a `/entrar`, registro con correo duplicado (`409`) y registro exitoso (`201`), y login inválido (`401`), error de red (`0`) y login válido (`200`). `npm run typecheck:e2e` aprobado. Falta verificación manual en teléfono físico.
- [x] **G3. Verificar Mi cuenta.** Se añadió `CuentaService.tienePerfilPendiente()` y confirmación con `AlertController` en `MiCuentaPage.cerrarSesion()` para evitar la pérdida silenciosa de cambios de perfil hechos sin conexión. `npm run test:unit` (15/15) y `npm run build` aprobados. Falta prueba manual con dos cuentas y reconexión en teléfono físico.

### Codex · Backend y datos, en paralelo con G1

- [x] **C1. Validar dos cuentas.** AuthControllerTest comprueba aislamiento, persistencia al volver a entrar y rechazo de un JWT caducado en consulta y edición. Pasaron las 16 pruebas con MySQL.
- [x] **C2. Preparar la sincronización de rutinas.** [Contrato y ejemplos para Gravity](GitHub/RUTINAS.md) documentados. API implementada y migración V6 aplicada en Wamp. Pasaron las 20 pruebas, incluidas cuatro de rutinas con MySQL.
- [ ] **G4. Integrar rutinas después de G1–G3.** Revisar el contrato con Codex, persistir versiones y cambios pendientes por cuenta en SQLite y verificar dos instalaciones. Al consultar, editar o eliminar localmente por UUID, filtrar también por usuario. Probar reconexión, conflictos y borrados sin perder las sesiones.

### Comprobación conjunta

- [ ] Instalar la APK nueva con datos de prueba. Verificar el acceso desde el teléfono en la misma Wi-Fi. Editar un perfil sin conexión, reconectar y confirmar el cambio desde otra sesión. Registrar resultados y errores sin publicar datos personales, contraseñas ni tokens.

## Orden de las siguientes entregas

| Prioridad | Codex | Gravity | Criterio de cierre |
| --- | --- | --- | --- |
| 1. Rutinas | API por usuario y pruebas de conflictos | Sincronizar plantillas locales al recuperar conexión | Crear, editar, reordenar y borrar desde dos instalaciones sin duplicados. |
| 2. Sesiones y series | Persistir entrenamientos, incluidas las sesiones libres | Cola de cambios y recuperación de sesiones | Reintentar una carga sin duplicar series y recuperar la comparativa tras reinstalar. |
| 3. Registro flexible | Ejercicios propios y columnas personalizadas | Creación, opción «No sé», columnas y temporizador | Completar un entrenamiento personalizado sin conexión. |
| 4. Progreso y portabilidad | Historial, volumen e importación y exportación | Gráficas por ejercicio y asistente de Excel/CSV | Importar una muestra, validar los totales y exportarla sin perder datos. |

## Pendientes posteriores

- Antes de uso público, preparar HTTPS, credenciales de despliegue, copias de seguridad, restauración y pruebas de eliminación de datos sincronizados.
- Después del flujo funcional, abordar diseño, accesibilidad, idiomas, Google, Apple e iOS.
- Contexto del entrenamiento, estancamientos, patrones repetidos, hábitos, integraciones de salud, videos educativos y anuncios previos a videos quedan para entregas posteriores.
- Mantener separado el prototipo local con MediaPipe Pose. El análisis de movimiento queda aplazado.

Al cerrar cada tarea, actualizar este documento con evidencia y bloqueos. Seguir [AGENTS.md](AGENTS.md) para las pruebas, el commit y el push.
