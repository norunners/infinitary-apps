---
source:
  start:
    "d12644a3b9a4eb38"
  "#add-a-subscription":
    "94df10e72b4de4bf"
  "#name-your-accounts":
    "3efac4dd913976b8"
  "#more-than-one-claude-subscription":
    "4d8701f23ec98b6f"
  "#your-google-ai-plan-through-antigravity":
    "477c93a7179ac950"
  "#read-your-plans-allowance":
    "1ec09ec4907e7315"
  "#claude-code-access-through-a-hub":
    "d07234a332419e52"
  "#amazon-bedrock-through-your-organization":
    "7018e53e6dc805ec"
  "#choose-which-account-does-what":
    "6a1e6a723f6a7bfc"
  "#new-models":
    "b1f2cf4c64080fe7"
  "#when-an-allowance-runs-out":
    "16dffff33b0481de"
  "#saved-codex-resets":
    "3df18a1eafaf612a"
  "#sign-in-again":
    "8db1c0aa66b73938"
  "#custom-api":
    "2e1518e1d11daa32"
  "#your-organizations-certificates":
    "59b035e615342af2"
  "#reasoning-on-your-own-server":
    "84555c2cd7666ab4"
  "#a-custom-apis-allowance":
    "cb66cde74bd78cbc"
  "#a-spending-budget":
    "36b179f2be217c30"
  "#connections-from-a-file":
    "db93c0184ee2b71b"
  "#on-your-other-computers":
    "4687a2d45ad0cb59"
  "#usage":
    "b5ee4ecde9b11381"
  "#web-search":
    "10c7499e6c2c21a0"
  "#image-generation":
    "c71828a1d99f3fb1"
  "#long-conversations":
    "f756a03c1df3f4c5"
title: Suscripciones y asignación
description: Cómo agregar tus suscripciones de IA, leer cuánto queda de la asignación de tu plan y qué hace tu tripulación cuando se agota.
---

Tu primer oficial y tu tripulación trabajan a través de las suscripciones de IA que ya tienes.
Las gestionas en Configuración, en **Inteligencia**, en la lista **Suscripciones de IA**.

## Agregar una suscripción {#add-a-subscription}

1. Abre Configuración y elige **Inteligencia**.
2. Al pie de **Suscripciones de IA**, en **Agregar cuenta**, elige tu proveedor: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter o Amazon Bedrock.
3. Inicia sesión como te lo pida el proveedor.
   Algunos abren tu navegador, algunos muestran un código para escribir en su sitio, y algunos reciben una clave que pegas.
4. Cuando termina el inicio de sesión, la nueva cuenta aparece en la lista.

Puedes agregar más de una cuenta del mismo proveedor.
Su botón dice entonces **Agregar otra cuenta de Codex**, por ejemplo.

Cuando inicias sesión con otra cuenta aquí, su nueva fila pregunta una vez dónde usarla. Deja marcada la opción **Todos los proyectos** o elige **Proyectos seleccionados** y marca los que quieras.

## Ponerles nombre a tus cuentas {#name-your-accounts}

Cada cuenta tiene una etiqueta, para que puedas distinguir una cuenta personal de una de trabajo.
Cuando el inicio de sesión no nombra la cuenta, se abre un cuadro de nombre para que escribas uno.
Para cambiarlo más adelante, abre el menú de la cuenta y elige **Cambiar nombre**.

Una cuenta de Claude es distinta.
Cada una inicia sesión con el propio inicio de sesión de Claude Code en tu navegador, en una carpeta de Claude Code propia dentro de tu carpeta de inicio, junto a la de Claude Code, así que puedes añadir más de una.
Su fila muestra quién tiene la sesión iniciada y con qué plan, y no tiene **Cambiar nombre**.
Su fila también dice qué inicio de sesión usa: uno solo para Infinitary o el inicio de sesión de Claude de tu terminal.
Los límites de una suscripción suponen un uso normal por una sola persona.
Cada una debe ser tu propia suscripción de Claude, y no se puede añadir dos veces la misma cuenta de Claude.
Una cuenta de Claude añadida antes de esto sigue usando el inicio de sesión de Claude de tu Terminal hasta que vuelva a iniciar sesión; una tarjeta te lo pide, y el inicio de sesión de tu Terminal queda como está.
Tu propia configuración de Claude Code, como tus instrucciones, habilidades y plugins, sigue saliendo de tu carpeta de Claude Code.

Cuando una cuenta de Claude agota su cuota, las tareas que tiene pasan solas, entre turnos, a la cuenta de Claude con más cuota restante que su proyecto puede usar, y cada conversación sigue allí.
Tu primer oficial pasa del mismo modo, solo a una cuenta en **Todos los proyectos**, y Actividad lo indica cada vez; nada vuelve atrás cuando la primera cuenta se restablece.
Si mueves a tu primer oficial a otro proveedor desde una tarjeta de pausa, una tarjeta ofrece volver cuando la cuenta original vuelve a servir; pulsa **Seguir en** para mantener el proveedor actual y que no vuelva a preguntar en recuperaciones posteriores.
Si ninguna cuenta que el proyecto puede usar tiene cuota, el trabajo espera al restablecimiento.
Cuando tu primer oficial ofrece en una tarjeta mover el trabajo de Claude en espera a otra cuenta, la tarjeta cuenta las tareas detenidas hasta el restablecimiento aparte de las inactivas, que se mueven con el mismo clic.

