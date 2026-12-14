---
source:
  start:
    "f7e8a7ed6ca46fe3"
  "#the-computer-where-your-first-mate-lives":
    "4b2f3b5445024d6a"
  "#add-a-computer":
    "672695e1ba6e8f81"
  "#control-your-first-mate-from-another-computer":
    "6611076f89277d62"
  "#keep-several-first-mates":
    "decff17a7e449bcd"
  "#rename-a-computer":
    "b1feef273d5da84f"
  "#choose-what-a-computer-can-do":
    "37e42fd77672a165"
  "#a-computer-that-runs-work":
    "356750b387362295"
  "#disk-space-on-a-computer-that-runs-work":
    "3f75e051c41b4c21"
  "#move-a-task-to-another-computer":
    "459a5044ad06307a"
  "#files-on-another-computer":
    "d6e1536f63b7c2d1"
  "#move-your-first-mate":
    "449f9eb234535c11"
  "#keep-a-copy-on-another-computer":
    "f1c10ea3e6bea4e4"
  "#take-over":
    "61da125faf22be56"
  "#if-the-lost-computer-comes-back":
    "1e3636cfd5fa6a15"
  "#how-computers-find-each-other":
    "cab0d4fde406a671"
  "#reach-your-first-mate-at-another-address":
    "a353ca76b8c6dcc7"
  "#built-in-tailscale":
    "ef3ac1b2f938abd2"
title: Tus otras computadoras
description: Agrega tus otras computadoras para controlar a tu primer oficial desde cualquiera de ellas, dejar que hagan el trabajo de tus proyectos y guardar una copia que pueda tomar el relevo.
---

Tu primer oficial vive en una computadora.
Sus tareas, tarjetas y conversación se quedan ahí.
Desde cualquier computadora que agregues puedes controlar a tu primer oficial, y cualquier computadora que agregues puede hacer el trabajo de un proyecto.

Encuentras todo esto en Configuración → **Dispositivos**, en **Tus dispositivos**.
Abre Configuración con ⌘, (Ctrl+, en Linux y Windows).

## La computadora donde vive tu primer oficial {#the-computer-where-your-first-mate-lives}

Elige una computadora que permanezca encendida tanto como sea posible.
Tus otras computadoras y tu teléfono la necesitan despierta, con Infinitary abierto.

Mientras está en reposo o fuera de alcance:

- Otra computadora muestra lo último que vio, y dice «Los cambios están desactivados».
  Un mensaje que escribes ahí no se envía, y tus palabras se quedan en el cuadro de mensaje hasta que esa computadora vuelva.
- Automatización solo se ejecuta mientras Infinitary está abierto ahí y la computadora está despierta.
  Una ejecución perdida mientras tanto ocurre una vez cuando vuelve.

## Agregar una computadora {#add-a-computer}

1. En la computadora donde vive tu primer oficial, abre Configuración → **Dispositivos**.
2. Presiona **+ Una computadora**.
3. Escribe la dirección de la otra computadora y presiona **Agregar**.

Agregar una computadora por su dirección es la forma de empezar: esta computadora mantiene actualizada a la otra y la alcanza por sí sola, sin que tengas que ir allí después de configurarla.
Escribe la dirección que usas con SSH para la otra computadora, como `you@mini.local`.
Sesión remota debe estar activada ahí; en Linux, su servidor SSH.
Las computadoras de la misma red aparecen en **En esta red**, para que puedas elegir una.
También puedes pedirle a tu primer oficial que agregue una computadora, y te recomienda la dirección.

