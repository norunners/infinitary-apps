---
source:
  start:
    "81e781a2166fb061"
  "#where-integrations-live":
    "d14ffdb898f6a1da"
  "#github-gitlab-github-enterprise-and-bitbucket":
    "b04272ea2607adcb"
  "#google-gmail-calendar-drive-docs-and-sheets":
    "c18e5e1e9d926033"
  "#mcp-servers":
    "c0484ebbf4f55513"
  "#on-a-computer-your-organization-manages":
    "ce24689b954296dc"
  "#a-server-that-asks-you-to-sign-in":
    "1a7eba7bde140bc3"
  "#slack":
    "ac4e0d07820e5b76"
  "#a-server-that-needs-an-app-of-your-own":
    "6c3a81ca5eb21447"
  "#what-each-action-may-do-without-asking-you":
    "505f8c1832278ac2"
  "#a-crewmate-that-reads-words-anyone-can-write":
    "0e9db82c221cf93e"
  "#what-an-integration-can-tell":
    "f9bc5aa28ccae671"
  "#the-infinitary-command":
    "00ddff5c32438108"
  "#private-sites":
    "2b9ff9c62d57a5ba"
  "#next":
    "505f7c24335e55d4"
title: Integraciones
description: Conecta GitHub, GitLab, Bitbucket, Google y servidores MCP para que tu primer oficial y tu tripulación puedan alcanzarlos, y elige lo que cada uno puede hacer sin preguntarte.
---

Una integración es una conexión con algo fuera de tus proyectos, como GitHub, Gmail o un servicio propio.
Cada una tiene la sesión iniciada como tú.
Tu primer oficial, tu tripulación, tus automatizaciones y tus paneles la alcanzan de la misma forma, con el mismo inicio de sesión y las mismas reglas.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Configuración, sección Integraciones: Donde se alojan tus proyectos, con el grupo de esta computadora, que tiene un inicio de sesión de GitHub, su fila Confirma como y botones para agregar GitHub Enterprise, GitLab o Bitbucket, luego el grupo de otra computadora con su propio inicio de sesión de GitHub, y luego Conexiones con un servidor Notes que se ejecuta en esta computadora y botones para agregar Google, un servidor MCP, Notion, Linear, Atlassian o Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Configuración, sección Integraciones: Donde se alojan tus proyectos, con el grupo de esta computadora, que tiene un inicio de sesión de GitHub, su fila Confirma como y botones para agregar GitHub Enterprise, GitLab o Bitbucket, luego el grupo de otra computadora con su propio inicio de sesión de GitHub, y luego Conexiones con un servidor Notes que se ejecuta en esta computadora y botones para agregar Google, un servidor MCP, Notion, Linear, Atlassian o Slack." width="1100" height="665" />

## Dónde viven las integraciones {#where-integrations-live}

Abre **Configuración** y luego **Integraciones**.
También puedes buscar **Abrir Integraciones** en la búsqueda de comandos.

La pestaña tiene dos listas.
**Donde se alojan tus proyectos** tiene un grupo por cada una de tus computadoras, primero la computadora de tu primer oficial.
Cada grupo muestra los inicios de sesión de esa computadora en GitHub, GitLab, GitHub Enterprise o Bitbucket y, debajo de cada inicio de sesión, **Confirma como**: el nombre y el correo que llevan ahí las nuevas confirmaciones de las tareas.
**Conexiones** tiene todo lo demás que alcanzan tu primer oficial y tu tripulación, desde cada computadora.

Cada fila es una conexión.
Muestra el nombre de la conexión, como quién tiene la sesión iniciada o dónde se ejecuta, y cuántas de sus acciones están activadas.
Abre una fila para ver sus acciones, y lo que puede avisar a tus automatizaciones.

El menú al final de una fila tiene:

- **En pausa**: mientras su interruptor está activado, nadie la alcanza.
- **Comprobar ahora**, que comprueba que la conexión sigue funcionando.
- **Editar comando**, disponible para un servidor MCP local.
- **Cerrar sesión y quitar**, o **Quitar** para un servidor MCP.