## Más de una suscripción de Claude {#more-than-one-claude-subscription}

En esta computadora, agrega una cuenta de Claude por cada suscripción de Claude que tengas: cada una inicia sesión en una carpeta propia, como se explica arriba, así tu tripulación puede usarlas a la vez.

Una computadora que hace trabajo para ti guarda sus cuentas de Claude de la misma manera.
Bajo esa computadora en **Configuración → Inteligencia**, pulsa **Claude** en **Agregar cuenta**, abre el enlace, inicia sesión en Claude en tu navegador y pega en el cuadro el código que muestra Claude: va a esa computadora una sola vez.
Cada cuenta guarda su inicio de sesión en una carpeta propia ahí, así el inicio de sesión de Claude que usa una terminal ahí se queda como está.
Para agregar otra suscripción de Claude ahí, pulsa **Agregar otra cuenta de Claude** e inicia sesión de la misma manera.
El trabajo que se ejecuta en esa computadora usa sus propias cuentas de Claude: primero la cuenta marcada con **Preferir para el trabajo de la tripulación**, luego la que tenga más asignación por gastar.
El trabajo allí usa solo las cuentas de allí cuyo **Usar en** incluye su proyecto.
Cuando una cuenta de allí se queda sin cuota a mitad de una tarea, las tareas que tiene pasan solas, entre turnos, a otra cuenta de Claude de allí con cuota restante que su proyecto puede usar, y el trabajo sigue en ese ordenador.
**Desconectar** cierra la sesión de la carpeta de esa cuenta ahí.

