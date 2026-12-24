# Trabajo compartido en GymApp

Codex queda en pausa hasta que el usuario indique que vuelve al proyecto. El trabajo activo se reparte entre tres agentes:

- OpenCode retoma en la carpeta original los cambios locales de ejercicios propios y columnas personalizadas. Es responsable de su integración con SQLite y la cola de rutinas y sesiones y de comprobar la recuperación desde otra instalación.
- Gemini implementa las pantallas de progreso y recuperación sobre `GitHub/PROGRESO.md` y `GitHub/RECUPERACION.md`.
- AntiGravity implementa el asistente Excel/CSV sobre `GitHub/PORTABILIDAD.md`. La comprobación completa desde dos instalaciones se hace tras integrar ejercicios propios y columnas. Puede coordinar la comprobación de APK en teléfonos físicos si están disponibles.

Si un contrato existente bloquea una integración, AntiGravity diagnostica el problema en Spring Boot o MySQL. Las demás tareas nuevas de backend quedan pendientes.

Mientras OpenCode conserva los cambios locales, Gemini y AntiGravity parten de `origin/main` en carpetas de trabajo y ramas separadas. Cada uno desarrolla en sus archivos. Los cambios en rutas, navegación y `TAREAS.md` se integran de uno en uno para evitar pisar cambios. Consulta el contrato correspondiente antes de cambiar una integración.

Al terminar cada funcionalidad, ejecuta las pruebas correspondientes. Si pasan, haz un commit descriptivo y un push a la rama remota de seguimiento sin pedir otra confirmación. Comprueba que el commit llegó al remoto e informa del resultado y de las pruebas ejecutadas.

Revisa los cambios antes de publicar. Incluye únicamente los archivos o fragmentos de la funcionalidad y documenta las tecnologías utilizadas. Respeta los cambios locales y los archivos preparados por otros. Evita añadir todo el directorio de trabajo, publicar secretos o forzar el push.

Si fallan las pruebas, corrige el problema y repítelas antes de publicar. Si hay cambios remotos concurrentes, intégralos sin sobrescribir trabajo ajeno y vuelve a verificar el resultado.
