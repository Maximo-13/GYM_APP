# Ejercicios propios y columnas en la app

Desde **Entrenar** se pueden crear, editar y archivar ejercicios propios y columnas numéricas o de texto. El selector de ejercicios ofrece acceso a los ejercicios propios y los campos de clasificación admiten «No sé». Las sesiones muestran las columnas activas y conservan los valores históricos de las archivadas en modo de solo lectura.

SQLite V4 guarda las definiciones, versiones, revisiones pendientes y las marcas de valores modificados por serie. La sincronización por cuenta descarga y confirma las definiciones antes de sincronizar rutinas y sesiones. Un cambio solo de peso deja `valoresColumnas` sin enviar. Borrar todos los valores envía `[]`. Una confirmación solo limpia las marcas de la revisión enviada, de modo que editar durante el envío deja la última revisión pendiente.

Tecnologías: Angular, Ionic, SQLite de Capacitor o sql.js en navegador, Vitest y Playwright. La API usa Spring Boot y MySQL. [Ejercicios propios](../EJERCICIOS.md) · [Columnas personalizadas](../COLUMNAS.md) · [Sesiones](../SESIONES.md).

## Comprobación reproducible

Desde `GitHub/frontend`, ejecuta `npm.cmd run test:unit`, `npm.cmd run lint -- --end-of-line auto` en un checkout CRLF y `npm.cmd run build`. Con Spring Boot en el puerto 8080 y una base MySQL **de pruebas**:

```powershell
$env:GYMAPP_E2E_REAL = '1'
npm.cmd run test:e2e -- --workers=2
Remove-Item Env:GYMAPP_E2E_REAL
```

La prueba usa dos contextos de Chromium con SQLite independiente. Bloquea el tráfico de la API en A mientras crea el ejercicio, dos columnas y una sesión. Reabre A con el tráfico todavía bloqueado, reconecta, simula la pérdida de la primera respuesta del PUT y comprueba que el reintento conserva sus UUID, versión y contenido. En B recupera la sesión desde SQLite vacío y comprueba los valores con la API bloqueada. Por último, archiva el ejercicio y una columna y verifica que el historial se conserva y que el ejercicio queda fuera del selector.

Resultado con Spring Boot, MySQL 8.4.7 aislado y Flyway V12. Pasaron 31 pruebas unitarias y 4 de navegador, incluida la prueba con la API real. B abrió la serie desde SQLite con `90.5` y `3-1-1`. El reintento dejó una sola sesión en versión 1 con UUID de serie únicos. También pasaron lint y compilación web. Queda la comprobación en teléfonos físicos.
