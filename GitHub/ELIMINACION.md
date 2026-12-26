# Eliminación de datos sincronizados

## Rutinas, sesiones y definiciones

Las APIs conservan una marca de borrado por UUID y la devuelven al sincronizar. Un `PUT` posterior sobre ese UUID recibe `409`. Repetir un `DELETE` ya confirmado conserva la misma versión del servidor. Archivar un ejercicio propio o una columna conserva sus referencias y valores en el historial vigente. Eliminar una rutina también conserva sus entrenamientos.

Si se perdió la respuesta del primer `PUT`, el cliente puede conservar la versión local `0` aunque MySQL ya haya guardado el alta. Al sincronizar un borrado en ese estado, la app comprueba si el UUID existe en la descarga del servidor. Si existe, envía `DELETE` con versión base `1`. Si otra instalación ya editó el registro y la versión del servidor avanzó, el `409` pide resolver el conflicto. Si el UUID está ausente, se confirma el descarte local.

Cuando se recibe un borrado remoto mientras hay cambios locales pendientes se conserva el borrador para resolver el conflicto. **Aceptar eliminación** aplica la marca en SQLite. La opción de conservar una copia crea otra sesión con UUID nuevos y requiere una acción expresa. Los entrenamientos borrados quedan fuera del historial activo y de la exportación.

## Borrado de cuenta

`DELETE /api/cuenta` responde `204` al completar la transacción. Spring Data JPA bloquea la fila de la cuenta y Spring JDBC borra los registros asociados en orden de dependencias. Se eliminan rutinas, sesiones, series, valores y definiciones propias, registros diarios, seguimientos de recuperación y registros de importación. La fila anonimizada conserva el UUID para impedir que las credenciales y tokens anteriores recuperen acceso. Un registro posterior con el mismo correo recibe una cuenta nueva. Flyway V13 retira los datos que habían quedado asociados a cuentas borradas con versiones anteriores.

La instalación que solicita el borrado limpia su SQLite y el paquete de importación pendiente de esa cuenta. Una instalación que estaba desconectada puede conservar temporalmente una copia local. Al reconectar, la API rechaza sus lecturas y escrituras con `401`. La app separa la cola y los datos locales por UUID de cuenta. Los respaldos realizados antes de la eliminación siguen sujetos a la política de retención del entorno donde se guardaron.

## Verificación

En Windows, ejecuta `./mvnw.cmd test` desde `GitHub/backend` con `DB_URL` apuntando a un esquema MySQL de prueba. Para el escenario entre instalaciones, arranca el backend con esa base en el puerto 8080 y ejecuta lo siguiente desde `GitHub/frontend`.

```powershell
$env:GYMAPP_E2E_REAL = '1'
npm.cmd run test:e2e -- eliminacion-real.spec.ts --workers=1
Remove-Item Env:GYMAPP_E2E_REAL
```

En MySQL 8.4.7 se verificó la migración desde V12 con una cuenta ya borrada y otra activa. Tras V13, la primera conservó su UUID reservado y perdió su sesión y serie, y la cuenta activa conservó sus datos. En peticiones HTTP independientes, el borrado devolvió `204`, el reenvío con el token viejo devolvió `401` y MySQL confirmó cero filas para la sesión. Volver a registrar el correo asignó otro UUID y devolvió un historial vacío.

La prueba Playwright usa dos contextos con SQLite separado. El primero pierde la respuesta del alta pero después borra la sesión. El segundo intenta reenviar una edición hecha sin conexión y recibe `409`. Después de aceptar la eliminación y recargar, la sesión sigue fuera de la pantalla de entrenamiento y de la exportación.