En una Mac nueva o una computadora Linux x64 o ARM64 nueva, el primer inicio de Infinitary muestra la dirección que hay que escribir: elige **Configurar desde la computadora de tu primer oficial**.
Muestra primero la dirección de esta computadora en la red privada, como la de Tailscale, y luego su dirección en la red local, cada una con **Copiar**.
Cuando la computadora donde vive tu primer oficial la agrega, esa ventana abre a tu primer oficial por sí sola, siempre que todavía no se haya configurado nada en ella.
Una ventana en la que ya iniciaste sesión, agregaste un proyecto o hablaste con su primer oficial conserva su propio primer oficial, y lo mismo pasa con una ventana junto a un Infinitary que iniciaste tú mismo desde Terminal.
Si Infinitary estaba cerrado en esa computadora cuando se agregó, abre a tu primer oficial la próxima vez que se inicie, sin importar lo que se haya configurado en él.
Una PC con Windows se une con **Pegar su enlace** en su lugar.

Debajo de la dirección, **¿No puedes activar la Sesión remota allí?** ofrece otras dos formas.
Cada una agrega el mismo tipo de computadora.

**Pegar un enlace en Infinitary allí**, cuando estás en esa computadora o es una PC con Windows.
Copia el enlace y luego abre Infinitary por primera vez en la otra computadora.
En **Tu primer oficial está en otra computadora**, elige **Pegar su enlace**, pégalo y presiona **Continuar**.
Infinitary pregunta una vez si quieres controlar a tu primer oficial desde ahí; presiona **Controlarlo desde aquí**.

**Ejecutar un comando allí**, cuando puedes escribir en Terminal ahí pero Sesión remota está desactivada.
Copia el comando y ejecútalo una vez en Terminal en la otra computadora, como el usuario que debe hacer su trabajo.
Obtiene Infinitary desde esta computadora, así que ambas necesitan la misma red.

Cuando tu primer oficial vive en una PC con Windows, **+ Una computadora** ofrece solo el enlace y el comando.

Un enlace o un comando funciona una vez, durante diez minutos, y puedes presionar **Detenerlo** antes.
También puedes unirte desde la otra computadora: en su primer inicio, elige **Unirse por su dirección** y escribe la dirección de la computadora donde vive tu primer oficial.

## Controlar a tu primer oficial desde otra computadora {#control-your-first-mate-from-another-computer}

Cuando una computadora se ha unido, abrir Infinitary ahí muestra a tu primer oficial.
La parte superior de la ventana dice «Controlando tu primer oficial en» y el nombre de esa computadora.
Tus tarjetas, tareas y conversación se quedan en la computadora donde vive tu primer oficial.

Cada computadora conserva su propia Apariencia, Teclado y Paneles.
Tus propios temas y estilos de música son la excepción: todas las computadoras muestran los mismos, guardados en la computadora donde vive tu primer oficial, y cada computadora sigue eligiendo cuál lleva y cuál reproduce.
Cuando le pides a tu primer oficial que cambie uno de esos ajustes desde una computadora, lo lee y lo cambia en esa computadora a menos que nombres otra.
Las demás secciones de Configuración se leen y se cambian en la computadora donde vive tu primer oficial.

Para dejar de hacerlo, abre Configuración → **Dispositivos** en esa computadora y presiona **Salir**.
Para desconectar una computadora de la computadora donde vive tu primer oficial, abre su menú, los tres puntos de su fila, y elige **Quitar**.
Una computadora que solo controla a tu primer oficial necesita un enlace nuevo para volver.

## Mantener varios primeros oficiales {#keep-several-first-mates}

Una computadora puede mantener varios primeros oficiales, como el suyo y uno en otra computadora, y su ventana muestra uno a la vez.
Para añadir uno, abre Configuración → **Dispositivos** y, en **Añadir otro primer oficial**, elige **Pegar su enlace** o **Unirse por su dirección**.
Tus otros primeros oficiales se quedan, y un primer oficial en esta computadora sigue funcionando.
En un primer inicio en el que aún no se configuró nada, unirse reemplaza en cambio al primer oficial propio de esta computadora, y la pregunta antes de unirse dice cuál de las dos cosas hace.
Una computadora que tiene su propio primer oficial, o ejecuta trabajo para uno, solo controla los primeros oficiales que añade, y su trabajo no se ejecuta allí.

