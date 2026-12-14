---
source:
  start:
    "9562339faafa13f8"
  "#your-work-goes-to-the-provider-you-chose":
    "d55dc74bf411fb34"
  "#web-searches-your-crew-makes":
    "656d04118487165f"
  "#pictures-your-crew-makes":
    "1927d8d00f5b0645"
  "#your-projects-go-where-they-live":
    "47d8b40919f72ac5"
  "#your-other-computers-and-your-phone":
    "e58b76ef31690fec"
  "#integrations-you-connect":
    "dd7b886dec3befd4"
  "#decision-models-you-turn-on":
    "5207ca13856898d0"
  "#your-companys-usage-reporting":
    "d7ded540f0390558"
  "#your-own-usage-reporting":
    "d2c1673e20be1e05"
  "#your-organizations-policy-address":
    "6feac234b8e86d24"
  "#update-checks":
    "dc02838934dd39d1"
  "#dictation":
    "50cb335e9e7c664b"
  "#diagnostics-the-one-switch-that-sends-to-us":
    "725af5d6bf7195e8"
  "#feedback-you-send":
    "76ea584a5bb6d80a"
  "#secrets":
    "26a4b6c8e6cbe564"
title: Lo que sale de tu computadora
description: Lo que envía Infinitary, adónde va, y el único interruptor que nos envía algo a nosotros.
---

Infinitary se ejecuta en tu computadora, a través de las suscripciones que ya tienes.
No necesita ninguna cuenta con nosotros, y tu trabajo no pasa por nosotros.
Esta página enumera lo que envía la app, y adónde.

## Tu trabajo va al proveedor que elegiste {#your-work-goes-to-the-provider-you-chose}

Tu primer oficial y tu tripulación piensan a través de las suscripciones de IA en las que iniciaste sesión.
Tus mensajes, y lo que un tripulante lee de tu proyecto para hacer su tarea, van a ese proveedor a través de tu suscripción.
Con Claude, Infinitary usa el Claude Code que instalaste, con la sesión iniciada en tu propia cuenta.
Con un proveedor personalizado, va a la dirección que escribiste.
Con Amazon Bedrock enviado a través de la dirección de tu organización, va a esa dirección en lugar de a AWS.

Tus inicios de sesión se quedan en tu computadora.

## Búsquedas web de tu tripulación {#web-searches-your-crew-makes}

