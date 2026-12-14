---
source:
  start:
    "db66a3082a8aaf6b"
  "#where-your-secrets-live":
    "5130f5fde9ccc432"
  "#keep-a-secret":
    "b7dcb4bb45ef7e5d"
  "#when-a-crewmate-needs-one-you-have-not-kept":
    "2d0a0e30b49fc07e"
  "#copy-a-value":
    "1cc54d3483dc7550"
  "#allow-a-use":
    "b30feafe695be6d4"
  "#saved-decisions":
    "764dcaf5f8b2a097"
  "#approve-from-your-phone":
    "891d80216ffce79a"
  "#move-secrets-from-another-tool":
    "7b2810b82d0fe005"
  "#keys-for-your-integrations":
    "c72fde7454e5ffb9"
  "#use-history-and-backups":
    "b44ee82ee559b556"
  "#when-your-computer-cannot-confirm-you":
    "74f5e2a158b80ce3"
  "#when-secrets-cannot-open":
    "8afb7d7f8c1f1271"
  "#signed-in-sites":
    "3555cb855578838e"
  "#when-your-first-mate-moves":
    "eb30b42b53a84d06"
title: Secretos
description: Guarda las contraseñas y claves que necesita tu tripulación, permite cada uso en una tarjeta y mira qué las usó.
---

Secretos guarda las contraseñas y claves que tu tripulación necesita para su trabajo, como la clave que publica tu sitio web.
Un tripulante usa un secreto por su nombre, y solo después de que permites ese uso.
Cada valor va directamente a Secretos en tu computadora: ni el primer oficial ni la tripulación lo reciben, y se queda oculto salvo que lo copies tú mismo.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Configuración, sección Secretos: tres secretos protegidos, la clave de correo del boletín para Production, la contraseña de la base de datos de la tienda para Staging y la clave del servicio del tiempo para Personal, ninguno usado todavía, la fila de la contraseña de la base de datos de la tienda abierta en Copy value, Replace y Forget, con Search secrets, Add secret, Move from another tool y Access, history &amp; recovery, y una lista Signed-in sites vacía debajo." width="1164" height="596" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Configuración, sección Secretos: tres secretos protegidos, la clave de correo del boletín para Production, la contraseña de la base de datos de la tienda para Staging y la clave del servicio del tiempo para Personal, ninguno usado todavía, la fila de la contraseña de la base de datos de la tienda abierta en Copy value, Replace y Forget, con Search secrets, Add secret, Move from another tool y Access, history &amp; recovery, y una lista Signed-in sites vacía debajo." width="1164" height="596" />

## Dónde viven tus secretos {#where-your-secrets-live}

Abre **Configuración** y luego **Secretos**, o busca **Abrir Secretos** en la búsqueda de comandos.

**Secretos protegidos** enumera cada secreto por su nombre y su lugar, y dice qué tarea lo usó por última vez, y cuándo.
**Buscar secretos** encuentra uno por su nombre, su lugar o la tarea que lo usó por última vez.

En una Mac, la línea debajo de la lista dice «Se guardan en esta computadora. Tu tripulación los usa pero nunca los ve, salvo que copies uno».
En Linux y Windows, dice que tu tripulación solo los usa con tu aprobación, pero que cualquier programa que ejecutes puede alcanzarlos mientras el almacén de secretos de tu sistema esté desbloqueado.

