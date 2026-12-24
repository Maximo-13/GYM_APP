# Respaldo y restauración de GymApp en MySQL

El respaldo de MySQL conserva las cuentas, el perfil, el historial, las rutinas, los ejercicios propios, las columnas y sus valores, los check-ins de recuperación, las marcas de borrado, las operaciones de importación y el historial de Flyway. Abarca lo que el servidor recibió. Los entrenamientos que aún esperan sincronización siguen en SQLite en el teléfono. El [asistente de portabilidad](PORTABILIDAD.md) ofrece un archivo de entrenamientos por cuenta.

## Crear el respaldo

Usa los clientes de MySQL 8.4. Configura `gymapp-backup` y `gymapp-restore` con `mysql_config_editor` para apuntar al origen y al servidor de restauración, respectivamente. La opción `--password` del editor solicita la contraseña por separado. Usa una cuenta con permisos de lectura para la copia y otra con los permisos necesarios sobre el destino. Guarda los archivos en un directorio privado fuera del repositorio, con acceso restringido y copia cifrada fuera de la máquina. Contienen datos de las cuentas, incluidos los hashes de contraseña. Conserva la configuración del backend y sus secretos por separado.

En PowerShell, sustituye las rutas y `gym_app` por el directorio privado y la base configurada en `DB_URL`. Evita ejecutar migraciones o cambios de estructura durante la copia. `--single-transaction` toma una instantánea de las tablas InnoDB y `--result-file` escribe el SQL directamente en el archivo, preservando la codificación.

```powershell
$mysqlBin = 'D:\wamp64\bin\mysql\mysql8.4.7\bin'
$backupDir = 'D:\GymApp-Respaldos'
$origen = 'gym_app'
$marca = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssfff')
$archivo = Join-Path $backupDir "${origen}-${marca}.sql"
$parcial = "$archivo.parcial"

& "$mysqlBin\mysqldump.exe" --no-defaults --login-path=gymapp-backup --default-character-set=utf8mb4 `
  --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-add-drop-table `
  "--result-file=$parcial" $origen
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $parcial) -or (Get-Item -LiteralPath $parcial).Length -eq 0) {
  throw 'Falló la copia. Descarta el archivo parcial y conserva la última copia verificada.'
}
Move-Item -LiteralPath $parcial -Destination $archivo
(Get-FileHash -Algorithm SHA256 -LiteralPath $archivo).Hash |
  Set-Content -Encoding ascii -LiteralPath "$archivo.sha256"
```

## Restaurar en una base nueva

Confirma que `gymapp-restore` apunta al servidor de restauración. Usa una base nueva en cada intento. El `CREATE DATABASE` falla si ya existe. El respaldo usa el nombre del esquema como argumento de `mysqldump`, por lo que el cliente puede cargarlo en el esquema nuevo que le indiques.

```powershell
$destino = 'gym_app_restauracion'
$esperado = (Get-Content -Raw -LiteralPath "$archivo.sha256").Trim()
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archivo).Hash -ne $esperado) {
  throw 'El archivo de respaldo no coincide con su huella SHA-256.'
}

& "$mysqlBin\mysql.exe" --no-defaults --login-path=gymapp-restore "--execute=CREATE DATABASE $destino CHARACTER SET utf8mb4"
if ($LASTEXITCODE -ne 0) { throw 'No se creó una base de destino nueva.' }

$carga = Start-Process -FilePath "$mysqlBin\mysql.exe" `
  -ArgumentList @('--no-defaults', '--login-path=gymapp-restore', '--default-character-set=utf8mb4', "--database=$destino") `
  -RedirectStandardInput $archivo -NoNewWindow -Wait -PassThru
if ($carga.ExitCode -ne 0) { throw 'La carga falló. Conserva el respaldo y repite en otra base vacía.' }
```

## Comprobar que se recuperó

1. Compara la versión de `flyway_schema_history`, los recuentos y una muestra de relaciones entre rutinas, sesiones, series y valores personalizados con la referencia de la copia.
2. Arranca una instancia privada de Spring Boot del mismo commit con `DB_URL` apuntando al esquema restaurado. Comprueba `/actuator/health`, vuelve a iniciar sesión con una cuenta de prueba y verifica perfil, entrenamiento, series, valores personalizados y recuperación.
3. Registra cuándo se tomó y se probó la copia, la versión de MySQL, la versión de Flyway, su huella y el resultado. Conserva la última copia verificada hasta que la siguiente también se haya restaurado correctamente.

## Resultado del ensayo local

Se creó un perfil ficticio desde la API y se guardaron una rutina, un ejercicio propio, dos columnas, un entrenamiento con series completas e incompletas, una marca de borrado y un check-in. El respaldo se restauró en otro esquema de MySQL 8.4.7. Coincidieron las filas de las 18 tablas al comparar exportaciones ordenadas por clave primaria. El destino conservó las dos vistas y las 12 migraciones de Flyway.

Spring Boot arrancó con el esquema restaurado y el inicio de sesión devolvió la misma cuenta y perfil. Coincidieron siete lecturas de la API, entre ellas la exportación, el entrenamiento finalizado con sus valores personalizados, la marca de borrado y el check-in. El ensayo usó dos esquemas con datos ficticios separados de la base de los teléfonos.

Referencia de MySQL 8.4 para la [copia con `mysqldump`](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html), la [carga de respaldos SQL](https://dev.mysql.com/doc/refman/8.4/en/reloading-sql-format-dumps.html) y las [credenciales con `mysql_config_editor`](https://dev.mysql.com/doc/refman/8.4/en/mysql-config-editor.html).