Con más de uno, la esquina superior izquierda de la ventana nombra al primer oficial que se muestra.
Púlsala, o pulsa ⌘I (Ctrl+I en Linux y Windows), para cambiar: el menú lista cada primer oficial y si responde desde aquí, y luego **Añadir otro primer oficial** y **Gestionar primeros oficiales**.
Cada primer oficial que conservas y no se muestra envía sus tarjetas aquí como notificaciones, cada una con su nombre; haz clic en una para mostrar ese primer oficial y su tarjeta.

**Salir** actúa sobre el primer oficial que se muestra, y la ventana muestra después el que mostrabas antes.

## Cambiar el nombre de una computadora {#rename-a-computer}

Cada computadora que agregas, tu teléfono y la computadora donde vive tu primer oficial pueden llevar un nombre que tú elijas.
Abre el menú de su fila, los tres puntos, y elige **Cambiar nombre**, o pídele a tu primer oficial que le cambie el nombre.
Escribe el nombre y pulsa Intro: todos los lugares de Infinitary muestran ese nombre, y su propio nombre la sigue seleccionando cuando lo pides.
Deja el nombre vacío para volver a su propio nombre.
Se rechaza un nombre que ya muestra otro de tus dispositivos.

## Elige qué puede hacer una computadora {#choose-what-a-computer-can-do}

Cada computadora de tu lista tiene dos interruptores en **Qué puede hacer**, en su fila de Configuración → Dispositivos.
**Puede controlar a tu primer oficial**: Infinitary abierto allí muestra a tu primer oficial y sus tarjetas.
Si lo desactivas, las ventanas de esa computadora se cortan al instante; sigue en tu lista y sigue ejecutando trabajo.
**Puede aceptar trabajo**: allí pueden empezar tareas nuevas.
Si lo desactivas, las tareas que ya están allí terminan allí, ninguna tarea nueva empieza allí, y sus proyectos se ejecutan en la computadora donde vive tu primer oficial.
Desactivar un interruptor pregunta primero, y desactivar el último de una computadora pregunta si quieres quitarla.
Un interruptor que una computadora no puede usar queda desactivado y dice por qué: un teléfono solo controla, por ejemplo.
Cada computadora que agregas puede hacer ambas cosas hasta que lo cambies.

## Una computadora que hace trabajo {#a-computer-that-runs-work}

Cualquier computadora que agregues puede hacer el trabajo de un proyecto, sin ninguna ventana abierta ahí.
Inicia sesión en sus propias suscripciones, y una tarea que se ejecuta ahí solo usa esas.
Inicia su sesión en una suscripción en Configuración → **Inteligencia**, donde los inicios de sesión de cada computadora aparecen bajo su nombre.
Luego dale un proyecto.

En Configuración → **Proyectos**, abre un proyecto y define **Se ejecuta en**: **Automático**, **Esta computadora**, o una de **Tus computadoras**.
Mientras esa computadora está fuera de alcance, las tareas del proyecto esperan, y nunca se ejecutan en esta computadora en su lugar.

Una computadora también puede hacer trabajo como otro usuario en la computadora donde vive tu primer oficial.
Presiona **+ Como otro usuario** para crear su comando.

Quitar una computadora que hace trabajo trae primero de vuelta su trabajo sin fusionar.

**Reiniciar Infinitary** en la fila de una computadora vuelve a iniciar Infinitary allí, como cerrarlo y abrirlo, sin cambiar nada allí.
Primero se guarda el trabajo de su tripulación, durante un minuto como mucho, y **Reiniciar más tarde** deja el reinicio mientras se guarda.
Una computadora que agregaste por su dirección se reinicia por tu SSH, lo que funciona aunque Infinitary allí esté trabado.
Tu primer oficial también puede reiniciar una cuando se lo pides.

