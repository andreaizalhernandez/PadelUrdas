# Seguridad y privacidad: modelo sin inicio de sesión

## Decisión de producto
PadelUrdas debe seguir abriéndose sin contraseña ni registro. Esta versión conserva el endpoint de Apps Script público y no introduce una pantalla de autenticación.

## Qué protege esta mejora

- Los nombres de jugadoras se contrastan con las cuatro entradas configuradas en la hoja.
- Los marcadores deben ser enteros y respetar el formato de set admitido.
- Las fechas deben existir realmente y estar expresadas como YYYY-MM-DD.
- Las altas requieren identificadores e idempotencia persistente para evitar duplicados por reintentos.
- Las eliminaciones requieren una firma que debe coincidir con el contenido actual de la fila.
- Los borrados repetidos y los reintentos de altas de faltas son inocuos.
- Las operaciones del servidor se procesan bajo un bloqueo.
- El frontend conserva las escrituras rechazadas en una cola local y permite reintentarlas o descartarlas explícitamente.

## Límite que no se puede eliminar sin identidad

Una aplicación web pública y anónima no puede distinguir de forma fiable a las personas autorizadas de cualquier visitante que conozca la URL del servicio. Una clave puesta en config.js, en el HTML o en el JavaScript es visible para todos los usuarios y no es un secreto.

Con el despliegue actual de Apps Script como propietario y acceso para cualquier persona, el endpoint puede leer la hoja y ejecutar las acciones permitidas. Las validaciones limitan los datos que acepta el backend, pero no impiden que un tercero invoque operaciones válidas.

No almacenar información sensible en esta hoja. Para control de acceso real habrá que incorporar identidad externa (por ejemplo, Google Sign-In con verificación del token en el servidor) o migrar a un backend autenticado. Eso puede evitar una contraseña propia de PadelUrdas, pero sí requiere identificar a las personas.

## Despliegue

Después de actualizar `Codigo.gs`, publicar una nueva versión de la aplicación web de Apps Script. El frontend por sí solo no activa los cambios del backend.