Una cuenta de Claude conectada ahí antes de esto conserva el inicio de sesión de la terminal, con **inicio de sesión de Claude de** y el nombre de esa computadora bajo su nombre.
Tu primer oficial te pide una vez en una tarjeta que vuelvas a iniciar sesión con ella: pulsa **Iniciar sesión**, abre el enlace y pega el código, y la cuenta pasa a una carpeta propia ahí.
La tarjeta nombra la organización con la que la cuenta inició sesión por última vez, y vuelve a preguntar si un inicio de sesión deja la cuenta con el inicio de sesión de la terminal.
Si apartas la tarjeta antes, la cuenta conserva su propio **Iniciar sesión** en su fila ahí.
Consulta [Una computadora que hace trabajo](/es/your-other-computers/#a-computer-that-runs-work).

Cada cuenta de Claude debe ser tu propia suscripción.
Los términos de Anthropic no permiten compartir un inicio de sesión, y los límites de sus planes suponen un uso normal e individual.

## Tu plan de Google AI con Antigravity {#your-google-ai-plan-through-antigravity}

Antigravity solo ejecuta a tus tripulantes, nunca a tu primer oficial.
Infinitary ejecuta Antigravity CLI tal como lo distribuye Google y entrega a cada tripulante una tarea completa, el uso que permiten los términos de Google y [la respuesta de Google en el gestor de incidencias de Antigravity CLI](https://github.com/google-antigravity/antigravity-cli/issues/2065).
Su chip está con las suscripciones marcadas **solo tripulación**, y tu primer oficial funciona con otra suscripción.
Si tu primer oficial usaba un modelo de Antigravity, Infinitary lo pasa la próxima vez que se inicia a la elección automática entre tus otras suscripciones, y una tarjeta nombra el modelo nuevo; si no hay otra suscripción conectada, la primera pantalla te pide conectar una.

Si Antigravity CLI (`agy`) de Google está instalado en tu computadora, **Agregar cuenta** también ofrece **Antigravity**, para que tus tripulantes trabajen con los modelos Gemini de tu plan de Google AI.
Infinitary ejecuta Antigravity CLI, que Google instala aparte de su app y su IDE de Antigravity.
Sin él, el chip **Antigravity** aparece atenuado con **primero instala Antigravity CLI**, y el enlace **Instalar Antigravity CLI** a su lado abre [la página de instalación de Google](https://antigravity.google/docs/getting-started/?tab=cli).
En una Mac con la app o el IDE de Antigravity pero sin Antigravity CLI, el chip lo indica al posarte sobre él.

Un ordenador de trabajo emparejado también puede usar su propia instalación de Antigravity y su propio inicio de sesión de Google.
Actualiza ambos ordenadores y elige **Antigravity** en las opciones para añadir una cuenta de ese ordenador.
Antes de iniciar sesión, Infinitary muestra lo que dicen los términos de Google: permiten que otra app ejecute Antigravity sin cambios, solo tus tripulantes funcionan con él, y si Google decide que un uso incumple sus términos, puede suspender tu acceso a Antigravity, y puedes apelar.
Cuando el trabajo de un tripulante vuelve con el rechazo de un proveedor, como esa suspensión, tu primer oficial mueve la tarea a otro proveedor y retiene esa cuenta, así que no empieza ahí trabajo nuevo de la tripulación y el que ya está en ella espera; una tarjeta cita las palabras del proveedor, y **Reanudar ahí el trabajo de la tripulación** en ella termina la retención. La cuenta en la que funciona tu propio primer oficial nunca se retiene así.
Infinitary usa la cuenta de Google con la que Antigravity CLI ha iniciado sesión en cada ordenador y no guarda ningún inicio de sesión propio, así que nunca ve tu contraseña ni tus tokens.
Si Antigravity CLI aún no ha iniciado sesión, **Iniciar sesión con Google** inicia su propio inicio de sesión: abre el enlace de Google y pega el código en Ajustes, en el ordenador principal si es un ordenador de trabajo.
Cada ordenador conecta una cuenta de Antigravity, que debe ser tu propio plan de Google AI, y su fila muestra el nivel de tu plan y el nombre que le pongas, nunca tu dirección de Google.
Para usar otra cuenta de Google, inicia sesión en Antigravity CLI con esa cuenta en el ordenador; Infinitary la sigue.
Detén antes cualquier trabajo de Antigravity en esa computadora, porque un Antigravity CLI en marcha puede volver a escribir la cuenta anterior.
Si habías conectado más de una cuenta de Antigravity en un ordenador, Infinitary conserva la activa, quita las demás, borra los inicios de sesión de Antigravity que había guardado y una tarjeta lo indica.
Infinitary pregunta a Antigravity qué modelos Gemini ofrece tu plan justo después de que inicias sesión, al iniciarse, cada pocas horas y cuando abres **Inteligencia** en Ajustes, sin enviar ningún mensaje, así que un modelo que Google añada a tu plan aparece por sí solo.
Los modelos Orchestrator de Antigravity se omiten porque solo funcionan dentro de Antigravity.
Su cuota se lee cada cinco minutos mientras tu tripulación trabaja con ella, y cuando abres **Inteligencia** o pulsas **Actualizar**.

## Leer la asignación de tu plan {#read-your-plans-allowance}

<img class="picture-dark" src="/pictures/subscriptions-dark.webp" alt="Configuración, sección Inteligencia: dos cuentas en Suscripciones de IA, Codex y Claude, cada una con un medidor de la sesión y un medidor semanal, y un restablecimiento guardado en la cuenta de Codex, luego los botones Add account, la fila del archivo de conexiones y el modelo del primer oficial." width="1048" height="524" />
<img class="picture-light" src="/pictures/subscriptions-light.webp" alt="Configuración, sección Inteligencia: dos cuentas en Suscripciones de IA, Codex y Claude, cada una con un medidor de la sesión y un medidor semanal, y un restablecimiento guardado en la cuenta de Codex, luego los botones Add account, la fila del archivo de conexiones y el modelo del primer oficial." width="1048" height="524" />

Cada cuenta muestra un pequeño medidor por cada asignación que tiene su proveedor, como una sesión y una semana.
El número es cuánto queda.
Deja el puntero sobre un medidor para ver cuándo se renueva.

- La barra se vuelve ámbar cuando vas por delante del reloj: gastas más rápido de lo que un ritmo parejo duraría hasta la renovación.
- El número se vuelve ámbar por debajo de la mitad, y rojo por debajo de una quinta parte.
- Junto a los medidores, una palabra resume la cuenta: **al ritmo**, **se agota en** un tiempo, o **agotada**.
- **hace 3 h** significa que la última lectura es antigua, así que sus números aparecen atenuados.
  Una lectura de Claude sigue siendo antigua mientras Claude rechaza el inicio de sesión guardado o le pide a Infinitary que espere, porque entonces Infinitary deja de leerla.
  Se vuelve a leer cuando cambia el inicio de sesión o hay trabajo en esa cuenta, después de la espera de Claude, o cuando pulsas **Actualizar**.
  Mientras Claude rechaza el inicio de sesión, Infinitary también le pide a Claude Code que lo renueve cada 30 minutos, y vuelve a leerla cuando lo consigue.
- Un guion significa que esa asignación no se leyó.
- Una cuenta de Codex que tiene [restablecimientos guardados](#saved-codex-resets) dice cuántos debajo de sus medidores.

**Actualizar**, en la parte superior de la lista, vuelve a leer todas las asignaciones.
Infinitary no lee una asignación para OpenRouter ni para una API personalizada sin lector de asignación, y la fila lo dice.
Amazon Bedrock se factura por uso en tu cuenta de AWS.
OpenRouter, Amazon Bedrock y cada API personalizada sin lector de límite muestran lo que gastaron este mes natural, según lo estima Infinitary a partir del trabajo que registró en cualquiera de tus computadoras.
La línea cuenta las respuestas que no tenían precio o no informaron tokens, y nunca las toma como gratuitas.
Cuando un modelo de una API personalizada no tiene precio, la línea lo nombra, y **Añadir precios** abre **Nombre y precio** de ese modelo en **Editar**.
La estimación es una guía, no una factura: la factura de tu proveedor es la definitiva.

### Acceso de Claude Code a través de un hub {#claude-code-access-through-a-hub}

Cuando la configuración de Claude Code de tu empresa te da acceso a través de su propio hub, la fila **Claude Code access** no puede leer esa asignación por sí sola.
Elige **Lector de asignación** en el menú de la fila, o busca **Configurar un lector de asignación**, y escribe un comando que pregunte a tu hub cuánto queda.
**Comprobar ahora** lo ejecuta una vez y muestra lo que leyó.
**Guardar** muestra primero el comando completo, y solo **Ejecutarlo y guardar** lo configura.
Después, Infinitary lo ejecuta cada cinco minutos y cuando pulsas **Actualizar**, desde tu carpeta personal en el equipo que guarda la cuenta, y lo detiene al cabo de un minuto.
La fila muestra lo que leyó, la antigüedad de la lectura y una etiqueta **Lector**.
Cuando el hub rechaza trabajo, Infinitary ejecuta el lector enseguida, y una asignación que lee al 0 % pausa la cuenta hasta que esa asignación se restablezca.

El comando imprime una lectura en JSON:

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

Cada ventana necesita un `id` y un `left_percent` de 0 a 100; `resets_at`, `window_seconds` y `label` son opcionales.
Los id `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` y `monthly` conservan su significado habitual, y cualquier otro id cuenta para toda la cuenta.
Cuando el comando falla o imprime otra cosa, la fila conserva su última lectura con su antigüedad, nunca un cero.

## Amazon Bedrock a través de tu organización {#amazon-bedrock-through-your-organization}

Cuando agregas Amazon Bedrock, Infinitary pregunta adónde deben ir sus solicitudes: **Directo a AWS** o **La dirección de mi organización**.
Escribe la dirección de tu organización, e Infinitary muestra su host y la red en la que está: esta computadora, la red de tu organización o el internet público.
Pulsa **Enviar solicitudes allí** para aprobarla.
Las solicitudes van entonces solo a esa dirección, solo mientras su nombre siga apuntando a esa red, y solo cuando tu computadora confía en su certificado.
Las solicitudes de Amazon Bedrock, incluidas las que van directo a AWS, ya no pasan por un proxy configurado en el entorno de tu computadora.
Si la dirección de tu organización firma las solicitudes por sí misma, elige **Sin clave: la dirección de mi organización firma las solicitudes** en lugar de un perfil o una clave.
Cuando Claude Code en tu computadora ya usa Amazon Bedrock, el inicio de sesión empieza con su dirección, región y perfil ya escritos, y dice de dónde salieron.
La fila de la cuenta dice entonces a través de qué dirección se **envían** sus solicitudes.

## Elegir qué cuenta hace qué {#choose-which-account-does-what}

Abre el menú de una cuenta, los tres puntos de su fila, para estas opciones.
Sus ajustes van primero, cada uno con un interruptor que muestra si está activado; al elegir uno se activa o desactiva y el menú sigue abierto.

- **Preferir para el trabajo de la tripulación** hace que tu tripulación use primero esta cuenta.
  Un ✱ la marca.
- **En pausa** detiene todo el trabajo en esta cuenta mientras su interruptor está activado.
- **Usar en** fija qué proyectos pueden usar esta cuenta: **Todos los proyectos**, la opción predeterminada, o **Proyectos elegidos**, que marcas en una lista que se abre bajo la fila.
  Una cuenta limitada muestra cuántos son, por ejemplo **2 proyectos**.
  Busca por el nombre o la clave de un proyecto, o usa **Elegir todos los mostrados**.
- **Desconectar** quita la cuenta de Infinitary.

El trabajo de un proyecto usa solo cuentas en **Todos los proyectos** o que lo incluyen, en este ordenador y en tus otros ordenadores.
El trabajo que no pertenece a ningún proyecto, como la conversación de tu primer oficial, usa solo cuentas en **Todos los proyectos**, y tu primer oficial se queda en la cuenta que eliges para él.
Cuando ninguna cuenta puede ejecutar un proyecto, su trabajo espera, y una línea en tu feed indica qué proyecto y dónde permitir una cuenta.

Cuando tienes dos o más cuentas del proveedor que usa tu primer oficial, Configuración te deja elegir en cuál responde tu primer oficial.
Una etiqueta **primer oficial** marca esa cuenta.

## Modelos nuevos {#new-models}

Cuando un proveedor empieza a ofrecer un modelo nuevo a una de tus cuentas, aparece en **Sin usar** dentro de **Modelos**, y una línea en tu feed lo indica.
Infinitary revisa los modelos de cada cuenta al iniciarse, más o menos cada cuatro horas, poco después de que cambie tu plan y cuando abres **Inteligencia**.
Una revisión no envía ningún prompt, así que no gasta nada de tu asignación.
Las conexiones de Amazon Bedrock y de API personalizada no se revisan así.
Para comprobar una cuenta al momento, abre su menú **⋯** y elige **Buscar modelos nuevos**.
No usa asignación, y la fila dice después **Comprobado ahora mismo** o por qué no se pudo comprobar.

## Cuando se agota una asignación {#when-an-allowance-runs-out}

Tu tripulación sigue adelante por sí misma.
El trabajo nuevo va a un modelo al que le queda asignación.
Si no queda ninguno en ese nivel, el trabajo de la tripulación baja a un modelo menos potente o espera hasta que la asignación se renueve.

Cuando se agota la propia cuenta de tu primer oficial, primero pasa a otra cuenta del mismo proveedor a la que todavía le quede algo.
Si no hay ninguna, una tarjeta dice **Tu primer oficial agotó su asignación**.
Tus palabras esperan, y no se pierde nada.
En la tarjeta puedes elegir **Volver a consultar la asignación**, pasar a tu primer oficial a otro proveedor, o **Abrir Configuración**.
Si la consulta no encuentra ningún cambio, la tarjeta también ofrece intentarlo de nuevo con tu proveedor, como **Try Claude again**, para cuando tu primer oficial llegue a él con otro inicio de sesión; si la asignación sigue agotada, se vuelve a pausar.

Algunos proveedores pueden seguir respondiendo con créditos que configuras con ellos.
Para una cuenta de Claude o de Codex, el menú tiene **Seguir con créditos**.
Tu tripulación solo gasta créditos después de toda asignación incluida.
Infinitary nunca compra créditos ni fija su límite; lo hace el propio sitio del proveedor.

### Restablecimientos guardados de Codex {#saved-codex-resets}

ChatGPT puede dar restablecimientos guardados a una cuenta de Codex.
Cada uno renueva una asignación antes de que se renueve por sí sola.
La fila de la cuenta dice cuántos tiene y dónde usar uno, como «1 restablecimiento guardado · úsalo en chatgpt.com».

Mientras se puede usar uno ahora, el menú de la cuenta tiene **Usar un restablecimiento guardado**.
La tarjeta que dice que una asignación se agotó también lo dice, con el mismo botón y un enlace a la página de uso en chatgpt.com.
Infinitary hace entonces que Codex, en tu computadora, use el restablecimiento que vence primero.
Esto necesita Codex 0.143 o posterior, y la primera vez Codex te pide iniciar sesión en esa cuenta de ChatGPT.
Un restablecimiento usado no se puede recuperar.
Actividad dice qué pasó, y cuántos quedan.

Infinitary también puede usarlos sin que hagas clic.
Activa **Usar restablecimientos guardados por sí solo** en el menú de la cuenta, o en esa tarjeta; está desactivado hasta que lo activas.
Entonces Infinitary solo usa uno cuando hay trabajo en espera y ninguna cuenta tiene asignación, y solo cuando esperar a que la asignación se renueve llevaría mucho tiempo.
Las cuentas a las que les queda asignación siempre van primero.
Actividad dice cada vez que usa uno.

## Volver a iniciar sesión {#sign-in-again}

Un inicio de sesión puede caducar.
Cuando pasa, la fila de la cuenta dice **vuelve a iniciar sesión** y muestra un botón **Iniciar sesión**.
Elígelo e inicia sesión como lo hiciste la primera vez.
Esto renueva la misma cuenta, conservando su etiqueta y sus opciones.
Tu primer oficial también te lo pide en una tarjeta, que nombra la computadora cuando la cuenta está en otra computadora que hace trabajo.

## API personalizada {#custom-api}

Si tu organización tiene su propio servidor de IA, elige **API personalizada** en **Agregar cuenta**.
Dale un nombre, la dirección del servidor, una clave si la necesita y los modelos que usar.
**Obtener del servidor** muestra los modelos del servidor: escribe en **Filtrar modelos** para acotar la lista, pulsa un modelo para agregarlo o vuelve a pulsarlo para quitarlo, o pulsa **Agregar N mostrados** para agregar cada modelo de chat que muestra la lista.
Cada modelo que agregas desde la lista toma los tamaños de contexto y de salida que indica el servidor. Cuando su lista de modelos no indica ninguno, como ocurre con un servidor LiteLLM, Infinitary también lee una vez la información de modelos de LiteLLM para obtener los tamaños; un tamaño que escribas siempre se mantiene.
Cuando el servidor no indica ningún tamaño, un modelo cuyo perfil de razonamiento los indica en el catálogo ofrece **Usar estos tamaños**, que rellena ambos para que los cambies; los límites de tu servidor pueden ser menores que los del catálogo.
**Guardar** comprueba cada modelo antes de que tu tripulación pueda usarlo.
Luego eliges en el tablero **Modelos** si tu tripulación usa estos modelos.

### Los certificados de tu organización {#your-organizations-certificates}

Si el servidor de tu organización usa un certificado de su propia autoridad de certificación, **Guardar** indica que no se pudo verificar el certificado del servidor y muestra **Certificados de la organización**.
Elige ahí el archivo del certificado de CA de tu organización: un archivo `.pem`, `.crt` o `.cer`, también en la forma binaria que exporta Windows.
Infinitary muestra cada certificado de CA del archivo y nombra cada certificado que deja fuera: el certificado propio de un servidor, uno caducado o una segunda copia.
Marca **Apruebo estos certificados solo para esta conexión privada** y pulsa **Guardar**: solo se guardan los certificados de CA de la lista, y solo esta conexión confía en ellos.
Si el archivo se rechaza, la línea bajo el campo dice por qué, por ejemplo una clave privada en el archivo o un paquete PKCS #7.

### Razonamiento en tu propio servidor {#reasoning-on-your-own-server}

Si no encaja ningún **Perfil de razonamiento**, deja **Detectar al comprobar** seleccionado para que Guardar busque un ajuste que el servidor respete.
Guardar conserva un ajuste tras observar un cambio en el razonamiento y comprobar los niveles disponibles o, para los niveles que indica tu servidor, cuando el servidor los acepta, como se explica abajo. Puede enviar hasta cuatro solicitudes breves de detección por modelo, que un servidor de pago puede cobrar.
Si encuentra un ajuste, la línea muestra **Sigue tu nivel de razonamiento** o **Razonamiento activo en todos los niveles** si el servidor solo tiene un interruptor.
Si la lista de modelos de tu servidor indica los niveles de razonamiento de un modelo, su línea muestra **El servidor indica** y esos niveles, y Guardar prueba exactamente esos, **Muy alto** y **Máximo** incluidos, con dos solicitudes breves cada uno. El modelo ofrece después solo los niveles indicados que el servidor aceptó; un nivel rechazado aparece en la línea tras **No se ofrece: el servidor rechazó**.
Si ninguna respuesta muestra que el ajuste cambia el razonamiento del modelo, como en un servidor que lo oculta, el modelo ofrece igualmente los niveles indicados que el servidor aceptó, y su línea muestra **Nivel enviado · el razonamiento no se muestra**.
Elige **El del modelo · no se envía nada** para saltar la detección. Si lo eliges o no se encuentra ningún ajuste, Infinitary no envía ninguno.
El tablero **Modelos** muestra entonces su razonamiento como **El del modelo**: el modelo razona, o no, según decida su servidor.
Si **Guardar** ve que el modelo razona de todos modos, su línea muestra **Razona por su cuenta**.
Si tu servidor rechaza la configuración que envía el **Perfil de razonamiento** de un modelo pero responde sin ella, **Guardar** lo indica bajo el razonamiento de ese modelo y mantiene el perfil que elegiste.
Pulsa ahí **Detectar al comprobar** para que Guardar busque en su lugar un ajuste que el servidor respete; la **Retención de caché** pasa entonces a **Ninguna**, porque la solicitud respondida no envió ningún ajuste de caché.

**Retención de caché** ofrece solo las opciones que permiten el protocolo del modelo y su **Perfil de razonamiento**, y una línea debajo dice por qué las demás están desactivadas.
En Chat Completions o Responses, **Corta** y **Larga** necesitan un perfil que use caché ahí, aunque el servidor puede usar caché por su cuenta; en Anthropic Messages, **Larga** necesita un perfil con caché de una hora; un perfil elegido al que le falta una opción lo dice.

### La asignación de una API personalizada {#a-custom-apis-allowance}

Cuando una API personalizada se conecta con **Conectar con → Comando de token**, también puede tener un **Lector de asignación**: un comando que pregunta al servidor cuánta asignación queda y la muestra en el mismo JSON que [un lector del acceso de Claude Code](#claude-code-access-through-a-hub).
El campo está debajo del comando de token, y **Ver el formato JSON** abre ese JSON.
**Guardar** muestra el lector completo junto al comando de token y aprueba los dos; cambiar solo el lector no vuelve a comprobar ningún modelo.
Infinitary lo ejecuta luego cada cinco minutos, y la conexión muestra lo que leyó, qué tan antigua es esa lectura y una etiqueta **Lector**.
Tu tripulación pondera entonces los modelos de esa conexión según la asignación restante, como con una suscripción.
Cuando el servidor rechaza trabajo por demasiadas solicitudes, Infinitary ejecuta el lector enseguida, y una asignación que lee al 0 % pausa la conexión hasta que esa asignación se renueve.
Sin lector, la asignación de la conexión sigue siendo desconocida.

### Un presupuesto de gasto {#a-spending-budget}

OpenRouter, Amazon Bedrock y una API personalizada sin lector de asignación pueden tener en su lugar un presupuesto de gasto: una cantidad en dólares estadounidenses por día, semana o mes.
Configúralo desde el menú de la cuenta con **Presupuesto de gasto**, desde el botón **Presupuesto** o **Editar** de una API personalizada, o con **Configurar un presupuesto de gasto** en la búsqueda de comandos.
Un día empieza a medianoche, una semana el lunes y un mes el día 1, en la hora de esta computadora.
Infinitary cuenta lo que la cuenta gastó en ese periodo a partir del precio de cada modelo, en cualquiera de tus computadoras, y tu tripulación pondera la cuenta como pondera la asignación de una suscripción.
Mientras el gasto va por detrás de un ritmo parejo hasta el final del periodo, la tripulación usa más la cuenta; cuando va por delante, la tripulación usa antes otras cuentas.
Cuando el presupuesto se agota, la cuenta se pausa hasta que empieza el siguiente día, semana o mes.
Con dos o más cuentas de OpenRouter o Amazon Bedrock, dale un presupuesto a cada una: hasta que todas tengan uno, todas se ponderan como sin presupuesto.
Una API personalizada necesita primero un precio o **Gratis** en cada modelo, y una API personalizada cuyos modelos son todos **Gratis** no tiene nada que contar.
Cuando hubo respuestas sin precio o sin recuento de tokens, la fila dice que su cantidad es al menos la que muestra; sin ninguna respuesta con precio todavía, la cuenta se pondera como sin presupuesto.
Un lector de asignación, si está configurado, tiene prioridad sobre un presupuesto.
**Why this model** y la tarjeta de una asignación agotada nombran el presupuesto.

### Conexiones desde un archivo {#connections-from-a-file}

Si ya guardas tus conexiones en un archivo en el formato `models.json` de Pi, Infinitary puede leerlas desde él.
En la fila **Archivo de conexiones**, debajo de **Suscripciones de IA**, presiona **Elegir archivo** y elige el archivo.
Infinitary solo lee el archivo: nunca lo cambia, y nunca usa una clave escrita en él.

Cada conexión que define el archivo aparece marcada como **De tu archivo** y **Aún sin aprobar**.
Presiona **Aprobar**, escribe la clave propia de esta computadora y cualquier tamaño de modelo que el archivo omita, y luego **Guardar**, que comprueba cada modelo.

Después de eso, Infinitary sigue el archivo.
Un nombre o un precio nuevo se aplica enseguida, y un límite que cambia hace que ese modelo se compruebe de nuevo.
Un cambio de dirección, de protocolo o de encabezado pone la conexión en pausa hasta que presiones **Aprobar de nuevo**.
Una conexión que sale del archivo queda en pausa, nunca se elimina.
**Dejar de leer** deja de seguir el archivo, y las conexiones que aprobaste se quedan.

### En tus otras computadoras {#on-your-other-computers}

Cuando otra computadora hace trabajo para ti, la fila de una conexión personalizada ofrece **Usar**, con el nombre de esa computadora.
Escribes la clave propia de esa computadora, que guarda ella misma la clave; esta computadora no guarda ninguna copia.
Con esa clave comprueba el primer modelo que esta computadora ya comprobó y después reutiliza las comprobaciones de esta computadora para los demás modelos que nombra su propia lista de modelos; cualquier otro modelo lo comprueba ella misma.
Los cambios posteriores en la conexión la siguen hasta ahí.
Consulta [Tus otras computadoras](/es/your-other-computers/).

## Uso {#usage}

Configuración → **Uso** muestra cuánto han usado tu primer oficial y tu tripulación, en todos los proyectos.
Se abre en **$ estimados**; en **Mostrar el uso en** puedes cambiar a **Tokens**.
Elige un **Período** y el tipo de **Trabajo** que quieres contar.
Los dólares estimados son una guía del valor, no una factura.

**Costo por tarea** muestra en un gráfico lo que cuesta una tarea terminada, incluidas sus revisiones.
Cada punto es la mediana de las tareas que terminaron en los siete días anteriores, y la franja contiene la mitad central de ellas.
Una línea que sube significa que las tareas requieren más trabajo que antes.
**Proyectos** y **Tipos** lo limitan al trabajo que quieres comparar.

**Tareas recientes** enumera lo que usó cada tarea.
Usa **Ordenar** para mostrar primero las tareas más recientes o el mayor coste estimado; **Ver más** añade diez tareas cada vez.

**Wrapped**, arriba a la derecha de Uso, dibuja una imagen de lo que hizo tu tripulación, para que la publiques.
En diciembre también lo abre un botón **Wrapped** en la barra superior, y tu primer oficial puede ofrecértelo cuando pidas verlo.
Elige un **Estilo**, unos **Colores** y un **Período**, y añade tu nombre si quieres.
Presiona un número en la imagen para poner otro en su lugar; **Restablecer números** los devuelve.
**Guardar imagen…** te pregunta dónde guardarla, empezando en Descargas, y **Copiar imagen** la copia al portapapeles.
Wrapped recuerda tus opciones para la próxima vez.
Se dibuja en tu computadora y no se sube nada.

En **Inteligencia**, **Preguntar antes de que una tarea gaste más de** fija una cantidad.
Una tarea que la supera se detiene en un punto seguro y te pregunta en una tarjeta antes de gastar más.

## Búsqueda web {#web-search}

En **Inteligencia**, después de **Modelos**, **Búsqueda web** enumera con qué puede buscar tu tripulación en la web, cada uno con un interruptor.

- **Codex** busca con tu plan de Codex y cuenta para su asignación; las búsquedas de tu tripulación van a OpenAI. Aparece mientras haya una suscripción de Codex conectada.
- **Claude** busca con tu plan de Claude y cuenta para su asignación; las búsquedas van a Anthropic. Aparece mientras haya una suscripción de Claude conectada.
- **Brave Search** y **Exa** aparecen cuando los agregas con tu propia clave de API, después de tus planes; sus búsquedas van a ese servicio, cobradas a tu clave.
- **Exa Free** es la búsqueda pública gratuita de Exa, sin cuenta; Exa puede guardar las búsquedas que recibe. Siempre está ahí, al final.

Todas las fuentes empiezan permitidas.
Un tripulante busca con la búsqueda de su propio plan cuando esa fuente está permitida y, si no, con la primera fuente permitida de la lista.
Un tripulante que trabaja en otro de tus ordenadores busca desde ese ordenador, con las suscripciones conectadas allí, y se salta un plan del que ese ordenador no tiene ninguna.
Solo se envían las palabras que busca, nunca tu proyecto.
Cuando Exa Free está ocupado, el tripulante recibe el aviso de que está limitado por ahora y vuelve a intentarlo más tarde o usa direcciones que conoce.
Desactiva todas las fuentes y tu tripulación no tendrá herramienta de búsqueda.
Tab llega a cada interruptor, y la barra espaciadora lo activa o desactiva.

Debajo de la lista, **Agregar servicio de búsqueda** ofrece **Brave Search** y **Exa con tu clave**, para un servicio de búsqueda que pagas con tu propia clave de API.
Elige uno, pega su clave de API y elige **Agregar**; el campo nunca muestra la clave, y Escape cancela.
Infinitary guarda la clave en [Secretos](/es/secrets/) y la envía solo a ese servicio, con cada búsqueda.
El servicio aparece entonces en la lista después de tus planes y antes de Exa Free, con su propio interruptor.
Si el servicio rechaza tu clave, su fila lo dice: quita el servicio y vuelve a agregarlo con una clave que funcione.
Para quitar un servicio, elige **Quitar** en su fila y luego **Quitar servicio**; Infinitary olvida su clave.

## Generación de imágenes {#image-generation}

En **Inteligencia**, después de **Búsqueda web**, **Generación de imágenes** enumera con qué puede crear imágenes tu tripulación, cada uno con un interruptor.

- **Codex** crea imágenes con el modelo de imágenes de OpenAI a través de tu plan de Codex y cuenta para su asignación; la indicación del tripulante y las imágenes que nombra van a OpenAI. Aparece mientras haya una suscripción de Codex con un plan de pago conectada, en esta computadora o en una que ejecuta tu trabajo.
- **Grok** crea imágenes con Grok Imagine de xAI a través de tu suscripción de Grok y cuenta para su asignación; la indicación del tripulante y las imágenes que nombra van a xAI. Aparece mientras haya una suscripción de Grok conectada, en esta computadora o en una que ejecuta tu trabajo; una clave de API de Grok nunca crea imágenes.

Cada uno empieza activado.
Un tripulante crea una imagen cuando su trabajo necesita una, como un icono, un sprite o una ilustración, y la guarda como un PNG o JPEG nuevo en su copia de trabajo o en la carpeta de su tarea, nunca encima de un archivo.
Mira cada imagen antes de usarla.
Tu tripulación prueba primero con Codex y luego con Grok. Grok solo crea imágenes JPEG sin fondo transparente, así que un PNG o una imagen transparente sale solo de Codex.
Un tripulante que trabaja en otra de tus computadoras crea sus imágenes allí, con las suscripciones conectadas en esa computadora.
Los planes Free de Codex no crean imágenes, y cuando se agota la asignación de un plan tu tripulación no crea más con él, salvo que **Seguir con créditos** esté activado para esa cuenta.
Tu tripulación crea imágenes con Grok solo mientras el medidor de Grok muestre créditos compartidos disponibles.
Desactiva un interruptor y tu tripulación no crea imágenes con él.
Tab llega a cada interruptor y Espacio lo activa o desactiva.

## Conversaciones largas {#long-conversations}

Cuando una conversación se alarga, tu primer oficial y tu tripulación la resumen y siguen a partir del resumen, para que cada mensaje cueste menos y siga cabiendo en el modelo.
En **Inteligencia**, **Resumir conversaciones largas a los** fija dónde ocurre.

- **Automático** resume a los 300.000 tokens, o antes si un modelo cobra más a partir de un punto más bajo.
- **150.000 tokens**, **200.000 tokens**, **300.000 tokens** o **500.000 tokens** resume en ese número, o en el límite propio del modelo si es menor.
- **El límite de cada modelo** resume solo cerca del límite propio de cada modelo, que puede ser un millón de tokens.

Cerca del límite propio de un modelo, una conversación resume un poco antes de su punto, mientras el resumen todavía tiene espacio para escribirse.
Un número más bajo cuesta menos; uno más alto conserva completa una parte mayor de la conversación.
Cuando el número que eliges deja que un modelo pase de un punto en el que sus solicitudes cuestan más, la fila nombra ese modelo y ese punto.
Una conversación ya abierta sigue un cambio en su siguiente mensaje, también en tus otras computadoras; una conversación con Claude lo sigue cuando vuelve a empezar.
