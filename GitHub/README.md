# App de registro de entrenamiento

Monorepo con dos proyectos:

| Carpeta | Tecnología | Qué es |
| --- | --- | --- |
| `backend/` | Spring Boot 4.1 · Java 25+ · Maven (wrapper incluido) | API REST |
| `frontend/` | Angular 22 · Ionic 9 · Capacitor 8 | App móvil y web |

## Backend

```bash
cd backend
./mvnw spring-boot:run
```

Arranca en http://localhost:8080. Comprobación rápida: http://localhost:8080/actuator/health

No hace falta instalar Maven: `mvnw` (o `mvnw.cmd` en Windows) lo descarga solo.
En desarrollo usamos MySQL 8.4 de Wamp en el puerto 3306 y la base `gym_app`.
Flyway aplica las migraciones V1 a V13 al arrancar. La tabla de cuentas es `usuario`.

Consulta el procedimiento de [respaldo y restauración de MySQL](RESPALDO_MYSQL.md).
Para comprobar el backend en Windows, ejecuta `./mvnw.cmd test` desde `backend` con JDK 25.
Las pruebas de cuentas usan transacciones que se revierten al terminar.
Consulta el [encargo de frontend](../GRAVITY.md) para integrar el registro y el login.

### Cuentas (RF-01)

| Método | Ruta | Qué hace |
| --- | --- | --- |
| POST | `/api/auth/registro` | Crear cuenta con nombre, correo, contraseña y nivel |
| POST | `/api/auth/login` | Iniciar sesión con correo y contraseña |
| POST | `/api/auth/google` | Entrar o crear cuenta con Google (ID token) |
| GET | `/api/cuenta` | Datos de la cuenta (requiere `Authorization: Bearer <token>`) |
| PUT | `/api/cuenta/perfil` | Reemplazar el perfil completo |
| PATCH | `/api/cuenta/perfil` | Modificar solo los campos enviados |
| DELETE | `/api/cuenta` | Borrar la cuenta (se anonimiza y se libera el correo) |
| POST | `/api/cuenta/google` | Vincular Google a la cuenta con sesión iniciada |

Las contraseñas se almacenan como hashes BCrypt y la sesión usa un JWT de 30 días.
Variables de entorno para producción: `JWT_SECRET` (mínimo 32 caracteres),
`GOOGLE_CLIENT_IDS` y `CORS_ORIGENES`.

### Gestión del perfil (RF-02 y RF-03)

Usa `Authorization: Bearer <token>` para consultar y editar la cuenta. El servidor identifica al usuario por el JWT. Para cargar el perfil usa `GET /api/cuenta`. Tanto PUT como PATCH devuelven la cuenta actualizada con estado 200.

| Campo | Valores admitidos |
| --- | --- |
| nombre | Texto con contenido, hasta 100 caracteres |
| nivel | PRINCIPIANTE, INTERMEDIO o AVANZADO |
| pesoCorporalKg | Número de 20 a 400 con hasta dos decimales, opcional |
| objetivo | Texto de hasta 100 caracteres, opcional |
| diasPorSemana | Entero de 1 a 7, opcional |

Para guardar solo el peso y borrar el objetivo, envía este cuerpo a `PATCH /api/cuenta/perfil`.

```json
{"pesoCorporalKg": 72.5, "objetivo": null}
```

PATCH conserva los campos omitidos y acepta `null` para vaciar los opcionales. Rechaza un objeto vacío o campos ajenos al perfil, incluidos `id` y `email`. PUT requiere nombre y nivel y vacía los opcionales omitidos. La app puede seguir usando PUT para guardar el formulario completo.

Spring MVC recibe los cambios. Jakarta Validation comprueba el perfil antes de guardarlo con JPA en la tabla `usuario` de MySQL. Si falla la validación, se devuelve 400 con el campo `mensaje` y se descarta toda la modificación. Una sesión ausente, inválida o de una cuenta eliminada devuelve 401.

`DELETE /api/cuenta` elimina en una transacción los datos asociados a la cuenta en MySQL y conserva una marca anonimizada para bloquear los tokens y reservar el UUID anterior. Consulta el [contrato de eliminación y sincronización](ELIMINACION.md).

### Sincronización de rutinas (RF-08)

