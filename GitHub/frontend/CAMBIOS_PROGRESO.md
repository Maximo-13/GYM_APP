# Progreso y recuperación en la app

Desde Entrenar, **Progreso** abre el volumen de un período y el historial por ejercicio. El período inicial son los últimos 28 días, incluido hoy. El formulario convierte los días locales al intervalo UTC con fin exclusivo de la API. El historial agrupa las páginas por sesión, deduplica por UUID de serie y muestra el peso máximo registrado entre las series cargadas.

Desde el desglose muscular se abre **Recuperación**. También se puede seleccionar un músculo sin series directas en el período. La pantalla utiliza las preguntas que devuelve la API para el nivel del perfil, muestra la respuesta confirmada y, ante un conflicto, permite conservar la respuesta del servidor o guardar explícitamente el borrador con la versión consultada. La elección se guarda como preferencia.

Las pantallas muestran datos sincronizados en el servidor. Con una conexión interrumpida, indican el error de la consulta. Una respuesta sin confirmar queda en el formulario mientras la pantalla sigue abierta. El historial admite ejercicios archivados presentes en SQLite.

Tecnologías: Angular, Ionic, SQLite para el catálogo, Vitest y Playwright. Los endpoints de Spring Boot reutilizan MySQL. [Contrato de progreso](../PROGRESO.md) · [Contrato de recuperación](../RECUPERACION.md).

## Verificación reproducible

Desde `GitHub/frontend`, ejecuta `npm.cmd run lint -- --end-of-line auto` si el checkout de Windows usa CRLF, `npm.cmd run build` y `npm.cmd run test:unit`. Para probar en navegador contra el servidor real, inicia Spring Boot en el puerto 8080 con una base **de prueba** en MySQL y luego ejecuta en PowerShell:

```powershell
$env:GYMAPP_E2E_REAL = '1'
npm.cmd run test:e2e -- --workers=2
Remove-Item Env:GYMAPP_E2E_REAL
```

La prueba crea tres cuentas de prueba y registra sesiones en los límites de un día local de 25 horas. Comprueba exclusión del fin, volumen, dos páginas de historial, preguntas de los tres niveles y relectura de la respuesta confirmada tras recargar la app. También simula una respuesta más reciente del servidor para comprobar la elección de qué versión guardar.

Resultado en navegador Chromium con emulación móvil, Spring Boot 4.1 y MySQL 8.4.7 aislado con Flyway V12. Pasaron 31 pruebas unitarias y las seis de navegador, incluidas las tres contra la API real. Se verificó la compilación web.
