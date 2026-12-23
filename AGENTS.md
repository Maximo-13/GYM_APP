# Trabajo compartido en GymApp

Codex se ocupa del backend y la base de datos. OpenCode se ocupa del frontend y retoma las tareas de Gravity en TAREAS.md, salvo que el usuario indique otro reparto.

OpenCode puede usar Build para implementar y ejecutar pruebas, Explore para localizar código y un revisor de solo lectura para detectar regresiones. La primera comprobación pendiente es verificar G4 contra la API real desde dos instalaciones. Codex prepara la API de sesiones y series. Ambos consultan el contrato existente antes de cambiar una integración.

Al terminar cada funcionalidad, ejecuta las pruebas correspondientes. Si pasan, haz un commit descriptivo y un push a la rama remota de seguimiento sin pedir otra confirmación. Comprueba que el commit llegó al remoto e informa del resultado y de las pruebas ejecutadas.

Revisa los cambios antes de publicar. Incluye únicamente los archivos o fragmentos de la funcionalidad y documenta las tecnologías utilizadas. Respeta los cambios locales y los archivos preparados por otros. Evita añadir todo el directorio de trabajo, publicar secretos o forzar el push.

Si fallan las pruebas, corrige el problema y repítelas antes de publicar. Si hay cambios remotos concurrentes, intégralos sin sobrescribir trabajo ajeno y vuelve a verificar el resultado.
