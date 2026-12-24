# Portabilidad en la app

**Mi cuenta → Importar y exportar** abre el asistente. Exporta el historial sincronizado como Excel, CSV o JSON y permite cargar el archivo, revisar el contenido y confirmar la importación. Los endpoints y el formato `1` se describen en el [contrato de portabilidad](../PORTABILIDAD.md).

El Excel incluye hojas de consulta y una hoja de metadatos. El CSV incluye una tabla de consulta y columnas `__gymapp_*`. En ambos formatos, los metadatos contienen el paquete original y conservan los ejercicios propios, las rutinas, las columnas, los UUID de referencia, las sesiones y las series, incluidas las incompletas. La importación del respaldo lee los metadatos. Conserva el archivo original si quieres restaurarlo y usa una tabla externa si quieres cambiar el mapeo. Un respaldo con fragmentos faltantes o dañados muestra un error en lugar de pasar al mapeo de tabla plana.

Para archivos externos, el asistente permite elegir hoja y mapear columnas. Una fecha de inicio ausente, un dato no convertible o una referencia inválida se muestra en la vista previa. Para reintentar una importación sin respuesta confirmada, la app conserva el mismo UUID y el mismo paquete por cuenta. La confirmación de una importación refresca los datos cuando se vuelve a la pantalla de Entrenar, mediante la sincronización habitual.

## Verificación

Desde `GitHub/frontend`, ejecuta `npm.cmd run test:unit`, `npm.cmd run lint -- --end-of-line auto` en un checkout CRLF y `npm.cmd run build`. Con Spring Boot en el puerto 8080 y una base MySQL **de prueba**:

```powershell
$env:GYMAPP_E2E_REAL = '1'
npm.cmd run test:e2e -- --workers=2
Remove-Item Env:GYMAPP_E2E_REAL
```

La prueba descarga cada formato en una instalación de navegador, lo importa desde otra y simula perder una respuesta tras la confirmación del servidor. Comprueba que el reintento conserva el UUID y el paquete, que quedan las sesiones esperadas y que se conservan las referencias, las columnas, los valores, el estado de las series y el volumen. Una instalación nueva comprueba la recuperación en SQLite de una sesión con un ejercicio de catálogo. La visualización local de una sesión con ejercicios propios y columnas depende de integrar la sincronización de esas definiciones.

Resultado con Spring Boot y MySQL 8.4.7 aislado (Flyway V12). Pasaron 38 pruebas unitarias y 5 de navegador, incluidas las dos de portabilidad con el servidor real. También pasaron lint y la compilación web.

El asistente usa Angular, Ionic y [SheetJS CE 0.20.3](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/) para `.xlsx`. Capacitor Preferences conserva los reintentos, Vitest verifica los conversores y Playwright ejecuta el recorrido en navegador.