Tu primer oficial sabe a cuáles de tus computadoras llega con tu clave SSH: las que agregaste por su dirección.
Una computadora donde Infinitary tuvo que dejar entrar su propia clave con una contraseña no está entre ellas.
En una de ellas, usa primero acciones de Configuración, como actualizar o reiniciar.
Para un paso que ninguna acción cubre, como leer un registro allí, inicia una tarea en la computadora donde vive, que hace ese único paso por tu SSH y deja todo lo demás allí como está.

Un ordenador Linux vinculado que ejecuta Infinitary desde un paquete puede actualizarse solo si puede ejecutar una copia sin desactivar el aislamiento.
Dispositivos indica entonces que ejecuta su propia copia de Infinitary.
El paquete y el comando `infinitary` conservan la versión instalada. Al quitar el ordenador se borra la copia y se conserva el paquete.
Si el ordenador no puede guardar su propia copia, actualizar el paquete de Ubuntu sigue requiriendo un clic y la contraseña de la cuenta.

## Espacio en disco en un equipo que ejecuta tareas {#disk-space-on-a-computer-that-runs-work}

Actividad avisa una vez si un disco se va a llenar en dos horas o tiene menos de 20 GiB libres, incluso cuando la tripulación no está trabajando.
Tu primer oficial avisa al tripulante cuya tarea escribe el archivo o te pregunta si la tripulación no puede intervenir.
Una advertencia no impide que se inicien tareas nuevas.
Si quedan menos de 10 GiB libres en una Mac, Infinitary puede pausar un programa de una tarea si su archivo sigue creciendo y llenaría el disco en 30 minutos.
Actividad y el registro de la tarea indican qué programa se pausó. Las demás tareas siguen funcionando, y si el poco espacio libre se mantiene estable, nada se pausa.
El tripulante puede terminar o reanudar el programa. Infinitary nunca lo reanuda automáticamente.

## Mover una tarea a otra computadora {#move-a-task-to-another-computer}

Una tarea iniciada puede pasar a otra computadora que hace trabajo.
Abre su registro y presiona **Mover a una computadora**, y luego elige adónde va.
Conserva su clave, su rama, sus archivos y su registro.
La tarea se mueve cuando su tripulante termina lo que está haciendo; hasta entonces puedes presionar **Cancelar el traslado**.

## Archivos en otra computadora {#files-on-another-computer}

Un tripulante puede copiar un archivo de otra de tus computadoras a su tarea, para leerlo.
Solo lee: no se escribe nada en otra computadora.
Cada copia agrega una línea a la Actividad de la tarea, que nombra el archivo y la computadora de la que vino.

## Mudar a tu primer oficial {#move-your-first-mate}