Los secretos se quedan en la computadora donde vive tu primer oficial.
En una computadora que controla a tu primer oficial desde otro lugar, **Configuración** y luego **Secretos** muestra los mismos secretos.
Ahí puedes agregar, reemplazar y olvidar un secreto, terminar un acceso, revisar o cancelar una petición en espera, y exportar o eliminar el **Historial de uso**.
**Desbloquear o volver a revisar**, **Copia de seguridad y restauración**, **Empezar de nuevo** y configurar dispositivos que aprueban se quedan en la computadora donde vive tu primer oficial.
Si el almacén de secretos de tu primer oficial es GNOME Keyring en Linux, también puedes desbloquearlo o configurarlo desde allí ([Cuando Secretos no se abre](#when-secrets-cannot-open)).
**Copiar valor** también funciona en una ventana vinculada de Mac configurada para aprobar, tras confirmar con Touch ID en ese Mac.
Una ventana enlazada de una Mac o una PC con Windows ya configurada para aprobar te permite quitar una decisión guardada o detener las aprobaciones de un dispositivo con Touch ID, la contraseña o Windows Hello de esa computadora.
Los cambios en secretos, accesos e historial de uso aparecen en **Actividad** con el nombre de la computadora.

## Guardar un secreto {#keep-a-secret}

1. Elige **Agregar secreto**.
2. Dale un **Nombre**, como «Despliegue del sitio web».
3. Pega el valor en **Valor del secreto**.
4. Si guardas dos secretos con el mismo nombre, distínguelos con **Lugar (opcional)**, como staging o production.
5. Elige **Guardar secreto**.

El valor se queda oculto después de guardarlo.
Solo lo recibe un uso que permitas, salvo que lo copies tú mismo.
Abre la fila de un secreto para [copiar su valor](#copy-a-value), **Reemplazarlo** u **Olvidarlo**.
Olvidar lo quita de la computadora donde vive tu primer oficial, pero no desactiva la clave donde se creó.

### Cuando un tripulante necesita uno que no has guardado {#when-a-crewmate-needs-one-you-have-not-kept}

Un tripulante que necesita un secreto que no has guardado lo pide por su nombre, nunca por su valor.
Infinitary pone entonces su propia tarjeta, como «¿Añadir Despliegue del sitio web a Secretos?», con el motivo del tripulante en sus propias palabras.
Cuando tienes que crear o encontrar el secreto tú mismo, la tarjeta también muestra **Cómo conseguirlo**: los pasos, nombres o lugares que el tripulante preparó para este caso, y una línea que dice quién los escribió.
Revisa cada dirección que muestra antes de iniciar sesión ahí.

Escribe o pega cada valor en el campo oculto que Infinitary dibuja en la tarjeta, y luego elige **Guardar secreto**.
**No guardar** no guarda nada.
El tripulante recibe el nombre del secreto, nunca su valor, y cada uso sigue preguntándote.

Escribe un secreto solo en un campo que dibuje Infinitary, nunca en el campo de respuesta de una tarjeta ni en tu cuadro de mensaje.

## Copiar un valor {#copy-a-value}

Cuando necesitas tú mismo un valor, por ejemplo para pegar una clave en un sitio web, abre la fila del secreto y elige **Copiar valor**.
En la computadora del primer oficial, macOS acepta Touch ID o tu contraseña, Linux solicita tu contraseña y Windows acepta Windows Hello o tu contraseña de Windows.
En una ventana vinculada de Mac configurada para aprobar, se requiere Touch ID en ese Mac; la contraseña no confirma esa copia.

El valor va solo al portapapeles de la computadora en la que confirmaste la copia.
En una Mac y en Windows, no viaja a tus otros dispositivos.
En Linux, una herramienta de historial del portapapeles podría conservarlo de todos modos, y la fila lo dice.

La fila dice entonces «Copiado. Sale del portapapeles a las» y una hora, 90 segundos después de la copia.
Infinitary lo borra entonces, o cuando eliges **Borrar ahora**, o cuando sales de Infinitary.
Si desde entonces copiaste otra cosa, deja tu portapapeles como está.

En la computadora del primer oficial, la fila del secreto y el [Historial de uso](#use-history-and-backups) muestran **Copiado por ti**. En un Mac vinculado, la fila muestra cuándo autorizaste la copia y el historial indica qué Mac la autorizó, no si el valor llegó a su portapapeles.
Si tu computadora no puede confirmar que eres tú, el botón está desactivado y la fila dice por qué.

Tu primer oficial nunca copia un valor.
Pídele uno, y te trae una tarjeta, como «Abrir Despliegue del sitio web en Secretos», cuyo botón **Abrir Secretos** te abre la fila de ese secreto.

## Permitir un uso {#allow-a-use}

Cuando un tripulante quiere usar un secreto, Infinitary pone una tarjeta, como «¿Dar la clave de App Store Connect a python3?», con la tarea que lo pidió encima del título.
La tarjeta dice exactamente qué lo recibiría:

- **Secreto**: cada secreto, y el nombre con el que lo recibe el programa.
- **Ejecuta**: el comando exacto.
- **Motivo del tripulante**: el motivo del tripulante, con sus propias palabras.

**Todo lo que se comprobó** enumera lo que Infinitary comprobó sobre el programa, y lo que no pudo comprobar.
Luego elige:

- **Solo esta vez** da el secreto solo a esta ejecución.
- **Permitir para esta tarea** lo da a esta ejecución, y deja que el mismo programa, como python3, vuelva a usar el mismo secreto en esa tarea con cualquier argumento o script.
  Dura hasta que la tarea se cierra, Infinitary se reinicia, reemplazas el secreto o pulsas **Terminar acceso** en la fila del secreto en Configuración → Secretos.
  Solo se ofrece en la ventana de la computadora donde está tu primer oficial, y nunca para un secreto configurado para preguntar cada vez.
  Cuando el programa se ejecuta en otra computadora que ejecuta trabajo, cubre solo las ejecuciones de ese programa desde esa tarea en esa computadora, y la línea junto al botón nombra la computadora.
- **Permitir siempre** lo da a esta ejecución y guarda esta ejecución exacta, para cualquier tarea: el mismo programa, archivos, argumentos y carpeta.
  Una ejecución dentro de la copia de trabajo de una tarea se guarda por su lugar en el proyecto, así que otra tarea del mismo proyecto puede ejecutarla sin cambios.
  Cualquier diferencia vuelve a preguntar.
- **Ahora no** lo rechaza, y la próxima ejecución vuelve a preguntar.

Una línea encima de los botones dice hasta dónde llega cada uno.

Cada permiso te pide confirmar primero: en una Mac con Touch ID o tu contraseña, en Linux con tu contraseña, y en Windows con Windows Hello o tu contraseña de Windows.
Lo que recibe un secreto puede guardarlo.
Permitir nunca aprueba una acción aparte, como desplegar o enviar algo.
El tripulante se entera de cuándo empieza su programa, para seguir trabajando, y de si la ejecución terminó, nunca de lo que imprimió.
Una petición te espera mientras su tarea siga abierta, así que puedes responderla horas después.
Si mientras tanto cambió algo que usaría, como el programa o el secreto, Infinitary no ejecuta nada y el tripulante vuelve a preguntar.
Un tripulante que vuelve a pedir el mismo secreto actualiza la tarjeta en espera en lugar de añadir otra.
Si Infinitary se cierra mientras una petición espera o su programa se ejecuta, el tripulante se entera de cómo terminó cuando Infinitary vuelve a abrirse.

Mientras una petición espera, Configuración → Secretos la muestra arriba, con **Revisar la petición** para abrir su tarjeta.

## Decisiones guardadas {#saved-decisions}

Abre **Acceso, historial y recuperación** debajo de la lista de secretos, y luego **Decisiones guardadas**.
Cada decisión que guardaste con **Permitir siempre** aparece como una frase.

Solo guardas una decisión en la tarjeta de una petición.
Aquí puedes **Quitar** una: tu computadora te pide confirmar, y la tripulación vuelve a preguntarte antes de su próximo uso.

## Aprobar desde tu teléfono {#approve-from-your-phone}

Puedes permitir un uso desde tu iPhone o iPad mientras estás lejos de tu computadora.

1. En Configuración → **Dispositivos**, activa **Aprueba usos de secretos** en la fila de tu teléfono.
2. Abre Infinitary en el teléfono, que entonces muestra su código.
3. Elige **Comparar códigos**, y comprueba que el código de la tarjeta de tu computadora coincide con el de la Configuración del teléfono.
4. Elige **Confirmar y permitir** en tu computadora, que te pide confirmar.

A partir de entonces, la tarjeta de una petición en el teléfono ofrece **Solo esta vez** y **Ahora no**.
Cada permiso pide Face ID, Touch ID o el código del teléfono.
Una decisión que siempre permite una ejecución, o que la permite para una tarea, solo se toma en tu computadora.
Una Mac que controla a tu primer oficial desde otro lugar también puede aprobar usos, configurada de la misma forma desde su fila.
También puede hacerlo una PC con Windows, con Windows Hello en cada permiso.
Si Windows Hello no está configurado en esa PC, su fila indica que primero lo configures allí; tu contraseña de Windows nunca aprueba en su lugar.

Para dejar de hacerlo, desactiva el interruptor, o elige **Dejar de aprobar** en **Dispositivos que aprueban**, en **Acceso, historial y recuperación**.

## Traer secretos de otra herramienta {#move-secrets-from-another-tool}

Si guardas secretos en otra herramienta, como Automic Vault, un archivo .env o el Llavero de tu Mac, un tripulante puede traerlos a Secretos sin ver ningún valor.

1. Elige **Traer de otra herramienta** en Configuración → Secretos, o **Traer secretos de otra herramienta** en la búsqueda de comandos.
2. Tu cuadro de mensaje empieza la petición a tu primer oficial; nombra la herramienta y envíala.
3. El tripulante pone una tarjeta, como «¿Traer 3 secretos de Automic Vault?», que nombra el comando que ejecuta o el archivo que lee, y por qué.
4. Marca cada secreto que quieras guardar, y luego elige **Traer a Secretos**, o **No traer**.

Infinitary ejecuta el comando o lee el archivo por sí mismo, y solo guarda lo que marcas.
Para un archivo como un .env, **Leerlo** enumera primero los nombres que contiene.
El tripulante recibe nombres, nunca un valor, y la copia de la otra herramienta se queda como está.
Puedes elegirlos en la ventana de Infinitary de la computadora donde vive tu primer oficial, o en la tarjeta de tu iPhone o iPad.
Cuando el comando necesita una clave que guarda Secretos, como la clave de desbloqueo de tu bóveda, **Traer a Secretos** te pide confirmar donde lo eliges, como lo hace un permiso: un teléfono, un Mac o una PC con Windows necesita tener activado **Aprueba usos de secretos** primero.

Si la herramienta está en otra de tus computadoras que hacen trabajo, nombra esa computadora en tu petición, y un tripulante que trabaja allí trae los secretos desde ella.
La tarjeta sigue apareciendo en la computadora donde vive tu primer oficial, con una línea **En la computadora** que nombra la computadora donde se ejecuta el comando.
Cuando eliges **Traer a Secretos**, esa computadora ejecuta el comando y envía solo los secretos que marcaste, una vez, por la conexión entre tus computadoras.
**Leerlo** envía una vez cada valor que contiene el archivo, para que la tarjeta pueda enumerar sus nombres, y Secretos sigue guardando solo lo que marcas.

## Claves de tus integraciones {#keys-for-your-integrations}

Cuando inicias sesión en Google o en un servidor MCP, o agregas un servidor MCP con claves, en Configuración → **Integraciones**, Infinitary guarda esas claves en Secretos.
También guarda el secreto del cliente de Google que configuras ahí.
Secretos las enumera con **Gestionar en Integraciones** en lugar de Reemplazar y Olvidar.
La clave de un servidor también ofrece **Copiar valor**; la entrada de un inicio de sesión, no.
Infinitary las usa sin preguntar, porque iniciar sesión, o agregar el servidor con sus claves, fue tu consentimiento.
Tu tripulación no puede verlas ni pedir usarlas.
Cierra sesión, o quita el servidor, en Integraciones para olvidarlas.
Consulta [Integraciones](/es/integrations/).

## Historial de uso y copias de seguridad {#use-history-and-backups}

**Historial de uso** enumera cada uso: qué secretos, el motivo, el programa, cómo se permitió y cómo terminó, nunca un valor.
Se queda hasta que lo eliminas, con **Exportar historial** y **Eliminar historial**.

**Copia de seguridad y restauración** tiene **Guardar copia de seguridad cifrada**, que guarda una copia cifrada y una clave de recuperación aparte.
Guárdalas por separado: cualquiera que tenga las dos puede leer los valores guardados, y la clave no se puede restablecer.
**Restaurar desde una copia de seguridad** reemplaza tus valores guardados, y borra las decisiones guardadas, las aprobaciones de teléfonos y el acceso temporal.

## Cuando tu computadora no puede confirmar que eres tú {#when-your-computer-cannot-confirm-you}

Algunas computadoras no tienen forma de confirmar que eres tú, como una computadora Linux que ejecuta la AppImage.
Allí, Secretos sigue guardando los inicios de sesión de **Integraciones**, pero no se puede permitir ningún uso nuevo de tu tripulación.
Un aviso arriba de la sección Secretos lo dice, y cómo cambiarlo, por ejemplo instalando el paquete .deb, .rpm o Arch.
**Agregar secreto** y **Traer de otra herramienta** quedan desactivados, y también **Aprueba usos de secretos** en Configuración → **Dispositivos**, **Quitar** en **Decisiones guardadas** y **Dejar de aprobar**.
Un uso que guardaste con **Permitir siempre** sigue ejecutándose.
Si un teléfono, Mac o PC con Windows ya aprueba usos de secretos, la sección lo nombra, y también cada uso en espera: permite cada uso una vez desde allí, y **Agregar secreto** y **Traer de otra herramienta** siguen activados.
Si una ventana enlazada de Mac o de PC con Windows ya puede aprobar, Quitar y Dejar de aprobar vuelven a estar disponibles en Secretos del primer oficial.
Responde la pregunta allí y abre Secretos en la computadora indicada para confirmar con su Touch ID, contraseña o Windows Hello.

## Cuando Secretos no puede abrirse {#when-secrets-cannot-open}

Si el almacén de secretos de tu computadora está bloqueado, Secretos muestra **Almacenamiento bloqueado**, con **Desbloquear o volver a revisar**.
Las peticiones siguen esperando hasta que se abra.

En Linux, si el almacén de secretos aún no tiene llavero, Secretos muestra **Sin llavero**, con **Configurar llavero**: tu sistema te pide, en el propio ordenador Linux, la contraseña del nuevo llavero; elige tu contraseña de inicio de sesión para que el llavero se abra cada vez que inicies sesión.
Si no hay ningún almacén de secretos en marcha, Secretos muestra **Sin almacén de secretos**: instala GNOME Keyring, o activa el almacén de secretos en KWallet o KeePassXC, y pulsa **Comprobar de nuevo**.
Una tarjeta que te pide añadir un secreto muestra el mismo paso en lugar de **Guardar secreto**.

Si tu primer oficial vive en una computadora Linux sin pantalla, el aviso del propio almacén de secretos no tiene dónde mostrarse.
Si ese almacén es GNOME Keyring, abre **Configuración** y luego **Secretos** en la computadora desde la que controlas a tu primer oficial: **Configurar llavero** pide dos veces una contraseña de llavero nueva, y **Desbloquear** pide la contraseña del llavero.
La contraseña va una sola vez a la computadora sin pantalla y no se guarda en ningún sitio.
Con otro almacén de secretos, Secretos dice que solo la propia pantalla de esa computadora lo abre.

Si Infinitary ya no puede leer lo que guardó, Secretos muestra **Se necesita recuperación** y no permite ningún uso.
**Opciones de recuperación** abre **Copia de seguridad y restauración**, para restaurar desde una copia de seguridad.
**Empezar de nuevo** borra tus secretos guardados, las decisiones guardadas, las aprobaciones de teléfonos y el acceso temporal, y no se puede deshacer.
En una computadora que no puede confirmar que eres tú, **Restaurar desde una copia de seguridad** y **Empezar de nuevo** están desactivados, y el aviso dice qué cambiar para que esa computadora pueda confirmarte.

## Sitios con sesión iniciada {#signed-in-sites}

El pie de Secretos enumera **Sitios con sesión iniciada**: los sitios en los que iniciaste sesión en el navegador de una tarea.
Se quedan en el perfil del navegador de esa computadora, no en el almacenamiento protegido.
Consulta [El navegador de la tripulación](/es/the-crews-browser/#signed-in-sites).

## Cuando tu primer oficial se muda {#when-your-first-mate-moves}

Cuando tu primer oficial se muda a otra computadora, tus secretos se van con él.
Pulsa **Mudar ahora** y confirma una vez en la computadora que deja: en una Mac con Touch ID o tu contraseña, en Linux con tu contraseña, y en Windows con Windows Hello o tu contraseña de Windows.
Pasan sellados para que solo la nueva computadora pueda abrirlos, y ahí no se pregunta nada.
Si el llavero de esa computadora está bloqueado cuando tu primer oficial arranca ahí, una tarjeta ahí te pide desbloquearlo y pulsar **Volver a intentar**.
Tus dispositivos que aprueban se mudan también, y una Mac que deja tu primer oficial pasa a ser uno de ellos.
Las decisiones guardadas empiezan vacías en la nueva computadora.
Si no confirmas, tu primer oficial se queda donde está.
Una computadora más antigua, o una que no puede guardarlos, no recibe ninguno: tus secretos se quedan entonces en la computadora que deja tu primer oficial, y vuelves a agregarlos en la nueva.

Una computadora que [guarda una copia de tu primer oficial](/es/your-other-computers/#keep-a-copy-on-another-computer) también puede guardar tus secretos.
Elige **Guardar los Secretos allí** en su lista **Listo para tomar el relevo**, en Configuración → **Dispositivos**, y luego confirma en esa misma computadora.
Si más adelante tu primer oficial se muda ahí, o [empieza desde esa copia](/es/your-other-computers/#take-over), se lleva los valores.
Si esa computadora ya guarda secretos propios, una tarjeta ahí pregunta qué conjunto usar.
No se lleva decisiones guardadas ni dispositivos que aprueban, así que cada uso vuelve a preguntarte y cada teléfono se vuelve a configurar.

Consulta también [Tus otras computadoras](/es/your-other-computers/#move-your-first-mate) y [Lo que sale de tu computadora](/es/what-leaves-your-computer/#secrets).