El [contrato de rutinas](RUTINAS.md) describe los UUID, el orden de los ejercicios, los reintentos y los conflictos. Spring JDBC guarda cada plantilla completa en una transacción de MySQL. Todas las rutas requieren el token de la cuenta.

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/rutinas` | Lista completa de la cuenta con marcas de borrado |
| GET | `/api/rutinas/{id}` | Estado de una plantilla |
| PUT | `/api/rutinas/{id}` | Crea con versión 0 o reemplaza con la versión recibida |
| DELETE | `/api/rutinas/{id}?version=1` | Borrado lógico con control de versión |

### Sesiones y series

La [API de sesiones](SESIONES.md) permite crear, recuperar y borrar entrenamientos completos por cuenta. Usa `GET /api/sesiones`, `GET /api/sesiones/{id}`, `PUT /api/sesiones/{id}` y `DELETE /api/sesiones/{id}?version=1`. Admite sesiones libres, sesiones con rutina, series incompletas y entrenamientos en curso. El contrato documenta formatos, límites, UTC y conflictos para OpenCode.

Para descargar historiales grandes, empieza con `GET /api/sesiones?limite=50` y continúa con el cursor devuelto hasta la última página.

### Ejercicios propios

`/api/ejercicios/propios` sincroniza las fichas de cada cuenta con UUID de SQLite, versiones y borrado lógico. Consulta las rutas, el mapeo de «No sé» y el orden de descarga y subida en el [contrato para OpenCode](EJERCICIOS.md).

### Columnas personalizadas

`/api/columnas` sincroniza las definiciones numéricas o de texto de la cuenta. Los valores se editan y recuperan dentro de cada serie mediante la API de sesiones. Consulta el [contrato para OpenCode](COLUMNAS.md).

### Historial y volumen

`GET /api/progreso/ejercicios/{id}/historial` recupera series completadas por ejercicio. `GET /api/progreso/volumen` devuelve tonelaje, repeticiones y series directas y efectivas por músculo para el período solicitado. Consulta el [contrato de progreso](PROGRESO.md).

`GET` y `PUT /api/recuperacion/{musculoId}` permiten consultar y responder un check-in por período. Las preguntas distinguen principiantes de intermedios y avanzados. Consulta el [contrato de recuperación](RECUPERACION.md).

### Importación y exportación de entrenamientos

`GET /api/entrenamientos/exportacion` descarga los entrenamientos en JSON y `PUT /api/entrenamientos/importaciones/{id}` los copia en la cuenta activa con reintentos seguros. El [contrato de portabilidad](PORTABILIDAD.md) describe el archivo y su integración con el asistente Excel/CSV.

### Activar el inicio de sesión con Google

1. En [Google Cloud Console](https://console.cloud.google.com/) crea un proyecto y configura
   la pantalla de consentimiento de OAuth.
2. En **Credenciales**, crea dos ID de cliente de OAuth:
   - **Aplicación web** (para el navegador y como "server client" de Android).
   - **Android**, con el paquete `com.gymapp.registro` y la huella SHA-1 del certificado
     (para pruebas: `keytool -list -v -alias androiddebugkey -keystore %USERPROFILE%\.android\debug.keystore -storepass android`).
3. Pon el ID de tipo web en `frontend/src/environments/environment*.ts` (`googleWebClientId`).
4. Arranca el backend con `GOOGLE_CLIENT_IDS=<id-web>,<id-android>`.

## Frontend

```bash
cd frontend
npm start
```

Abre http://localhost:4200.

### Android

#### Live Reload por USB en Windows

La aplicación **Gym App Live** usa un identificador propio, `com.gymapp.registro.live`. Se puede instalar junto a Gym App. Su SQLite y sus preferencias son independientes, pero ambas pueden acceder al mismo backend. Usa una cuenta de prueba.

1. Enciende MySQL de Wamp y Spring Boot en la PC (puerto 8080, JDK 25). Conecta un único Android con cable de datos, habilita la depuración USB y autoriza tu computadora.
2. Con `APK/GymApp-Live.apk` disponible, abre `Gym-App-Live.cmd` en la raíz del repositorio. Arranca Angular si hace falta, conecta el puerto 8100 con ADB, instala la app Live si falta y la abre. Después de desconectar el USB, vuelve a ejecutar el archivo para restablecer el enlace.
3. Guarda los cambios de Ionic Angular. La vista se actualiza mientras estén activos el servidor y el enlace USB. Puedes probar la versión web en [localhost](http://127.0.0.1:8100). El proxy de desarrollo envía /api a Spring Boot. No se necesita abrir el firewall ni compartir Wi-Fi.

Usamos Ionic Angular 9, CLI de Ionic 7.2.1, Capacitor 8.6.2, Angular CLI, Android SDK Platform Tools (ADB), Gradle y Eclipse Temurin 21. La recarga usa Angular CLI y el WebView de Capacitor. Para detener un servidor iniciado en la consola pulsa Ctrl+C.

#### Regenerar las APK

Desde `GitHub/frontend` con PowerShell, dependencias instaladas y el SDK indicado en `android/local.properties`. Los cambios nativos o de plugins requieren recompilar. Los comandos solo cambian Java en esta terminal.

```powershell
$env:JAVA_HOME = "$HOME/.jdks/gymapp-21"
$env:ANDROID_HOME = "$HOME/Android/sdk"
$env:Path = "$env:JAVA_HOME/bin;$env:ANDROID_HOME/platform-tools;$env:Path"
New-Item -ItemType Directory -Force ../../APK | Out-Null
npm.cmd run android
if ($LASTEXITCODE) { throw "Error de compilación o sincronización" }
./android/gradlew.bat -p android :app:assembleDebug
if ($LASTEXITCODE) { throw "Error de compilación Android" }
Copy-Item android/app/build/outputs/apk/debug/app-debug.apk ../../APK/GymApp-auth-debug.apk
./android/gradlew.bat -p android :app:assembleDebug -PgymLive
if ($LASTEXITCODE) { throw "Error de compilación Live" }
Copy-Item android/app/build/outputs/apk/debug/app-debug.apk ../../APK/GymApp-Live.apk
node scripts/live.mjs --install
```

La variante normal incluye la web compilada. Solo el modo debug con `-PgymLive` aplica los recursos de `android/app/src/live`. Las APK son archivos locales excluidos de Git.

#### Proyecto nativo

El proyecto nativo está en `frontend/android` (id de la app: `com.gymapp.registro`).
Requiere Android Studio, que trae el SDK de Android, un JDK 21 y el emulador.

Cada vez que cambies la app, compila y copia los archivos al proyecto Android:

```bash
npm run android
```

Después, en Android Studio pulsa ▶ (Run) con tu teléfono conectado por USB
(con la depuración USB activada) o con un emulador.

La app guarda todo en una base SQLite dentro del teléfono (en el navegador usa sql.js
guardado en IndexedDB). El esquema está en `src/app/core/db/esquema.ts` y el catálogo de
patrones y ejercicios en `src/assets/catalogo.json`.

Si cambias el catálogo en el backend (nueva migración de Flyway), arranca el backend una vez
para aplicarla y regenera el catálogo de la app con MySQL encendido:

```bash
npm run catalogo
```

## Hecho

- Base de datos del servidor en Wamp con MySQL, JPA, Spring JDBC y Flyway (migraciones V1 a V12).
- Base SQLite en la app, con el mismo catálogo e IDs que el servidor.
- Crear cuenta e iniciar sesión con correo, guardadas en MySQL; sesión que se mantiene al cerrar la app (RF-01).
- Nivel elegido al crear la cuenta y editable en Mi cuenta (RF-02).
- Mi cuenta: peso corporal, objetivo y días por semana (RF-03); los cambios hechos sin internet se envían al volver la conexión.
- Borrar la cuenta y sus datos, en el servidor y en el teléfono (RNF-07).
- Lo registrado en el teléfono antes de tener cuenta pasa a la cuenta al entrar.
- Inicio de sesión y vinculación con Google listos en código; falta crear los ID de cliente en Google Cloud.
- Rutinas con ejercicios en orden, día y series objetivo (RF-08).
- Registro de series con peso, reps, RIR y check, editando la sesión en vivo (RF-09, RF-11, RF-13).
- Comparativa con la última vez: serie anterior, meta, Superado / Mantenido / Por debajo por 1RM estimado y barra de volumen (RF-14 a RF-17).
- Acción articular la primera vez que se registra cada ejercicio, según el nivel (RF-06).

## Pendiente

- Temporizador de descanso (RF-12) e integración en la app de historial y gráficas (RF-18) y columnas personalizadas (RF-10).
- Integrar importación y exportación de Excel/CSV en la app (RF-27, RF-28).
- Verificar la integración móvil de rutinas con dos instalaciones. Integrar la API de sesiones y series con la cola de cambios local.
- Apple (iPhone), más adelante.
- Textos en archivos de idioma (RNF-13).