En el menú de una computadora que hace trabajo, los tres puntos de su fila, **Mudar aquí a tu primer oficial** muda a tu primer oficial ahí.
Primero una lista muestra cualquier cosa que lo impida.
La lista también comprueba que tus otros dispositivos podrían llegar a tu primer oficial allí: esa computadora escucha un momento en cada dirección que les daría, y esta la llama ahí.
Cuando ninguna responde, la lista nombra cada dirección y el motivo, y **Mudar ahora** queda desactivado; si el firewall de esa computadora puede impedir la entrada de tus dispositivos, la lista muestra el comando que los deja entrar.
En un Mac donde macOS no ha dejado que Infinitary use tu red local, la lista lo dice y nombra dónde permitirlo: Configuración del Sistema › Privacidad y seguridad › Red local.
Tus [Secretos](/es/secrets/#when-your-first-mate-moves) se van con él una vez que confirmas en la computadora que deja, y vuelves a iniciar sesión ahí en tus suscripciones.
Cuando a una computadora le falta el espacio en disco que necesita la mudanza, **Buscar espacio para liberar** bajo esa línea le pide a tu primer oficial que revise ahí; su tarjeta lista lo que se puede quitar, y no se borra nada que no elijas.

## Guardar una copia en otra computadora {#keep-a-copy-on-another-computer}

Una computadora que hace trabajo puede guardar una copia en vivo del registro de tu primer oficial.
Si luego se pierde la computadora donde vive tu primer oficial, o queda fuera de alcance mucho tiempo, esa computadora puede [tomar el relevo](#take-over).

1. En la computadora donde vive tu primer oficial, abre Configuración → **Dispositivos** y elige la otra computadora.
2. Abre su menú, los tres puntos de su fila, y elige **Guardar una copia aquí**.

Hace una copia completa, y luego cada cambio que guarda tu primer oficial.
Su fila dice en qué punto está la copia, como **Copia al día** o **Copia poniéndose al día · 3 cambios**, y mientras está fuera de alcance, **Copia de** una hora.
Puedes guardar una copia en más de una computadora.

La copia contiene las tareas, tarjetas, conversación, conocimiento y automatizaciones de tu primer oficial.
Esa computadora nunca la abre hasta que toma el relevo.
Por sí sola, la copia no contiene ninguno de tus proyectos, inicios de sesión ni Secretos:

- Cuando toma el relevo, cada proyecto se vuelve a clonar desde donde se aloja.
  Un proyecto que solo se guardaba en la computadora perdida empieza vacío ahí.
- **Listo para tomar el relevo**, en su menú, enumera lo que esa computadora todavía necesitaría, como un inicio de sesión propio en cada suscripción que usa tu primer oficial, y en el sitio donde se alojan tus proyectos.
  Un botón para cada uno, como **Iniciar sesión en GitHub allí**, empieza ese inicio de sesión desde esta ventana.
- **Guardar los Secretos allí**, en la misma lista, guarda tus Secretos con la copia cuando confirmas en esa misma computadora.
  Consulta [Secretos](/es/secrets/#when-your-first-mate-moves).

**Dejar de guardar una copia**, en esa lista, la termina, y esa computadora elimina su copia cuando está al alcance.

Antes de una fusión, una inserción o un uso de un secreto, tu primer oficial espera hasta que cada copia al alcance tenga todos los cambios hasta ese momento.
Una computadora que toma el relevo sabe entonces lo que ya se hizo, y no lo vuelve a hacer.

## Tomar el relevo {#take-over}

Mientras la computadora donde vive tu primer oficial está fuera de alcance, una computadora que guarda una copia puede tomar el relevo: tu primer oficial empieza ahí desde su copia.
Nada toma el relevo por sí solo, y ningún temporizador lo decide: solo tu clic.

Abre Infinitary en una computadora que guarda una copia, y abre Configuración → **Dispositivos**.
En **Controlando**, **Tomar el relevo** dice de cuándo es esta copia, y si la computadora de tu primer oficial dijo que iba a entrar en reposo o que Infinitary se cerró ahí.
También enumera cada otra copia, marcada como **puede ser más reciente** cuando puede tener más cambios.
Si hay una copia más reciente al alcance, esta computadora la trae primero.

1. Presiona **Tomar el relevo**.
2. Presiona **Tomar el relevo** otra vez para confirmar, o **Quedarse** para dejar las cosas como están.
3. En una Mac, confirma con Touch ID o tu contraseña; en una PC con Windows, con Windows Hello o tu contraseña de Windows.

Tu primer oficial empieza entonces en esta computadora, que pasa a ser la computadora donde vive tu primer oficial.
Tus otras computadoras y tu teléfono la encuentran ahí por sí solos, sin un enlace nuevo.
Una tarjeta ahí pide cada inicio de sesión que le falta, y vuelves a agregar tus Secretos a menos que los guardara.

Tu teléfono también puede pedirle a una computadora que tome el relevo.
Mientras tu computadora está fuera de alcance, toca la línea debajo de la barra superior del teléfono que lo dice, o abre Configuración en el teléfono y toca **Tu computadora**.
Ahí se ofrece **Tomar el relevo** para cada computadora que guarda una copia, y luego se pide Face ID o tu código.

### Si la computadora perdida vuelve {#if-the-lost-computer-comes-back}

La computadora que se perdió deja de ser la computadora de tu primer oficial cuando vuelve, y guarda una copia en su lugar.
En **Relevado**, su Configuración → **Dispositivos** enumera lo que guardó después de la copia, que nunca llegó a tu primer oficial.
Guarda ese registro aparte, y nada vuelve a abrirlo.

Si dos computadoras responden como tu primer oficial, Configuración → **Dispositivos** pregunta en **Dos primeros oficiales**: **Conservar este**, o conservar el otro.
Las fusiones, las inserciones y los usos de un secreto esperan hasta que elijas, y el que no conservas se detiene y guarda una copia del otro.

## Cómo se encuentran las computadoras {#how-computers-find-each-other}

Configuración → **Dispositivos** muestra **Cómo encuentran esta computadora otros dispositivos**: **En esta red** y **En tu red privada**.
**Por internet** dice «Nunca. Infinitary no abre esta computadora a internet».
Para controlar a tu primer oficial desde otro lugar, pon las dos computadoras en la misma red privada.

### Llegar a tu primer oficial en otra dirección {#reach-your-first-mate-at-another-address}

Una computadora puede pasar uno de sus puertos a otro, como una PC con Windows a un sistema Linux que ejecuta.
Tu primer oficial responde entonces en una dirección que su propia computadora no conoce.
En una computadora que lo controla, mientras está fuera de alcance, abre Configuración → **Dispositivos** y pulsa **Llegar a … en otra dirección** bajo su fila.
Escribe la dirección, o la dirección y el puerto, y pulsa **Probar**.
Infinitary guarda la dirección solo si tu primer oficial responde allí con su propia clave, y entonces se conecta allí.
Tu primer oficial ofrece entonces esa dirección a tus otros dispositivos después de las suyas, en **Direcciones que dieron tus dispositivos**, donde **Quitar** la quita.

## Tailscale integrado {#built-in-tailscale}

También puedes unir directamente a tu red de Tailscale una computadora con Infinitary sin instalar la app independiente de Tailscale en ella. Abre **Ajustes → Dispositivos**, activa **Tailscale** e inicia sesión en la página de Tailscale. Desde la computadora donde vive tu primer oficial o cualquier computadora de control, también puedes activar Tailscale integrado, iniciar sesión y cerrar sesión en la fila de cada computadora conectada en **Ajustes → Dispositivos**.
En una computadora que controla a tu primer oficial, el interruptor de esta misma computadora está en su propia fila de **Tus dispositivos**, con el título **Tailscale en esta computadora**. Sigue ahí mientras la computadora de tu primer oficial está fuera de alcance, en la fila de esta computadora sola.

**Tus dispositivos** muestra cuáles de tus dispositivos están en Tailscale. Cada línea entre dos dispositivos dice **Sin Tailscale** en naranja cuando uno de los dos extremos no está en Tailscale, y la barra cuenta cuántos de tus dispositivos lo están. Una computadora que no está en Tailscale dice en su fila que, desde otra red, no puede llegar a la computadora donde vive tu primer oficial. Una computadora con la app independiente de Tailscale cuenta como conectada, y la línea de un teléfono solo avisa mientras la computadora donde vive tu primer oficial no está en Tailscale.

Mientras Tailscale integrado está activo, esta computadora aparece en tu tailnet como `infinitary-<computer>`, los nuevos enlaces de vinculación incluyen su dirección de Tailscale y una computadora de control o de trabajo con Tailscale integrado activado se conecta directamente desde su propio dispositivo cuando las direcciones locales no responden. El acceso sigue exigiendo la vinculación de Infinitary y las claves fijadas; el nombre de Tailscale solo se muestra como referencia.

Tailscale solo ve que esta computadora está en línea en tu tailnet y retransmite paquetes WireGuard cifrados cuando no es posible la conexión directa; nunca ve tus tareas, mensajes, archivos ni claves, y el envío de registros de Tailscale está excluido en la compilación.

Consulta también [iPhone y iPad](/es/iphone-and-ipad/) y [Solución de problemas](/es/troubleshooting/).