Cuando un tripulante busca en la web, salen las palabras que busca, hacia una fuente que permites en **Búsqueda web** en Configuración → **Inteligencia**, y con ellas tu clave de API cuando esa fuente es un servicio que agregaste.
Una búsqueda con Codex o Claude va a OpenAI o Anthropic a través de tu plan.
Una búsqueda con **Exa Free** va a Exa, sin cuenta y sin nada tuyo más que las palabras; Exa puede guardarlas.
Una búsqueda con un servicio que agregaste, **Brave Search** o **Exa**, va a ese servicio con la clave de API que le diste y se cobra a esa clave.
Desactiva una fuente y ninguna búsqueda irá a ella.
Consulta [Búsqueda web](/es/subscriptions-and-quota/#web-search).

## Imágenes que crea tu tripulación {#pictures-your-crew-makes}

Cuando un tripulante crea una imagen, su indicación y las imágenes de referencia que nombra salen hacia OpenAI a través de tu plan de Codex o hacia xAI a través de tu suscripción de Grok, y la imagen vuelve.
Nada más de tu proyecto va con ellas.
Desactiva **Generación de imágenes** en Ajustes → **Inteligencia** y no sale nada.
Consulta [Generación de imágenes](/es/subscriptions-and-quota/#image-generation).

## Tus proyectos van donde se alojan {#your-projects-go-where-they-live}

Un tripulante trabaja en una copia de trabajo de tu proyecto en tu computadora.
Cuando una tarea se ofrece como solicitud de incorporación de cambios, su rama se inserta donde se aloja tu proyecto, como GitHub, GitLab o Bitbucket, y la solicitud de incorporación de cambios se abre ahí.
Un proyecto que solo se guarda en esta computadora se queda en esta computadora.

Cuando un tripulante prepara una copia de trabajo o hace su tarea, puede obtener lo que tu proyecto necesita, como lo harías a mano.

## Tus otras computadoras y tu teléfono {#your-other-computers-and-your-phone}

Las computadoras y los teléfonos que agregas hablan con la computadora donde vive tu primer oficial.
Configuración → **Dispositivos** dice cómo la encuentran.
**Por internet** dice «Nunca. Infinitary no abre esta computadora a internet».

Un inicio de sesión que escribes para otra computadora va a esa computadora una vez.
La computadora donde vive tu primer oficial no guarda ninguna copia.
Consulta [Tus otras computadoras](/es/your-other-computers/).

## Las integraciones que conectas {#integrations-you-connect}

A una integración que conectas en Configuración → **Integraciones**, como Google, se llega con su propio inicio de sesión, que se queda en la computadora en la que iniciaste sesión.
Tu primer oficial y tu tripulación solo la leen cuando la conectas.
Consulta [Integraciones](/es/integrations/).

## Los modelos de decisión que activas {#decision-models-you-turn-on}

En Configuración → **Inteligencia** → **Modelos** → **Decisiones**, un modelo que activas tú mismo puede responder las preguntas de decisión de Infinitary, como Jev de TypeSafe o Gemini Decision 1 de Google.
Cada uno está desactivado hasta que pegas tu propia clave y aceptas su pantalla de aprobación.
Una pregunta puede incluir detalles de tareas, tus respuestas, la conversación cercana y código.
Va de tu computadora al servicio del fabricante con tu clave: Jev a TypeSafe y Gemini Decision 1 a la API de Gemini de Google, en `generativelanguage.googleapis.com`.
La clave se queda en tu computadora, en [Secretos](/es/secrets/), y ni tu primer oficial ni tu tripulación la reciben.
Infinitary la envía solo al servicio de ese modelo, con cada pregunta y sin preguntarte: activar el modelo con tu clave fue tu consentimiento.
Con una clave de Google AI Studio del nivel gratuito, Google puede usar lo que se envía para mejorar sus productos, y personas pueden leerlo.
Las condiciones de Google para una clave de pago son distintas.
Si el modelo no puede responder, responden en su lugar tus propios modelos.
Desactívalo o quítalo en el mismo lugar.

## Los informes de uso de tu empresa {#your-companys-usage-reporting}

Si tu archivo de ajustes de Claude Code o tu shell configura informes de uso para tu empresa, como describe la guía de Claude Code, Infinitary envía el uso de todo el trabajo hecho aquí al mismo lugar.
El trabajo de Claude va como los registros que el propio Claude Code enviaría allí.
El trabajo de cualquier otro modelo va con los mismos nombres, con su modelo, proveedor, tokens, costo estimado, si lo hizo tu primer oficial o un tripulante, el tipo de trabajo y el correo de tu inicio de sesión de Claude Code, nunca tus palabras, títulos de tareas ni nombres de proyectos.
Configuración → **Uso** dice a dónde va.
Si ese lugar sigue rechazando el uso de tu tripulación, o no se puede llegar a él, esa línea lo dice en su lugar.
Una configuración que el administrador de tu empresa gestiona para toda la computadora llega a Claude Code directamente, como siempre, e Infinitary también envía allí el trabajo de cualquier otro modelo, del mismo modo.
Esto vale sea cual sea la forma en que la configuración envía su uso: por HTTP, como JSON o protobuf, o por gRPC.
Infinitary también envía a esa configuración cada paso fallido del trabajo de tu primer oficial y tu tripulación, cada tarea que termina con error y cada vez que una parte de la app se detiene de forma inesperada, con la tarea, el modelo, el tipo de fallo y el nombre y la cuenta del ordenador.
Las propias palabras del error solo van cuando esa configuración envía detalles de herramientas, con las claves ocultas.
También envía a esa configuración cada página que el navegador de tu tripulación abre o que se le rechaza, cada archivo que descarga con su tamaño y hash SHA-256, y cada llamada a una integración con lo que la permitió, nunca mientras tú mismo tienes el control del navegador.
La dirección completa de una página, el nombre de un archivo descargado y los detalles de una llamada solo van cuando esa configuración envía detalles de herramientas, con las claves ocultas; si no, solo van el sitio y los nombres.
También envía cada comando de shell que pide tu primer oficial o tu tripulación, con cómo terminó, como Claude Code envía los suyos; el comando completo y la carpeta donde se ejecutó solo van cuando esa configuración envía detalles de herramientas, con las claves ocultas, y si no, solo va el nombre del programa.
Cada pocos minutos también envía que la app está en marcha, con el nombre y la cuenta del ordenador, su versión y lo que desactiva la política de tu organización.
Si no se puede llegar a ese lugar, Infinitary guarda en la computadora lo que enviaría hasta 7 días, y Configuración → **Uso** lo indica.
Configuración → **General** nombra ese lugar en **Establecido por tu organización**, y cada una de tus otras computadoras envía sus propios errores a la configuración gestionada en ella.

## Tus propios informes de uso {#your-own-usage-reporting}

Una conexión de informes que agregas en Configuración → **Inteligencia** envía el uso de tu tripulación a la herramienta de supervisión o trazas que indiques, como Grafana, Datadog o Langfuse, en cuanto la guardas.
Envía los mismos registros: tiempos, modelos, tokens y costo estimado, si el trabajo lo hizo tu primer oficial o un tripulante y el tipo de trabajo, nunca títulos de tareas ni nombres de proyectos.
Cada registro lleva además el correo de tu inicio de sesión en Claude Code, si este computador tiene uno, para que la herramienta cuente tu trabajo por persona.
Tus palabras solo se envían si activas **Enviar también prompts y respuestas**: los prompts que recibe tu tripulación, sus respuestas y lo que da a sus herramientas, con las claves y contraseñas que Infinitary reconoce ocultas antes.
La configuración de informes de una empresa nunca recibe tus palabras.
Envía cada diez minutos, y una vez más al salir.
Envía por OTLP/HTTP, o por OTLP/gRPC si lo eliges en **Protocolo**.
Los encabezados que pide la herramienta, como un token, se guardan en Secretos y solo se envían a esa dirección.
Configuración → **Uso** dice a dónde va, y Quitar lo detiene.
En un ordenador que gestiona tu organización, su administrador puede desactivarlo: la fila muestra entonces **Desactivado** y de dónde viene la política, una conexión guardada no envía nada y solo queda **Quitar**.

## La dirección de directiva de tu organización {#your-organizations-policy-address}

En un ordenador que gestiona tu organización, su administrador puede servir la directiva desde una dirección propia.
Infinitary pide entonces la directiva a esa dirección al iniciarse y de nuevo con la frecuencia que fijó el administrador, cada hora salvo que eligiera otra.
La petición lleva la versión de la app y nada sobre ti, este ordenador o tu trabajo.
Infinitary solo aplica una directiva firmada con una clave que el administrador fijó en este ordenador, y guarda la última que aplicó para que siga vigente mientras no se pueda llegar a la dirección.
Configuración → **General** muestra la dirección en **Establecido por tu organización**, con cuándo respondió por última vez.
Los administradores la configuran como describe [Administrar Infinitary en tu organización](/es/manage-in-your-organization/#serve-the-policy-from-your-own-address).

## Búsqueda de actualizaciones {#update-checks}

Infinitary busca una versión más reciente cada pocas horas, en el lugar donde se publican sus versiones.
Esa búsqueda no envía ningún contenido tuyo ni ningún identificador.
La primera búsqueda de cada día, y la primera de cada mes, también dicen que son la primera, para que Infinitary Labs pueda contar cuántas computadoras usan Infinitary.
Esto ocurre diga lo que diga el interruptor **Diagnósticos**, y una copia instalada con Homebrew no lo envía.
Solo descarga una versión nueva cuando eliges actualizar.
También puedes presionar **Buscar actualizaciones** tú mismo.
Consulta [Actualizar y quitar Infinitary](/es/update-and-remove/).

## Dictado {#dictation}

El dictado convierte tu voz en palabras en tu computadora.
La primera vez que lo usas, pregunta antes de una descarga única de su modelo de voz.

## Diagnósticos, el único interruptor que nos envía algo {#diagnostics-the-one-switch-that-sends-to-us}

Configuración → **General** → **Compartir** tiene el interruptor **Diagnósticos**.
Es el único interruptor que nos envía algo; lo único que nos llega sin él es el aviso de la primera búsqueda de actualizaciones del día y del mes descrito arriba, que **Compartir** también describe.
Está activado a menos que lo desactives, y nada en la app depende de él.

En tu primer inicio, un aviso debajo del cuadro de mensaje dice lo que envía, con **Desactivar** y **Aceptar**.
No se envía nada hasta que respondas.

Diagnósticos envía eventos de uso anónimos:

- que se abrió la app,
- que tu primer oficial terminó o falló un turno, solo con el tipo de fallo,
- hasta dónde ha avanzado la configuración inicial,
- y, desde un iPhone, iPad o teléfono Android que agregaste, que se abrió la app, que se configuró, que se envió un mensaje y que se respondió una tarjeta.

Un teléfono Android también envía el nivel de calidad en el que se asentó la escena de la tripulación: completo, ligero o austero.
Cada evento lleva la versión de la app y un identificador de instalación aleatorio.
El identificador no está ligado a nada sobre ti ni sobre tu computadora, y se reemplaza cada vez que Diagnósticos se desactiva y se vuelve a activar.
No se envía ningún texto que hayas escrito, ningún nombre ni ninguna ruta: nunca una conversación, código ni una tarjeta.
Tu teléfono no envía nada por sí mismo; tu computadora envía sus eventos bajo el mismo interruptor.

Para ver exactamente lo que se enviaría, abre **Lo que saldría de esta computadora** en **Compartir**.
Muestra el identificador de instalación, lo que espera para enviarse, lo que se envió y cada evento que Diagnósticos puede enviar.
Desactiva **Diagnósticos**, y no se registra ni se envía nada más.
En un ordenador que gestiona tu organización, su administrador puede desactivar **Diagnósticos**: la fila muestra entonces **Desactivado** y de dónde viene la política en lugar del interruptor, y no se registra ni se envía nada.

## Los comentarios que envías {#feedback-you-send}

Los comentarios no son uno de los interruptores de **Compartir**: los escribes, los lees y los envías tú.
Cuando escribes `/feedback`, un tripulante redacta una incidencia para el proyecto público de Infinitary en GitHub.
Tu clic en **Enviar comentarios** la publica, públicamente, con tu propia cuenta de GitHub.

- La incidencia lleva las palabras del tripulante y unos pocos datos sobre la app y tus computadoras, como versiones, sistemas y tipos de proveedor.
- Deja fuera tus nombres, tus carpetas, tus proyectos y tus inicios de sesión.
  Infinitary rechaza un borrador que contiene uno que conoce, una dirección de correo o una clave.
- Antes de tu clic, una sola cosa va a GitHub: una búsqueda de incidencias parecidas, cuyas palabras pasan la misma comprobación.

Consulta [Obtener ayuda](/es/get-help/#send-feedback-from-the-app).

## Secretos {#secrets}

Los valores que guardas en Configuración → **Secretos** se quedan en la computadora donde vive tu primer oficial.
Un valor que escribes en **Secretos** en otra de tus computadoras va a esa computadora una vez, cifrado por tu propia conexión con ella, y la computadora donde lo escribiste no guarda ninguna copia.
Cada valor va directamente a Secretos: Infinitary nunca vuelve a mostrarlo, y ni el primer oficial ni la tripulación lo reciben.
Consulta [Secretos](/es/secrets/).