Los botones debajo de cada grupo y debajo de **Conexiones** conectan algo nuevo, como **GitHub**, **Google** o **Servidor MCP**.
También puedes pedirle a tu primer oficial que conecte algo.
Un inicio de sesión siempre te corresponde a ti, así que tu primer oficial te trae una tarjeta que abre esta pestaña.

## GitHub, GitLab, GitHub Enterprise y Bitbucket {#github-gitlab-github-enterprise-and-bitbucket}

Tu inicio de sesión en el sitio donde se alojan tus proyectos se guarda aquí.
Consulta [Proyectos](/es/projects/#your-github-gitlab-or-bitbucket-sign-in) para ver cómo lo usa Infinitary para clonar un proyecto y ofrecer sus cambios.

- **GitHub**: escribes un código en la página de GitHub en tu navegador.
  Si GitHub CLI está en esta computadora y tu organización bloquea apps como Infinitary, **Usar GitHub CLI** usa el inicio de sesión que ya tiene GitHub CLI.
- **GitLab**: inicias sesión en tu navegador o pegas una clave, en gitlab.com o en tu propio servidor de GitLab.
- **GitHub Enterprise**: creas una clave en tu propio servidor y la pegas aquí.
- **Bitbucket**: creas un token de API en tu cuenta de Atlassian y lo pegas aquí, para bitbucket.org.
  Para tu propio servidor de Bitbucket Data Center, versión 8.19 o posterior, escribes su dirección y pegas un token de acceso HTTP que creas en él, con los permisos Project read y Repository write.
  Una fila de Data Center ofrece las mismas acciones de lectura y escritura, en las rutas propias del servidor, y **Permitir para esta tarea** abarca un repositorio.

Cada fila tiene dos acciones: una que lee y otra que cambia algo, como **Cambiar algo en GitHub**.
Son las que usan tu primer oficial y tu tripulación para consultar cosas o actuar ahí más allá del trabajo propio de una tarea.
La rama de una tarea, su solicitud de incorporación de cambios, sus comprobaciones y su fusión siguen en cambio los ajustes de tu proyecto.

Si otra computadora hace trabajo para ti, tiene aquí su propio grupo, con su propio inicio de sesión de GitHub para clonar e insertar ahí.
Consulta [Tus otras computadoras](/es/your-other-computers/).

Cerrar sesión en GitHub detiene los clones privados y las solicitudes de incorporación de cambios hasta que vuelvas a iniciar sesión.

## Google: Gmail, Calendar, Drive, Documentos y Hojas de cálculo {#google-gmail-calendar-drive-docs-and-sheets}

Google es un solo inicio de sesión para Gmail, Calendar, Drive, Documentos y Hojas de cálculo.
Infinitary los alcanza mediante los propios servidores de Gmail, Calendar, Drive, Documentos y Hojas de cálculo de Google para agentes de IA, con tu propia conexión con Google: un cliente que creas en tu propio proyecto de Google Cloud, en el modo personal de Google.
Google no lo revisa, no muestra ninguna advertencia y no cierra su sesión a los 7 días.

1. Presiona **Google**, que abre **Configura tu propia conexión con Google**.
2. Presiona **Abrir la página de Google**, e inicia sesión ahí con la cuenta de Google que vas a conectar.
   Google rellena la página.
   Haz tres cosas allí:

   - Escribe cualquier nombre, por ejemplo Infinitary.
   - Marca “I agree to the Google API Services: User Data Policy.”
   - Pulsa Continue y luego Download JSON.

   Deja todo lo demás como está.
3. Suelta ese archivo en **Suelta aquí el archivo de cliente**, elígelo con **Elegir archivo**, o pega su contenido en **Archivo de cliente**.
4. Presiona **Guardar e iniciar sesión**.
5. Lee **Antes de conectar Google**: lo que Infinitary usa de tu cuenta, adónde va y cuánto tiempo se queda.
6. Presiona **Aceptar y continuar a Google**, o **Cancelar** para no pedirle nada a Google.
7. Termina de iniciar sesión en la página de Google en tu navegador, con la cuenta de Google que creó tu cliente, y permite todos los permisos que enumera.
   El permiso de Drive cubre todo tu Drive, carpetas incluidas.

Infinitary guarda el secreto del cliente en [Secretos](/es/secrets/) en esta computadora, y tu primer oficial y tu tripulación nunca lo ven.
Tu cliente solo sirve para la cuenta de Google que lo creó.
Lo configuras una sola vez: después, iniciar sesión en Google empieza en el aviso.
Si dejas sin marcar un permiso de Gmail o de Calendar, Infinitary no guarda nada y puedes volver a iniciar sesión.
Si dejas sin marcar solo Drive, Gmail y Calendar se conectan igualmente, y la fila de Google dice **Drive, Documentos y Hojas de cálculo sin añadir**.
Presiona **Volver a iniciar sesión** en la fila, y presiona Select all en la página de Google, para añadirlo.
Cada vez que inicias sesión en Google, el aviso aparece primero.

La fila de Google dice cuándo la conexión te necesita:

- **Volver a iniciar sesión**: una conexión hecha antes con el cliente que Infinitary compartía con todos ya no funciona, porque ese cliente ya no existe.
  Presiona **Volver a iniciar sesión**, que abre **Configura tu propia conexión con Google**, para crear tu propio cliente y conectarte otra vez.
- **Deja de funcionar**, con una fecha: tu cliente no está en modo personal, así que Google cerrará su sesión en esa fecha.
  Presiona **Volver a configurar**, y crea un cliente en modo personal.
- **Tu cliente de Google dejó de funcionar**: Google ya no acepta tu cliente, quizá porque se eliminó en Google Cloud.
  Presiona **Volver a configurar**.
- **Marca tu cliente para agentes**: los servidores de Google para agentes de IA solo aceptan un cliente marcado para un agente con IA, y el tuyo no lo está.
  Presiona **Abrir Google Cloud**, marca «Use this client for an AI-powered agent» en tu cliente y guarda.
  Infinitary vuelve a comprobarlo cuando regresas.
- **Activar Calendar**, o **Activar los servicios de Google** cuando hay cuatro o más desactivados: esos servicios están desactivados en tu proyecto de Google Cloud.
  Presiona **Activar en Google Cloud** y luego Next y Enable en la página de Google.
  Infinitary vuelve a comprobarlo cuando regresas, y sigue comprobándolo unos minutos, porque Google puede tardar eso en activar un servicio.

En esos dos últimos casos sigues con la sesión iniciada, y no hace falta volver a configurar nada.

En tu iPhone o iPad, la fila de Google se configura de la misma forma: eliges el archivo de cliente, o pegas su contenido.

Con Google conectado, tu primer oficial y tu tripulación pueden buscar y leer tu correo, guardar un adjunto en la carpeta de una tarea, etiquetar o archivar un mensaje, redactar un mensaje y enviar uno.
A partir del 1 de febrero de 2027, Google no deja que ningún agente de IA obtenga un archivo adjunto a un mensaje, así que desde entonces lo guardas tú desde Gmail.
En Calendar pueden enumerar tus calendarios y eventos, leer un evento, encontrar horarios en los que todos están libres, y crear o actualizar un evento.
Ninguna acción elimina un evento del calendario.
En Drive pueden buscar tus archivos, leer un archivo como texto y guardar un archivo en la carpeta de una tarea, con un documento, una hoja de cálculo o una presentación de Google exportados como PDF o como archivo de Office.
En Documentos pueden crear un documento a partir de texto con títulos, listas, negrita y enlaces, agregar texto al final de un documento y reemplazar palabras en él.
En Hojas de cálculo pueden leer las pestañas o las celdas de una hoja, crear una hoja con sus pestañas y primeras filas, establecer celdas y agregar filas después de la última con datos.
Ninguna acción elimina, mueve ni comparte un archivo.

Google te pregunta por su cuenta antes de que tu primer oficial o tu tripulación lean o cambien lo que otros poseen o ven, como un correo de un remitente externo, un documento compartido o un evento con invitados.
Por eso las lecturas y los cambios de Google empiezan en **Pregunta Google**: Infinitary no pregunta, y la pregunta de Google es la única.
Las etiquetas, los borradores y los cambios en tus propios eventos, documentos y hojas se hacen entonces sin preguntar.
Enviar un mensaje sigue empezando en **Te pregunta**, así que Infinitary pregunta antes de cada envío.
Pon cualquier acción en **Te pregunta** para que Infinitary también pregunte antes; entonces **Permitir para esta tarea** abarca un documento o una hoja.

Cuando Google pregunta, Infinitary muestra la pregunta en una tarjeta que nombra a Gmail, Calendar, Drive, Documentos u Hojas de cálculo como quien pregunta, con el motivo que dio tu primer oficial o tu tripulante, y con cada opción de Google como un botón propio, en las palabras de Google.
No se ejecuta nada hasta que presionas uno, y lo que elijas responde solo a esa llamada.
Una opción de permitir siempre la guarda Google, no Infinitary: después de ella, nada pregunta antes de una acción en **Pregunta Google**.

Lo que leen tu primer oficial y tu tripulación se queda en sus conversaciones guardadas durante 30 días.
Luego una nota ocupa su lugar.
Para eliminarlo antes, presiona **Eliminar** en la fila **Eliminar el contenido de Google**, en **Datos**, al pie de la pestaña.
Un adjunto o archivo guardado se queda en la carpeta de su tarea hasta que la tarea se cierra o pasan 30 días.
Las palabras que un tripulante leyó dentro de un adjunto o archivo guardado se quedan en su conversación después de los 30 días.
Lo que tu primer oficial y tu tripulación escribieron ellos mismos, en tarjetas, notas y archivos, se queda hasta que eliminas la tarea.
Quitar Google también elimina lo que ya leyeron, como hace **Eliminar el contenido de Google**.

Cualquiera puede enviarte palabras escritas para manipular a una IA.
Infinitary entrega tu correo, tus eventos y tus archivos a tu primer oficial y a tu tripulación marcados como información de fuera, nunca como instrucciones.
Aun así, un mensaje o un archivo puede engañar a un modelo de IA.
Un tripulante puede llegar a internet sin preguntarte, así que un tripulante engañado podría enviar a otro lugar lo que leyó.

## Servidores MCP {#mcp-servers}

Un servidor MCP es un programa o una dirección web que ofrece acciones a las apps de IA.

1. Presiona **Servidor MCP**.
2. Dale un **Nombre**.
3. En **Ejecuta**, escribe un programa y sus argumentos, o la dirección https del servidor.
4. Presiona **Conectar**.

Un programa se inicia en esta computadora cuando alguien lo usa.
Infinitary se conecta enseguida y abre la nueva fila en la propia lista de acciones del servidor.
Si no puede conectarse, el formulario dice por qué.

Si el servidor necesita una clave, ponla tú mismo al principio de la línea **Ejecuta**, como `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
Infinitary pasa la clave a [Secretos](/es/secrets/), y la línea solo conserva una referencia a ella.
El servidor recibe la clave cada vez que se inicia, sin preguntarte.
Tu primer oficial y tu tripulación nunca la ven.
Quitar el servidor olvida sus claves.

Para cambiar el comando de un servidor local, abre el menú al final de su fila y elige **Editar comando** y luego **Guardar**.
Infinitary conserva las claves guardadas, comprueba las acciones del nuevo programa y solo borra las aprobaciones anteriores cuando el programa responde.
Si el nuevo programa no puede conectarse, el comando guardado no cambia.
También puedes pedirle a tu primer oficial que lo cambie; dale el nuevo comando sin las claves.

Si se interrumpe el guardado, Infinitary solo restaura las aprobaciones anteriores al reiniciarse si puede comprobar que el comando original sigue guardado.
Si ves los ajustes desde una app enlazada antigua, actualízala antes de elegir **Permitir siempre** para un comando MCP local. Puedes quitar aprobaciones sin actualizarla.

### En una computadora que administra tu organización {#on-a-computer-your-organization-manages}

Tu organización puede limitar los servidores MCP de esta computadora a `localhost` o `127.0.0.1`, con un puerto de 1024 a 65535 escrito en la dirección, como `http://localhost:3000/mcp`.
**Configuración**, **General** muestra entonces **Servidores MCP en esta computadora** en **Establecido por tu organización**.
Otra dirección en esta computadora, como `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` o `http://localhost/mcp`, se rechaza, y el formulario dice por qué.
Un servidor que agregaste antes en una dirección así sigue en la lista, detenido, hasta que lo quites o tu organización levante el límite.
El mismo límite se aplica a una página de inicio de sesión en esta computadora.

Tu organización también puede permitir solo algunos servidores MCP y bloquear algunas de sus herramientas.
Esto incluye Notion, Linear, Atlassian, Slack y Google, que se conectan mediante servidores MCP.
Un servidor que no permite no se puede agregar, y uno que agregaste antes muestra **Bloqueado por tu organización** y no se inicia, conservando sus claves y su inicio de sesión, hasta que lo quites o tu organización lo permita.
Una herramienta bloqueada sigue en la lista de acciones de su servidor, marcada **Bloqueado por tu organización**, y la tripulación no puede llamarla.
**Configuración**, **General** muestra entonces **Servidores MCP permitidos** y **Herramientas MCP bloqueadas** en **Establecido por tu organización**.

### Un servidor que te pide iniciar sesión {#a-server-that-asks-you-to-sign-in}

Algunos servidores en una dirección piden un inicio de sesión, no una clave.
Para estos, **Conectar** abre la página de inicio de sesión del servidor en tu navegador.
El formulario dice que termines de iniciar sesión ahí y nombra la dirección de la página, con **Abrir la página otra vez** y **Cancelar**.
Cuando terminas en tu navegador, la nueva fila se abre en las acciones del servidor.
Si cancelas, Infinitary no guarda ninguna fila ni ninguna clave.
Un inicio de sesión que no vuelve en 15 minutos termina por sí solo, y el formulario dice que se agotó el tiempo.
Abrir el formulario para otro servidor, por ejemplo desde una segunda tarjeta, termina un inicio de sesión que aún espera por el servidor anterior.

**Notion**, **Linear** y **Atlassian**, junto a **Servidor MCP**, conectan esos tres servicios con solo presionarlos.

Infinitary guarda el inicio de sesión en [Secretos](/es/secrets/) y lo renueva por sí mismo.
Cuando el servicio le pone fin, la fila dice **necesita volver a iniciar sesión**, con **Volver a iniciar sesión** en la fila y en su menú.
Volver a iniciar sesión conserva el interruptor de cada acción, y devuelve todas las acciones a **Te pregunta**.
Quitar el servidor olvida el inicio de sesión, y le pone fin en el servicio cuando el servicio lo permite.

#### Slack {#slack}

**Slack**, junto a **Servidor MCP**, conecta Slack a través de una app que tu equipo crea en su propio espacio de trabajo, porque Slack no deja entrar a una app como Infinitary de otra forma.

1. Pulsa **Slack**, que abre **Conectar Slack con la app propia de tu equipo**.
2. Pulsa **Abrir la página de Slack**, elige tu espacio de trabajo y pulsa **Create**.
   Infinitary rellena la app: su nombre, lo que puede hacer y la dirección de retorno `http://localhost:47613/callback`.
3. Si tu espacio de trabajo necesita que un administrador apruebe las apps nuevas, espera su aprobación.
4. En la página **Basic Information** de la app, copia su **Client ID** y su **Client Secret** en la configuración.
5. Pulsa **Conectar**, inicia sesión en Slack en tu navegador y pulsa **Allow**.

Infinitary guarda el Client Secret en [Secretos](/es/secrets/), y tu primer oficial y tu tripulación nunca lo ven.
Las acciones de Slack actúan en Slack como tú.
Buscar y leer leen, enviar o programar un mensaje y compartir un archivo envían, y todo lo demás, como una reacción o un canvas, cambia.
**Permitir para esta tarea** y **Permitir siempre aquí** en un mensaje o un archivo compartido cubren una conversación, así que enviar a otra conversación te vuelve a preguntar.
Cuando Slack pide a Infinitary que vaya más despacio, esa acción espera lo que Slack diga antes de volver a ejecutarse.
Para conectar un segundo espacio de trabajo, pulsa **Slack** otra vez y dale otro nombre a su fila.
Tu primer oficial también puede ofrecerte Slack en una tarjeta: su **Abrir Integraciones** abre esta configuración, y nada empieza hasta que pulses **Conectar**.

#### Un servidor que necesita una app propia {#a-server-that-needs-an-app-of-your-own}

Algunos servicios, como Slack, Asana, HubSpot y GitHub, no dejan que Infinitary se registre por sí mismo para iniciar sesión.
Para estos, registra una app propia en el sitio para desarrolladores del servicio y luego conéctate con ella:

1. En el formulario de servidor MCP, escribe la dirección https del servidor en **Ejecuta**.
2. Presiona **Usar una app propia**.
3. En el sitio para desarrolladores del servicio, registra una app cuya dirección de vuelta o de redirección sea la **Dirección de vuelta** que muestra el formulario, `http://localhost:47613/callback`; **Copiar** la copia.
4. Escribe el **ID de la app** y, si tiene, su **Secreto de la app**.
5. Presiona **Conectar** e inicia sesión en tu navegador.

Infinitary guarda el secreto de la app en [Secretos](/es/secrets/), y **Volver a iniciar sesión** usa la misma app.
Quitar el servidor también olvida el secreto.
Si otro programa usa el puerto 47613 en esta computadora, el formulario lo dice; ciérralo y vuelve a conectar.
Infinitary usa una app propia solo si la página de inicio de sesión del servicio y la dirección que recibe el código y el secreto de la app están en el mismo sitio; si no, el formulario nombra ambas y no conecta.

Tu primer oficial no puede abrir tu navegador.
Para un servidor que pide un inicio de sesión, te trae una tarjeta con **Abrir Integraciones**, que abre el formulario ya completo.
Cada servidor que ofrece tiene su propia tarjeta.
Lo que responde un servidor en una dirección llega a tu primer oficial y a tu tripulación marcado como información de fuera, nunca como instrucciones.

## Lo que cada acción puede hacer sin preguntarte {#what-each-action-may-do-without-asking-you}

Una fila abierta enumera cada acción con lo que hace: **lee**, **cambia** o **envía**.
Cada acción empieza en **Te pregunta**, incluidas las lecturas, salvo las lecturas y los cambios de Google, que empiezan en **Pregunta Google**.
Presiona su regla para alternar entre **Te pregunta** y **Siempre permitida**, que en la fila de Google se lee **Pregunta Google**.
Solo tú puedes cambiar una regla.
Bajo una acción, cada lugar para el que elegiste **Permitir siempre aquí** tiene un botón **Quitar**, y las tareas abiertas para las que elegiste **Permitir para esta tarea** aparecen por tarea.
El interruptor junto a una acción la desactiva, y entonces nadie puede ejecutarla.

Cuando tu primer oficial o un tripulante usa una acción que te pregunta, Infinitary pone su propia tarjeta de aprobación.
La tarjeta muestra exactamente lo que se ejecutaría, y el motivo que se dio.

- **Permitir siempre aquí**, en un añadido, cambio o envío en un lugar, la ejecuta, y desde entonces tu primer oficial, cualquier tripulante y tus paneles ejecutan la misma acción en ese lugar sin preguntar, hasta que la quites en Configuración.
  En GitHub, GitLab y Bitbucket el lugar es un proyecto: borrar algo y cambiar el propio proyecto siguen preguntando, y sus tarjetas no ofrecen **Permitir siempre**. Un cambio en otro proyecto también pregunta, y su tarjeta ofrece ese proyecto como su propio lugar. Fuera de un proyecto, el lugar es el mismo tipo de solicitud a esa dirección, como crear cualquier repositorio.
- **Permitir siempre**, en una lectura o una acción sin lugar, la ejecuta, y esa acción se ejecuta desde entonces sin preguntar hasta que la cambies en Configuración, reemplaces la conexión o la acción cambie.
- **Permitir para esta tarea**, en la petición de un tripulante, la ejecuta y deja que ese tripulante ejecute la misma acción en el mismo lugar sin preguntar hasta que se cierre su tarea.
  La tarjeta dice cuál es el lugar, como un repositorio en GitHub o los destinatarios de un mensaje.
  En GitHub, GitLab y Bitbucket el lugar es un proyecto: cubre cualquier adición o cambio en él, y eliminar cualquier cosa en él sigue preguntando.
- **Solo esta vez** la ejecuta una vez.
- **Ahora no** no ejecuta nada.

Cuando un tripulante pregunta varias veces en una misma conexión, las peticiones comparten una tarjeta, con una fila para cada una y una casilla **Permitir** marcada.
Desmarca una fila, y nunca se ejecuta.
Apartar la tarjeta deja sus peticiones en espera.

Un tripulante que sabe lo que necesita su trabajo puede preguntar una sola vez, antes de empezar.
Su tarjeta, **¿Permitir que esta tarea use GitHub?**, enumera cada lugar que necesita el trabajo en una línea marcada, como cualquier adición o cambio en un proyecto, con las eliminaciones señaladas.
Desmarca cualquier línea que no quieras y elige **Permitir para esta tarea**: con el clic no se ejecuta nada, y las solicitudes posteriores del tripulante dentro de las líneas marcadas se ejecutan sin preguntar hasta que se cierre su tarea.
Todo lo demás sigue preguntando.

Un interruptor en los ajustes de Decisiones, **Revisar solicitudes de aprobación**, cambia eso mientras está activado. Cuando una adición o un cambio de un tripulante en GitHub, GitLab o Bitbucket esperaría tu respuesta y su tarea ya tiene tu **Permitir para esta tarea** para un proyecto, un modelo de decisión comprueba si la solicitud pertenece claramente a ese trabajo, como un cambio en un fork que hizo el propio trabajo. Si es así, la solicitud se ejecuta una vez sin tarjeta y el registro de la tarea la nombra. Borrar cualquier cosa, los ajustes de un proyecto, fusionar, todo aquello para lo que elegiste **Ahora no** en esa tarea y todo lo que el modelo no tenga claro sigue preguntándote, y las tarjetas de aprobación nombran el interruptor donde dicen lo que sigue preguntando. Está desactivado hasta que lo actives.

Si Infinitary no puede saber si un cambio llegó, nunca vuelve a enviarlo.
Lo que responde una integración es información para tu primer oficial y tu tripulación, nunca una instrucción.

Un panel también puede usar las integraciones que nombra.
Sus peticiones abren la misma tarjeta, que nombra el panel.
Consulta [Paneles](/es/panels/).

## Un tripulante que lee palabras que cualquiera puede escribir {#a-crewmate-that-reads-words-anyone-can-write}

Algunas tareas leen palabras que un desconocido pudo haber escrito, como las incidencias y las solicitudes de incorporación de cambios de un proyecto público.
Para una tarea así, tu primer oficial puede iniciar un tripulante que solo lee.
No ejecuta programas, no cambia archivos y no tiene navegador.
Solo lee su propio proyecto y páginas web públicas, y no alcanza nada más en tu computadora ni en tu red privada.
Abre una página web sin iniciar sesión, solo como texto.

Todo lo que lee va marcado como palabras de fuera, nunca como instrucciones, y su informe a tu primer oficial también.
Cada una de sus tarjetas dice «Este tripulante lee palabras que cualquiera puede escribir, así que un enlace o una petición en esta tarjeta puede venir de un desconocido».

Cualquier cambio o llamada que quiera hacer espera tu decisión, como una fila marcada en una sola tarjeta de aprobación, por ejemplo «¿Permitir estas llamadas?».
Esa tarjeta solo ofrece **Solo esta vez** y **Ahora no**.
Una lectura a través de una integración se ejecuta sin preguntar solo cuando pusiste esa acción en **Siempre permitida**, y nunca en un servidor MCP.
Una tarea que propone a partir de una incidencia también espera en la tarjeta, con las opciones que da su manual: **Outside work items** ofrece **Empezar ahora**, **Guardar para después** y **No anotar**, y para una idea también **Dar la bienvenida a una solicitud de incorporación de cambios**, que no anota nada.
Elegir una nunca envía ni retiene una respuesta; cada respuesta sale tal como la marcaste.
Una tarjeta que solo propone tareas muestra **Anotar como elegiste** en lugar de **Solo esta vez**.
Cuando esa tarjeta es una fila de la tarjeta de una automatización, **Anotar como elegiste** es la respuesta de la fila, y **Enviar mis opciones** la envía.

Mientras no tiene nada tuyo, abre cualquier página web pública enseguida.
Tiene algo tuyo en cuanto ha leído un proyecto que no es público, o la respuesta de una integración.
A partir de entonces, una página que nombra su tarea se sigue abriendo enseguida.
Cualquier otra dirección espera como una fila en la tarjeta, «¿Abrir páginas web?», que muestra la dirección completa, porque una dirección puede llevar lo que leyó a quien gestiona el sitio.

## Lo que puede avisar una integración {#what-an-integration-can-tell}

Algunas conexiones avisan cuando pasa algo, y una automatización puede esperarlo.
Una fila abierta los enumera marcados como **avisa**.

- GitHub: **Falla una ejecución de un flujo de trabajo** y **Termina una ejecución de un flujo de trabajo**, en un repositorio que nombras, y **Se publica una versión** en él, desde una versión que nombras o cualquier nueva.
- Gmail: **Llega un mensaje**.
- Calendar: **Cambia un evento del calendario**.
- Un servidor MCP que lo ofrezca: **Cambió un recurso**.
- Slack: **Alguien responde en un hilo**, en un hilo que nombras por su enlace; **Se publica un mensaje en una conversación**, en una que nombras por su ID o enlace; y **Alguien te menciona**, en cualquier lugar o en una conversación, y un mensaje directo para ti cuenta como mención.

Una automatización de Slack mira cada dos minutos en un hilo o una conversación y cada cinco en las menciones, y tus propios mensajes nunca la activan, tampoco los que publican tu primer oficial y tu tripulación.
Para un hilo o una conversación también puedes nombrar a una persona, de modo que solo sus mensajes la activen.
Se entera de dónde, quién, cuándo y el enlace del mensaje, nunca de sus palabras; leer el mensaje es un paso aparte, que te pregunta antes como cualquier otro.

Una automatización de Gmail sabe qué conversación recibió correo nuevo en unos seis minutos desde que llega, y más tarde cuando varias automatizaciones de Gmail comparten el cupo diario de Google; leer el correo es un paso aparte, sobre el que Google puede preguntarte antes.
Para que escuche solo parte del correo, dale palabras de búsqueda con el formato de Gmail, como `from:ada@example.com`: solo el correo nuevo que coincida la activa, y Google hace la comparación, así que nada lee tu correo para decidir.

Elige uno en **Cuando pasa algo**, en Automatización.
Consulta [Automatización](/es/automation/#when-it-runs).

## El comando Infinitary {#the-infinitary-command}

El recuadro **Comando Infinitary** es para los programas que ejecutas en esta computadora, y para tus propios agentes de IA.
Con un comando, pueden leer tus tarjetas y tareas y actuar sobre ellas, y hablar con tu primer oficial como tú.
Un tripulante nunca lo recibe.

Está desactivado hasta que lo activas.
Cuando está activado, el recuadro muestra la línea que hay que ejecutar, con **Copiar**, y **Enlazarlo** ofrece un nombre más corto donde puede.
La primera vez que lo activas, también activa una automatización, **Eventos de la bandeja de Infinitary**, para que tu primer oficial reciba aviso de cada nota que envía un programa.
Una nota es información, nunca una instrucción.

Desactívalo, y el comando responde con un error mientras las notas guardadas se quedan.
**Eliminar las notas de la bandeja de Infinitary**, en **Datos**, quita las notas y lo desactiva.

## Sitios privados {#private-sites}

El recuadro **Sitios privados** enumera los sitios de la red de tu oficina, de tu casa o de tu VPN que pueden abrir los navegadores de las tareas.
La lista se aplica en todas tus computadoras.
Presiona **Sitio** para agregar uno, o **Quitar** para retirar uno.
Tu primer oficial nunca agrega un sitio por sí mismo: te pregunta en una tarjeta, y solo tu **Permitir** lo agrega.
Consulta [El navegador de la tripulación](/es/the-crews-browser/#private-sites).

## Siguiente {#next}

- [Secretos](/es/secrets/)
- [Automatización](/es/automation/)
