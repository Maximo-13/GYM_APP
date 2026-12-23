# Gravity · Registro e inicio de sesión por correo

Consulta primero el [plan compartido](TAREAS.md). Continúa con G1, G2 y G3 en ese orden. El encargo original se conserva como referencia.

Para G4 revisa el [contrato de sincronización de rutinas](GitHub/RUTINAS.md). Confirma que los ejemplos encajan con SQLite y registra cualquier diferencia antes de integrar. La API usa versiones por rutina y devuelve los borrados en el listado.

Trabaja solo en `GitHub/frontend` con Angular, Ionic y Capacitor. Codex se ocupa del backend y de MySQL. Prioriza el flujo funcional. Deja el rediseño global, Google y el análisis de video para otra etapa.

## Qué reutilizar

1. Revisa las pantallas existentes en `src/app/cuenta` y las rutas `/entrar`, `/crear-cuenta` y `/inicio`. Conserva los guardias de sesión.
2. Usa `CuentaService.registrar({ nombre, email, password, nivel })` y `CuentaService.entrar(email, password)`. El servicio gestiona el identificador local, el token y el perfil. Evita duplicar peticiones, guardar contraseñas o acceder directamente a MySQL.
3. Valida nombre de hasta 100 caracteres, correo válido y contraseña de registro de 8 a 72 caracteres. Ofrece PRINCIPIANTE, INTERMEDIO y AVANZADO. Permite mostrar u ocultar la contraseña y bloquea el doble envío mientras se procesa.
4. Tras el éxito, ve a `/inicio`. Comprueba que la sesión persista al reabrir y que al cerrar sesión se vuelva a `/entrar`. Conserva los entrenamientos locales.

## Contrato del backend

Usa ApiService y los archivos de entorno. En web la API local está en `http://localhost:8080`. En Android físico comprueba la IP Wi-Fi del PC, actualmente `192.168.18.8`, y usa la misma red. Para desarrollo con HTTP usa datos ficticios. Verifica `GET /actuator/health` antes de probar.

| Operación | Solicitud JSON | Éxito |
| --- | --- | --- |
| POST /api/auth/registro | nombre, email, password, nivel, id opcional (UUID) | 201 |
| POST /api/auth/login | email, password | 200 |
| GET /api/cuenta | Cabecera Authorization con Bearer y el token | 200 |

Registro y login devuelven `{ token, usuario, nueva }`. Muestra el campo `mensaje` del error cuando esté disponible. Distingue validación (400), credenciales incorrectas (401), correo duplicado (409) y falta de conexión.

## Publicación en GitHub

Sigue [las instrucciones compartidas](AGENTS.md). Al terminar cada funcionalidad del frontend, ejecuta las pruebas y la compilación. Cuando pasen, haz el commit y el push sin esperar otra autorización. Incluye solo tus cambios y su documentación. Verifica el commit en GitHub y comunica su identificador y las pruebas realizadas.

## Entrega

Prueba registro, cierre y reapertura, logout, login, errores y reintento sin conexión. Añade o ajusta pruebas, compila el frontend y prepara una APK de depuración identificable sin sobrescribir la anterior. Documenta cambios, tecnologías nuevas y pruebas realizadas. Indica qué falta verificar en un teléfono físico.
