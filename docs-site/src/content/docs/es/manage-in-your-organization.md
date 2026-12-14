---
source:
  start:
    "4fedbfcecd3cbbc3"
  "#what-you-can-turn-off":
    "76b616b8e61f2914"
  "#allow-only-some-kinds-of-remote-connection":
    "7fd06f337df30086"
  "#ask-the-person-before-another-device-drives-a-computer":
    "afd182ab4ca0e4e3"
  "#approval-modes-and-automatic-review":
    "66c1a478bc69b9e8"
  "#the-reviewers-rules":
    "e5a1fb566fedc593"
  "#run-your-organizations-hooks":
    "b8d462f8e5666041"
  "#allow-only-some-mcp-servers":
    "1559cf764ae221be"
  "#limit-what-the-crews-browser-opens":
    "4f28b2714f8f4613"
  "#keep-sign-ins-to-your-organizations-accounts":
    "e0c30b9396bd948f"
  "#download-the-samples":
    "056a924464d3f6ae"
  "#where-the-policy-lives":
    "02e77818291fbab3"
  "#on-a-mac":
    "645ff194b2de3ae1"
  "#on-windows":
    "c23dbab501f94316"
  "#on-linux-or-as-a-file-on-any-computer":
    "eaa7155044bb5e4b"
  "#the-strictest-value-wins":
    "1318ffac50392861"
  "#serve-the-policy-from-your-own-address":
    "ee0604c45b0b09a0"
  "#what-the-address-answers":
    "4d92d93e26ab946a"
  "#how-each-computer-reads-it":
    "191d5d4a4676b70b"
  "#what-people-see-on-a-managed-computer":
    "98a4862b3e42bdd3"
  "#what-the-switches-leave-out":
    "526cad75fc76f61d"
  "#send-usage-errors-and-an-audit-log-to-your-collector":
    "f8a79c67f5187092"
  "#the-managed-settings-file":
    "79c91f2078ffd095"
  "#keep-the-collectors-token-out-of-the-file":
    "3e2e6bce455f7caa"
  "#what-arrives":
    "89c997088b75a360"
  "#the-audit-events":
    "4fdab5b94a3bacad"
  "#forward-audit-events-to-your-siem":
    "abc321695ed3b305"
  "#notice-a-computer-that-stops-reporting":
    "bab1f76afa9a90de"
  "#what-the-audit-log-leaves-out":
    "b8c39dcd133b423f"
  "#infinitary-is-its-own-harness":
    "d9d106eb6360d399"
  "#carry-over-a-claude-code-or-codex-policy":
    "574e2da20251fd52"
  "#what-claude-code-and-antigravity-still-enforce":
    "906c4068edf75cdb"
title: Administrar Infinitary en tu organización
description: Para administradores. Desactiva el navegador de la tripulación, el acceso remoto, los Diagnósticos y los informes de uso propios de una persona, limita los sitios que abre el navegador de la tripulación y las cuentas en las que inicia sesión, pide un permiso antes de que otro dispositivo controle una computadora, limita cuánto hace la tripulación por su cuenta y ejecuta tus propios hooks antes de cada acción de la tripulación, en las computadoras que administras, con un perfil de Mac, una directiva de grupo de Windows o un archivo de directiva, y envía el uso, los errores y un registro de auditoría a tu propio recopilador.
---

Esta página es para quien administra computadoras que ejecutan Infinitary.
Una directiva que estableces desactiva partes de Infinitary en una computadora que administras, y ni la persona que la usa ni los proyectos en los que trabaja pueden volver a activarlas.
Infinitary no necesita para esto ninguna cuenta ni ningún servidor nuestro: cada computadora lee la directiva de lugares en los que solo un administrador puede escribir.

## Lo que puedes desactivar {#what-you-can-turn-off}

Cada ajuste es un interruptor: `true` desactiva su parte, y `false`, o dejarlo fuera, no desactiva nada.

| Clave | Lo que `true` desactiva |
| --- | --- |
| `disableBrowser` | El navegador de la tripulación. Ninguna tarea abre una página web en un navegador propio, y una tarea no tiene la pestaña **Navegador**. Un navegador ya abierto se cierra. |
| `disableRemoteAccess` | Toda conexión desde o hacia otro dispositivo. Los teléfonos, las tabletas y las demás computadoras no pueden vincularse ni conectarse, y se detienen el Tailscale integrado, las conexiones por SSH, las copias del primer oficial guardadas en otra computadora y las notificaciones al teléfono. Solo la ventana y la línea de comandos de esta computadora llegan a su primer oficial. |
| `disableDiagnostics` | Los Diagnósticos. Infinitary no guarda ni envía Diagnósticos desde esta computadora ni desde los teléfonos vinculados a ella, y olvida su ID de instalación y los eventos que esperan para enviarse. |
| `disableUsageConnection` | Los informes de uso propios de la persona. No se puede agregar ni editar ninguna conexión de informes en Configuración, y una ya guardada no envía nada, mientras **Quitar** se sigue ofreciendo. Una configuración de informes de la empresa en los ajustes administrados de Claude Code no es esta conexión y sigue informando. |

Cada computadora lee su propia directiva.
Cuando una tarea se ejecuta en otra de las computadoras de la persona, sigue la más estricta de las directivas de las dos computadoras, así que una directiva en la computadora donde vive el primer oficial también rige el trabajo que envía a otro lugar.
Los Diagnósticos y la conexión de informes de uso solo envían desde la computadora donde vive el primer oficial, así que `disableDiagnostics` y `disableUsageConnection` se aplican ahí.

Una versión de Infinitary que no conoce una clave la muestra en Configuración y no desactiva nada por ella.

## Permitir solo algunos tipos de conexión remota {#allow-only-some-kinds-of-remote-connection}

En lugar de desactivar todas las conexiones remotas, `allowRemoteAccess` enumera los tipos que siguen permitidos, y cada tipo que deja fuera queda cerrado en ambos sentidos.

| Tipo | Lo que permite |
| --- | --- |
| `phones` | Teléfonos y tabletas: vincularlos, su conexión, el Tailscale integrado para un teléfono lejos de la computadora y las notificaciones al teléfono. |
| `computer-windows` | La ventana de otra computadora que controla a este primer oficial, y la ventana de esta computadora que controla al de otra. |
| `work-computers` | Otras computadoras que ejecutan trabajo: vincularlas por un enlace, un comando o su dirección, encontrar computadoras cercanas, el Tailscale integrado, las copias del primer oficial guardadas ahí, y tomar el relevo del primer oficial y moverlo. |
| `this-computer-users` | Otra cuenta de esta computadora que ejecuta trabajo. Se conecta por la interfaz de loopback de la propia computadora, así que este tipo por sí solo no abre nada a la red. |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

Una lista vacía no permite ningún tipo, igual que `disableRemoteAccess`.
Cuando varios lugares establecen la lista, solo siguen permitidos los tipos que todos incluyen, y `disableRemoteAccess` prevalece sobre cualquier lista.
Un lugar que no se puede leer no permite ningún tipo.
Una conexión de un tipo que sale de la lista se cierra de inmediato.

Cada ejemplo incluye la lista: en el perfil de Mac, elimina `disableRemoteAccess` y las dos líneas del comentario que rodea la lista; en Windows, habilita **Allow only some kinds of remote access** y pon un tipo en cada línea; con archivos, elimina `disableRemoteAccess` de `managed-policy.json` y agrega `remote-access.json` a `managed-policy.d`.
En Windows, poner esa directiva en **Deshabilitada**, o habilitarla sin ninguna línea, no limita nada, igual que **No configurada**; para no permitir ningún tipo allí, habilita **Turn off remote access** (`disableRemoteAccess`).

## Preguntar a la persona antes de que otro dispositivo controle una computadora {#ask-the-person-before-another-device-drives-a-computer}

Un interruptor más, `requireLocalApproval`, mantiene el acceso remoto activado, pero pregunta antes.
En una computadora cuya propia directiva lo pone en `true`, ningún otro dispositivo controla Infinitary allí hasta que la persona frente a esa computadora lo permita:

- el primer oficial de otra computadora que abre allí una conversación de la tripulación, le envía mensajes, copia un archivo desde ella o actualiza Infinitary allí;
- una ventana en otra computadora, o un teléfono o una tableta, que controla al primer oficial que vive allí.

La persona responde en la ventana de Infinitary en esa computadora, en una notificación del sistema con **Permitir** y **Ahora no**, o, en una computadora sin pantalla, con `work allow` y `work end` en una terminal.
Un programa que inició la tripulación no puede responder.
Un permiso nombra el dispositivo que lo pidió y dura 8 horas, salvo que la persona lo retire antes en Configuración o con `work end`.
Una actualización pregunta cada vez, y nombra la versión que hay allí y la versión a la que pasaría.
En una terminal, `work allow --update` permite solo esa actualización.
Mientras una computadora espera, la tarea del otro dispositivo indica **Esperando permiso en** esa computadora.
Tras **Ahora no**, una tarea que Infinitary colocó por su cuenta pasa a otra computadora, y una tarea que pusiste en esa computadora espera en Pendientes hasta que la inicies.

## Modos de aprobación y revisión automática {#approval-modes-and-automatic-review}

Cada persona elige **Acciones de la tripulación** en Configuración → **General**: cuánto hace su tripulación sin su sí.
`allowedApprovalModes` limita los modos que puede elegir, y `autoReview` le da al revisor automático las reglas de tu organización.

| Modo | En Configuración | Un comando, una petición web o una edición fuera de la copia del proyecto propia del tripulante |
| --- | --- | --- |
| `full` | **Acceso total** | Se ejecuta. |
| `auto` | **Revisión automática** | Se ejecuta cuando el revisor lo permite. |
| `ask` | **Preguntar antes** | Se ejecuta solo después del sí de la persona en una tarjeta que nombra exactamente esa acción, una sola vez. |

Leer archivos, y editar dentro de la copia del proyecto propia del tripulante, se ejecutan en todos los modos.
El modo rige para cada modelo que usa la tripulación, sea cual sea el proveedor que lo ejecuta.

Mientras ningún lugar establezca `allowedApprovalModes`, todos los modos están permitidos y **Acceso total** es el predeterminado.
En cuanto un lugar establece esa clave, un modo sigue permitido solo cuando cada lugar que la establece incluye ese modo.
Cuando no queda ninguno, o un lugar no se puede leer, solo se permite `ask`.
Un modo que la directiva no permite se muestra en Configuración pero no se puede elegir, y una tripulación cuya elección no está permitida trabaja en el modo permitido más cercano que sea más estricto.

### Las reglas del revisor {#the-reviewers-rules}

Con **Revisión automática**, un revisor comprueba cada una de esas acciones antes de que se ejecute.
Lee la acción, el objetivo de la tarea, las propias palabras de la persona, el trabajo reciente del tripulante y las reglas, y confía en los remotos propios del proyecto y en el host donde se aloja el proyecto.
Por su cuenta, detiene los datos de clientes o personales, los secretos o las credenciales que vayan a cualquier lugar en el que no confía, y un inicio de sesión, una contraseña, un código o un paso de autenticación multifactor que la persona no pidió.
Una acción detenida se ejecuta solo después del sí de la persona en una tarjeta.
Una revisión que falla, o que tarda más de 20 segundos, también detiene la acción.
El revisor es el modelo de decisión que la persona eligió en Configuración; cuando ninguno responde, cada acción revisada espera el sí de la persona.

`autoReview` agrega tus reglas, escritas en palabras sencillas, en las cuatro listas que usa el ajuste `autoMode` de Claude Code:

| Lista | Sus reglas |
| --- | --- |
| `environment` | Le cuentan al revisor sobre tu organización, como los repositorios, dominios y servicios en los que confía. |
| `allow` | Nombran acciones que el revisor deja ejecutar. |
| `soft_deny` | Nombran acciones que detiene a menos que una regla `allow` o las propias palabras de la persona las cubran; el sí de la persona todavía puede dejar ejecutar una. |
| `hard_deny` | Nombran acciones que siempre detiene; ningún sí deja ejecutar una. |

Las reglas de todos los lugares se unen.
Cada lista contiene como máximo 64 reglas, y todas las listas juntas como máximo 16.000 caracteres; por encima de eso, **Revisión automática** no está permitida, porque una regla nunca se recorta.

## Ejecutar los hooks de tu organización {#run-your-organizations-hooks}

Un hook es un comando que revisa cada acción que realiza un tripulante, antes o después de que se ejecute, y puede detenerla.
`hooks` establece los hooks de tu organización, con la misma forma que el ajuste `hooks` propio de Claude Code, así que puedes copiar los hooks que tu organización ya le da a Claude Code.
Se ejecutan antes que los hooks propios de cada persona, en cada acción que cubren, con cada modelo que usa la tripulación, tenga la persona **Hooks** activado o no.
`allowManagedHooksOnly` en `true` conserva solo los hooks de tu organización: los hooks propios de cada persona y los de sus proyectos dejan de ejecutarse, y **Hooks** en Configuración muestra **Desactivado** y no se puede cambiar hasta que la clave desaparezca.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "/opt/example-org/bin/command-guard",
            "timeout": 30
          }
        ]
      }
    ]
  },
  "allowManagedHooksOnly": true
}
```

Cada evento contiene grupos de hooks, y el `matcher` de cada grupo nombra las acciones que cubre con cada modelo, como `Bash` para los comandos de shell o `Edit|Write` para las ediciones y los archivos nuevos.
Infinitary ejecuta hooks `command` en `PreToolUse`, antes de una acción, y en `PostToolUse`, después de ella; Configuración muestra un hook de cualquier otro evento o tipo como no ejecutado.
Un hook responde como en Claude Code: antes de una acción, el código de salida 2 o `deny` la detiene, y `ask` la retiene hasta el sí de la persona; después de una acción, el código de salida 2 o `block` hace fallar su resultado.
Un hook que no puede iniciarse, o que se ejecuta más allá de su `timeout` en segundos (60 si se omite), detiene la acción, o hace fallar su resultado después de ella.

Instala cada programa que ejecuta un hook en una ruta absoluta, en una carpeta en la que solo los administradores puedan escribir, ya que quien puede cambiar el programa decide lo que hace el hook.
Un hook que Infinitary no puede ejecutar tal como está escrito detiene cada acción que cubre, para que un error nunca deje pasar una acción: un programa o script nombrado sin su ruta absoluta, un archivo de la carpeta del proyecto, un `matcher` que no es una expresión regular, o un `timeout` que no está entre 1 y 600 segundos.
Infinitary no lee el filtro `if` de Claude Code, así que un hook que lo tiene se ejecuta en cada acción que cubre su `matcher`.

Los hooks de todos los lugares se unen, y cada hook se ejecuta una sola vez, sin importar cuántos lugares lo nombren.
Un lugar que no se puede leer no agrega ningún hook y activa `allowManagedHooksOnly`.
Cuando una tarea se ejecuta en otra de las computadoras de la persona, allí también se ejecutan los hooks de la directiva propia de esa computadora.
Con Claude, un hook que también contienen los ajustes administrados propios de Claude Code se deja a Claude Code, que lo ejecuta una vez según sus propias reglas, junto a los hooks de la persona en lugar de antes que ellos.

Cada ejemplo incluye ambas claves: en el perfil de Mac, elimina las dos líneas del comentario que las rodea; en Windows, habilita **Run your organization's hooks**, con los hooks como texto JSON en una sola línea, y **Run only your organization's hooks**; con archivos, agrega `hooks.json` a `managed-policy.d`.
Reemplaza el comando del ejemplo por la ruta del programa que instalaste, ya que hasta que haya un programa allí, el hook de ejemplo detiene cada comando de shell.

## Permitir solo algunos servidores MCP {#allow-only-some-mcp-servers}

`allowedMcpServers` enumera los servidores MCP que pueden ejecutarse, y `deniedMcpTools` enumera las herramientas que la tripulación no puede llamar en ellos, con las formas de entrada de la configuración administrada de Claude Code.
Una entrada nombra un servidor por `serverUrl`, una dirección en la que `*` representa cualquier serie de caracteres, o por `serverCommand`, el programa y sus argumentos exactamente como se ejecutan.
Un `serverUrl` se compara por esquema, host, puerto y ruta por separado, así que un `*` en el host nunca llega a la ruta, y ni las mayúsculas del host ni un puerto predeterminado escrito como `:443` cambian nada.
Un patrón sin ruta cubre todas las rutas de su servidor, y uno sin puerto solo el puerto predeterminado del esquema, así que escribe `:*` para cualquier puerto; un patrón sin `://`, como `*`, se compara con la dirección entera, así que su `*` llega a la ruta.

```json
{
  "allowedMcpServers": [
    { "serverUrl": "https://mcp.notion.com/*" },
    { "serverUrl": "https://*.googleapis.com/*" },
    { "serverCommand": ["npx", "-y", "@modelcontextprotocol/server-memory"] }
  ],
  "deniedMcpTools": [
    { "serverUrl": "https://mcp.example.com/*", "tools": ["delete_page"] }
  ]
}
```

Cuando varios lugares definen `allowedMcpServers`, un servidor solo se ejecuta si todas las listas lo nombran; una lista vacía no permite ninguno, y tampoco un lugar que no se puede leer.
Una herramienta que cualquier lugar deniega queda denegada.
El nombre de una herramienta también puede llevar `*`, así que `delete_*` deniega toda herramienta cuyo nombre empiece por `delete_`.
Notion, Linear, Atlassian, Slack y los servicios de Google también se conectan mediante servidores MCP, y se reconocen por direcciones como `https://mcp.slack.com/mcp` y `https://gmailmcp.googleapis.com/mcp/v1`.
Mientras `allowedMcpServers` esté definido, se rechaza un comando que define `PATH` o una variable que carga otro código, como `NODE_OPTIONS`, `LD_PRELOAD` o `DYLD_INSERT_LIBRARIES`, para que un comando de la lista ejecute solo su propio programa.
Un servidor que la lista deja fuera no se puede agregar, y uno agregado antes se detiene y muestra **Bloqueado por tu organización**, conservando sus claves y su inicio de sesión, hasta que la persona lo quite o tú lo permitas.
La fila de Google muestra **Bloqueado por tu organización** cuando la lista no permite ninguno de los servicios de Google, y se conserva su inicio de sesión; mientras la lista permita algunos, se rechazan las acciones de la tripulación en los demás.
En Windows, escribe cada entrada como su texto JSON en una línea propia, como `{"serverUrl":"https://mcp.notion.com/*"}`.
Infinitary lee solo estas claves: `allowedMcpServers` y `deniedMcpServers` en la configuración administrada de Claude Code limitan a Claude Code, no a Infinitary.

## Limitar lo que abre el navegador de la tripulación {#limit-what-the-crews-browser-opens}

Cinco claves más limitan el navegador de la tripulación en la computadora donde se ejecuta, sin desactivarlo.
Una tarea en otra de las computadoras de la persona sigue también para estas claves la más estricta entre la directiva de esa computadora y la directiva donde vive el primer oficial, como con cualquier otra clave.

| Clave | Lo que hace |
| --- | --- |
| `browserBlockedUrls` | Una lista de direcciones que ninguna página ni marco del navegador de la tripulación abre. |
| `browserAllowedUrls` | Una lista de las únicas direcciones que abre una página o un marco. Una dirección que nombran ambas listas sigue bloqueada. |
| `browserRequestHeaders` | Encabezados que el navegador agrega a cada solicitud a las direcciones que nombra cada regla. |
| `disableBrowserDownloads` | `true` impide que el navegador guarde cualquier archivo que ofrezca un sitio web. |
| `disableBrowserHttpOverride` | `true` quita **Abrir por http**, así que el navegador nunca abre un sitio web público por http simple. |

Escribe cada dirección como lo hace la directiva `URLBlocklist` de Chrome, así una lista que mantienes para Chrome se puede pegar tal cual:

- `example.com` abarca ese sitio y todo nombre bajo él, con cualquier esquema y ruta;
- `.example.com`, con un punto inicial, abarca solo `example.com` en sí;
- `https://*` abarca toda dirección https, y `*` toda dirección;
- `example.com:8443` abarca solo ese puerto, y `example.com/admin` esa ruta y toda ruta bajo ella.

`*.example.com` no coincide con nada, como en Chrome; escribe `example.com` en su lugar.
Una dirección con una consulta, o una dirección `file:`, aparece en Configuración como una que esta versión no lee, y no coincide con nada.

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

Las listas juzgan las páginas y los marcos que abre el navegador, como hace la lista de Chrome: una imagen o un script que una página carga desde una dirección bloqueada se sigue cargando.
Cuando varios lugares establecen una lista de bloqueo, se bloquea toda dirección que incluya cualquiera de ellos.
Cuando varios lugares establecen una lista de permitidas, solo siguen permitidas las direcciones que todos incluyen, así que escribe las mismas entradas en cada uno.
Una lista de permitidas también impide que el navegador abra las páginas propias de esta computadora, como un servidor de desarrollo o una vista previa que sirve una tarea; incluye `localhost` y `127.0.0.1` para conservarlas.
Chrome suele configurarse con una `URLBlocklist` de `*` y excepciones en `URLAllowlist`; aquí una dirección que nombra una lista de bloqueo sigue bloqueada, así que pon esas excepciones solo en `browserAllowedUrls` y deja `*` fuera de `browserBlockedUrls`.
Un lugar que no se puede leer desactiva el navegador de la tripulación.

### Limitar los inicios de sesión a las cuentas de tu organización {#keep-sign-ins-to-your-organizations-accounts}

Varios servicios de inicio de sesión limitan un navegador a las cuentas propias de tu organización cuando cada solicitud que reciben lleva un encabezado que nombra esas cuentas.
Cada regla de `browserRequestHeaders` es un objeto con las direcciones a las que va (`urls`, escritas como arriba), el `name` del encabezado y su `value`:

```json
{
  "browserRequestHeaders": [
    {
      "urls": ["google.com"],
      "name": "X-GoogApps-Allowed-Domains",
      "value": "example.com,example.org"
    }
  ]
}
```

| Servicio | Encabezado y valor | Direcciones | Página del proveedor |
| --- | --- | --- | --- |
| Restricciones de inquilino v2 de Microsoft Entra | `sec-Restrict-Tenant-Access-Policy`: `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net`, `.login.live.com` y los demás hosts de inicio de sesión que enumera Microsoft | [Configurar las restricciones de inquilino v2](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Restricciones de inquilino v1 de Microsoft Entra | `Restrict-Access-To-Tenants`: los dominios o ID de tus inquilinos, separados por comas; y `Restrict-Access-Context`: el ID de tu directorio | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net` | [Restringir el acceso a un inquilino](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`: tus dominios, separados por comas | `google.com` | [Bloquear el acceso a cuentas personales](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`: el ID de tu espacio de trabajo u organización; y `X-Slack-Allowed-Workspaces`: los ID de los espacios de trabajo u organizaciones permitidos, separados por comas | `slack.com` | [Aprobar espacios de trabajo de Slack para tu red](https://slack.com/help/articles/360024821873) |
| Dropbox | El encabezado y el valor que Dropbox da a tu equipo para el control de red | Las direcciones que nombra Dropbox | [Control de red](https://help.dropbox.com/security/network-control) |

El control de red de Dropbox forma parte de sus planes para empresas, y Dropbox da el encabezado a cada equipo en lugar de nombrarlo en su página, así que pide ambos a Dropbox antes de escribir la regla.
Un servicio que necesita dos encabezados lleva dos reglas con las mismas direcciones.

Las reglas de todos los lugares se suman.
Cuando dos reglas dan a un encabezado valores distintos para la misma dirección, el navegador no abre nada en esa dirección, ya que enviar cualquiera de los dos valores relajaría el otro, y Configuración nombra el encabezado y sus direcciones.
El propio navegador establece algunos encabezados, como `Host` y `Cookie`, y una regla que nombra uno hace ilegible su lugar.

En una Mac, escribe cada regla como un `<dict>` dentro de un `<array>`; en un archivo, como los objetos de arriba; en Windows, como el texto JSON de una regla en cada valor numerado de una subclave `browserRequestHeaders`, como se escriben las directivas de lista de Chrome, o como un solo `REG_SZ` que contiene todo el arreglo JSON.
Las listas de bloqueo y de permitidas se escriben como cualquier otra lista: un `<array>` de elementos `<string>` en una Mac, y un `REG_MULTI_SZ` o una subclave de valores numerados en Windows.

## Descargar los ejemplos {#download-the-samples}

Cada ejemplo pone los cinco interruptores en `true`, permite solo **Revisión automática** y **Preguntar antes**, y da una regla de ejemplo en cada lista de revisión.
Elimina una clave, o pon un interruptor en `false`, para dejar esa parte activada, y reemplaza las reglas de ejemplo por las tuyas.
Cada uno incluye además un ejemplo de los hooks de tu organización, separado del resto hasta que instales el programa que ejecuta ([Ejecutar los hooks de tu organización](#run-your-organizations-hooks)).

- [Perfil de configuración de Mac](/policy/infinitary.mobileconfig) (`infinitary.mobileconfig`)
- [Plantilla administrativa de Windows](/policy/Infinitary.admx) (`Infinitary.admx`) y [su archivo de idioma en inglés](/policy/en-US/Infinitary.adml) (`en-US/Infinitary.adml`)
- [Archivo de directiva](/policy/managed-policy.json) (`managed-policy.json`), y para su carpeta `managed-policy.d` un [archivo de hooks](/policy/managed-policy.d/hooks.json), un [archivo de dirección de directiva](/policy/managed-policy.d/policy-address.json) y un [archivo de lista de acceso remoto](/policy/managed-policy.d/remote-access.json) que permite los teléfonos y el trabajo en otras computadoras

## Dónde está la directiva {#where-the-policy-lives}

Infinitary lee cada lugar de los que siguen que contiene una directiva, en cada inicio y de nuevo en los 30 segundos siguientes a un cambio, sin reiniciar.
Nada en la carpeta personal de la persona ni en los datos propios de Infinitary se lee nunca como directiva.

| Computadora | Lugar | Quién lo escribe |
| --- | --- | --- |
| Mac | Un perfil de configuración con una carga de ajustes para `com.getinfinitary.infinitary`, que macOS guarda en `/Library/Managed Preferences` | Tu servicio de administración de dispositivos, o un administrador que instala el perfil |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` y `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | La directiva de grupo, o cualquier herramienta de administración que importe plantillas administrativas o establezca valores del registro |
| Mac | `managed-policy.json` en `/Library/Application Support/Infinitary` | Un administrador |
| Windows | `managed-policy.json` en `C:\ProgramData\Infinitary` | Un administrador |
| Linux | `managed-policy.json` en `/etc/infinitary` | Un administrador |

Junto a `managed-policy.json`, también se lee cada archivo `.json` de una carpeta `managed-policy.d`, así que puedes agregar una directiva por partes.

### En una Mac {#on-a-mac}

Sube `infinitary.mobileconfig` a tu servicio de administración de dispositivos como perfil personalizado, y asígnalo a las Mac que administras.
La carga de ajustes del perfil tiene el tipo `com.getinfinitary.infinitary`, y sus claves son las de arriba: cada interruptor `<true/>` o `<false/>`, `allowedApprovalModes` un `<array>` de modos en `<string>`, `autoReview` un `<dict>` cuyas claves son los nombres de las listas, cada una un `<array>` de reglas en `<string>`, y `hooks` un `<dict>` cuyas claves son los eventos, cada uno un `<array>` de grupos en `<dict>`.
Para probarlo en una sola Mac, abre el archivo y luego apruébalo en Ajustes del Sistema → **General** → **Gestión de dispositivos** con la contraseña de un administrador.
Un perfil instalado para una cuenta se aplica solo a esa cuenta.

### En Windows {#on-windows}

Copia `Infinitary.admx` en `C:\Windows\PolicyDefinitions` e `Infinitary.adml` en `C:\Windows\PolicyDefinitions\en-US`, o en el almacén central de tu dominio.
Las directivas aparecen entonces en **Plantillas administrativas** → **Infinitary**, tanto en Configuración del equipo como en Configuración de usuario.
**Habilitada** escribe el valor `1`, que desactiva su parte, y **Deshabilitada** escribe `0`, que no desactiva nada.
**Limit the crew's approval modes** recibe los modos permitidos, uno por línea, **Automatic review rules** recibe las reglas de cada lista, una por línea, y **Run your organization's hooks** recibe los hooks como texto JSON en una sola línea, como muestra su explicación.
Sin las plantillas, establece tú mismo cada interruptor como un `REG_DWORD` de `1` bajo cualquiera de las dos claves de directiva, `allowedApprovalModes` como un `REG_MULTI_SZ` de modos, `autoReview` como una subclave que contiene, por cada lista, un `REG_MULTI_SZ` de reglas con el nombre de la lista, y `hooks` como un `REG_SZ` que contiene el texto JSON de los hooks.

### En Linux, o como archivo en cualquier computadora {#on-linux-or-as-a-file-on-any-computer}

Pon `managed-policy.json` en la carpeta del sistema de la computadora, por ejemplo en Linux:

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

El archivo es un objeto JSON con las claves de arriba: cada interruptor `true` o `false`, `allowedApprovalModes` un arreglo de modos, `autoReview` un objeto con las cuatro listas, cada una un arreglo de reglas, y `hooks` un objeto de eventos, como lo escriben los ajustes de Claude Code.
Deja que solo los administradores puedan escribir en la carpeta y sus archivos, porque cualquiera que pueda eliminar un archivo de directiva puede levantarla.
En Windows, crea tú mismo `C:\ProgramData\Infinitary` y da a los usuarios estándar solo acceso de lectura, ya que de lo contrario cualquier cuenta puede crear esa carpeta y ser dueña de lo que contiene.

## Gana el valor más estricto {#the-strictest-value-wins}

Cuando más de un lugar establece una clave, gana el valor más estricto: una parte está desactivada cuando cualquier lugar la desactiva.
Un lugar que pone una clave en `false` nunca vuelve a activar lo que otro lugar desactivó, así que la única forma de levantar un ajuste es eliminarlo de cada lugar que lo establece.
Para `allowedApprovalModes`, un modo sigue permitido solo cuando cada lugar que establece la clave lo incluye, `autoReview` une las reglas de todos los lugares, y `hooks` une los hooks de todos los lugares.

Un lugar que contiene una directiva pero no se puede leer entera, como un archivo que no es JSON válido o un valor del tipo equivocado, cuenta como si desactivara todas las partes y permite solo **Preguntar antes**.
Configuración lo nombra, para que veas qué lugar corregir.

## Servir la directiva desde tu propia dirección {#serve-the-policy-from-your-own-address}

En lugar de enviar un perfil o un archivo nuevo cada vez, puedes servir la directiva desde una dirección HTTPS propia, firmada con una clave que solo tú tienes.
Un lugar en la computadora nombra la dirección con tres claves:

| Clave | Contiene |
| --- | --- |
| `policyAddress` | La dirección, solo `https`, sin nombre de usuario ni contraseña. |
| `policyKeys` | De una a cuatro claves públicas Ed25519, en base64, que pueden firmar la directiva. |
| `policyRefreshMinutes` | Cada cuánto se vuelve a leer la dirección, de 15 a 1440 minutos; 60 si se deja fuera. |

Cada ejemplo las incluye: en el perfil de Mac, elimina las dos líneas del comentario que las rodea; en Windows, habilita **Read the policy from an address**; con archivos, agrega `policy-address.json` a `managed-policy.d`.
En Windows, **Deshabilitada** o **No configurada** no lee ninguna dirección, y todas las demás directivas que establezcas se siguen aplicando.
Reemplaza la dirección y la clave del ejemplo por las tuyas, ya que nadie tiene la mitad privada de la clave del ejemplo y su directiva nunca se aplica.

### Lo que responde la dirección {#what-the-address-answers}

La dirección responde un objeto JSON con dos valores en base64: `policy`, los bytes exactos de la directiva, y `signature`, la firma Ed25519 de esos bytes.
La directiva es un objeto JSON que contiene `serial`, un número entero que nunca baja, un momento `expires` opcional y cualquier clave de arriba:

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

Para crear una clave y firmar una directiva con OpenSSL 3:

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

Sirve `answer.json` en la dirección, y mantén la clave de firma fuera de las computadoras que administras.
Fija una segunda clave para pasar a una nueva sin interrupción.

### Cómo la lee cada computadora {#how-each-computer-reads-it}

Cada computadora lee la dirección cuando Infinitary se inicia, y luego cada `policyRefreshMinutes`, sin nada en la petición que nombre a la computadora o a la persona.
Se conecta directamente, sin proxy, y no sigue redirecciones.
Aplica una copia solo cuando una clave fijada verifica su firma, su número de serie no es menor que el último aplicado y no ha caducado, y conserva la última copia válida, que sigue aplicándose mientras no se pueda llegar a la dirección, hasta su `expires`.
Antes de la primera copia válida, y cuando una respuesta está mal firmada, es más antigua o ha caducado, la dirección cuenta como no legible, lo que desactiva todas las partes.

Para implementarla por etapas, da a cada grupo de computadoras un perfil o un archivo que nombre su propia dirección.

## Lo que ven las personas en una computadora administrada {#what-people-see-on-a-managed-computer}

Configuración → **General** muestra **Establecido por tu organización**, solo en una computadora que administras, con una fila por cada clave que estableces y el lugar del que viene.
Nada ahí se puede cambiar en la app.
Un lugar que no se puede leer, y las claves o valores que esta versión no conoce, tienen cada uno una fila propia.

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="Configuración, General, con Establecido por tu organización entre Restablecer Infinitary y Compartir: Navegadores de tareas y Conexiones desde otros dispositivos indican Desactivado, desde el perfil de configuración." width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="Configuración, General, con Establecido por tu organización entre Restablecer Infinitary y Compartir: Navegadores de tareas y Conexiones desde otros dispositivos indican Desactivado, desde el perfil de configuración." width="984" height="492" />

- Con el navegador de la tripulación desactivado, una tarea no tiene la pestaña **Navegador**, y a un tripulante que pide un navegador se le dice que tu organización lo desactivó.
  Los inicios de sesión en sitios web guardados de antes siguen en la lista de Configuración, con **Quitar** todavía disponible.
- Con el acceso remoto desactivado, Configuración → **Dispositivos** dice que tu organización lo desactivó, y no ofrece ninguna forma de vincular.
  Los dispositivos vinculados siguen en la lista, y se vuelven a conectar en cuanto se levanta la directiva, sin vincularse de nuevo.
  El iPhone o iPad de la persona muestra esta computadora como fuera de alcance.
- Con solo algunos tipos de conexión remota permitidos, Configuración → **Dispositivos** nombra los tipos que tu organización permite y solo ofrece agregar esos.
  El interruptor **Puede controlar a tu primer oficial** o **Puede aceptar trabajo** de una computadora vinculada aparece desactivado cuando su tipo queda fuera, con tu organización como motivo.
- Con los Diagnósticos desactivados, su fila en Configuración → **General** indica **Desactivado**, con el lugar que lo establece, en lugar del interruptor.
- Con los informes de uso desactivados, su fila en Configuración → **Inteligencia** indica **Desactivado** de la misma forma, y solo ofrece **Quitar** para una conexión ya guardada.
- Con un permiso obligatorio, su fila nombra la regla, y cada permiso vigente aparece en la lista con **Retirar todos los permisos** al lado.
- Con los modos de aprobación limitados, **Acciones de la tripulación** en Configuración → **General** ofrece todos los modos pero deja que la persona elija solo uno permitido, y dice en qué modo trabaja la tripulación cuando su elección no está permitida.
  **Establecido por tu organización** muestra los modos permitidos y cuántas reglas contiene cada lista de revisión.
- Con hooks establecidos, **Hooks** en Configuración → **General** muestra los hooks de tu organización en **Establecido por tu organización**, de solo lectura, cada uno con su comando, su límite de tiempo, el lugar del que viene y si se ejecuta.
  Con solo los hooks de tu organización permitidos, **Hooks** muestra **Desactivado** con el lugar que lo establece, y los hooks propios de la persona no se pueden activar ni cambiar.

Consulta [Configuración](/es/settings/#general) para el resto de General, y [Lo que sale de tu computadora](/es/what-leaves-your-computer/) para lo que envía cada parte.

## Lo que dejan fuera los interruptores {#what-the-switches-leave-out}

- La shell de un tripulante todavía puede ejecutar un comando que abra el navegador predeterminado de la persona, como `open` en una Mac o `xdg-open` en Linux.
- Las herramientas propias de Claude para obtener páginas y buscar en la web, y cualquier comando de red que ejecute la shell de un tripulante, siguen funcionando con el navegador de la tripulación desactivado.
- Los enlaces y los inicios de sesión que abre la persona se siguen abriendo en su navegador predeterminado.
- La app para iPhone y iPad no lee ninguna directiva propia: muestra una computadora con el acceso remoto desactivado como fuera de alcance, sin nombrar la directiva.
- Con el acceso remoto desactivado, la computadora sigue llegando a los proveedores de IA que usas y a los hosts donde se alojan los proyectos, y sigue buscando actualizaciones.

## Enviar el uso, los errores y un registro de auditoría a tu recopilador {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary envía al recopilador de OpenTelemetry de tu organización lo que necesitas para usarlo en muchas computadoras: el uso de cada proveedor de IA, los errores, un latido y un registro de auditoría de lo que hizo la tripulación fuera de los proyectos de la persona.
No tiene una configuración propia para esto: lee la configuración de informes de la configuración administrada de Claude Code, el archivo que un administrador ya usa para recopilar los informes propios de Claude Code.
Lee ese archivo por sí mismo, así que también informa una computadora donde nadie usa Claude Code ni inicia sesión en él.
Nada en la configuración propia de la persona la anula, y la persona no puede quitarla en la app.

Cada computadora lee su propia configuración administrada y envía sus propios errores, su latido y sus eventos de auditoría.
La computadora donde vive el primer oficial envía el uso de cada tarea, incluidas las tareas que ejecuta en las demás computadoras de la persona.
Configuración → **General** nombra el host de tu recopilador en **Establecido por tu organización**.

### El archivo de configuración administrada {#the-managed-settings-file}

Pon el archivo donde Claude Code lee su configuración administrada en cada sistema:

| Computadora | Lugar |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

Infinitary lee la misma configuración cuando tu servicio de administración de dispositivos la entrega de otra forma que Claude Code lee, como un perfil de Mac para `com.anthropic.claudecode` o el registro de Windows.
Descarga un ejemplo para empezar:

- [Configuración administrada para una Mac o Linux](/policy/claude-code/managed-settings.json) (`claude-code/managed-settings.json`)
- [Configuración administrada para Windows](/policy/claude-code/windows/managed-settings.json) (`claude-code/windows/managed-settings.json`)

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com:4318",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_RESOURCE_ATTRIBUTES": "department=engineering"
  },
  "otelHeadersHelper": "/usr/local/bin/otel-headers"
}
```

| Clave | Qué hace |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` activa los informes. |
| `OTEL_METRICS_EXPORTER` | `otlp` envía los recuentos de uso y el latido. |
| `OTEL_LOGS_EXPORTER` | `otlp` envía el registro de cada llamada de IA, los errores y el registro de auditoría. Sin ella, no se envía ningún error ni evento de auditoría. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` o `grpc`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | La dirección de tu recopilador. La clave propia de cada señal, como `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, también funciona. |
| `OTEL_LOG_TOOL_DETAILS` | `1` agrega al registro de auditoría las direcciones completas, los comandos y las entradas de las integraciones, y a los errores sus mensajes. Omítela para enviar solo sitios y nombres. |
| `OTEL_RESOURCE_ATTRIBUTES` | Etiquetas propias, como un equipo, en cada registro. |
| `otelHeadersHelper` | Un comando que imprime los encabezados que pide tu recopilador, como un token. |

El cliente propio de Claude Code lee el mismo archivo y envía sus propios informes, así que el trabajo de cada proveedor llega con los mismos nombres.
Un archivo de configuración administrada que usa `policyHelper` no envía nada de Infinitary, ya que Infinitary nunca sabe lo que decide ese ayudante.

### Mantener el token del recopilador fuera del archivo {#keep-the-collectors-token-out-of-the-file}

El archivo de configuración administrada debe poder leerlo cada cuenta que usa la computadora, así que un token escrito en él, como en `OTEL_EXPORTER_OTLP_HEADERS`, puede leerlo cualquier cuenta local.
Usa `otelHeadersHelper` en su lugar: un comando que imprime un objeto JSON de encabezados, como `{"Authorization": "Bearer …"}`.
Infinitary lo ejecuta como lo hace Claude Code, cuando envía por primera vez y de nuevo cada 29 minutos, así que puede entregar un token de corta duración.
Haz que el comando obtenga su token de un lugar que solo puedan leer las cuentas adecuadas, como tu servicio de administración de dispositivos o el certificado propio de la computadora, en lugar de un archivo que cualquier cuenta puede leer.
Claude Code usa los encabezados del comando solo sobre `http/protobuf` y `http/json`, así que conserva el protocolo de los ejemplos si usas uno.

### Lo que llega {#what-arrives}

Cada registro lleva `infinitary.computer` (`home` para la computadora donde vive el primer oficial, `work` para una que ejecuta sus tareas), el nombre de la computadora como `host.name`, la cuenta con la que se ejecuta Infinitary como `user.name` y, cuando lo hay, el correo con el que la persona inició sesión en Claude Code como `user.email`.

- **Uso**: las métricas `claude_code.cost.usage` y `claude_code.token.usage` y un registro `claude_code.api_request` por cada llamada de IA, cada uno con su `provider`, como Claude Code nombra los suyos.
- **Errores**: un registro `infinitary.error` por cada paso fallido del primer oficial o de un tripulante, cada tarea que termina con error y cada cierre inesperado de los procesos propios de Infinitary, con `error.source`, `error.kind`, el rol, el proveedor y el modelo.
  Con `OTEL_LOG_TOOL_DETAILS` activado, agrega el `message` del error, con las claves ocultas y cortado a los 1000 caracteres.
- **Latido**: la métrica `infinitary.heartbeat` cada 5 minutos, y `infinitary.report.waiting` («Detectar una computadora que deja de informar» más abajo).
- **Eventos de auditoría**: los registros que se nombran abajo.

### Los eventos de auditoría {#the-audit-events}

Cada evento de auditoría es un registro cuyo cuerpo es su nombre, como los eventos propios de Claude Code, con `event.name` y `event.timestamp`.
Cada uno lleva además:

| Campo | Contiene |
| --- | --- |
| `infinitary.audit.id` | Un id por evento, el mismo en cada recopilador al que llega, para poder descartar una repetición. |
| `infinitary.task.id`, `infinitary.task.key` | La tarea a la que pertenece. |
| `infinitary.role` | `firstmate` o `crewmate`. |
| `infinitary.harness` | `pi`, `claude` o `antigravity`. |

Los eventos, sus campos propios y lo que `OTEL_LOG_TOOL_DETAILS` agrega a cada uno:

- `infinitary.browser.page`: cada página que el navegador de la tripulación abrió o rechazó.
  Lleva el sitio como `url.domain`, `browser.outcome` (`opened` o `refused`) y, en un rechazo, el motivo como `browser.refusal`.
  La opción agrega la dirección completa como `url.full`.
- `infinitary.browser.download`: cada descarga, una vez al empezar y otra al terminar (`download.phase`).
  Lleva `url.domain`, `file.size`, `download.outcome` (`completed`, `cancelled`, `interrupted` o `not-saved`) y, al final de una que se completó, el SHA-256 del archivo como `file.hash.sha256`.
  La opción agrega `url.full` y el nombre del archivo como `file.name`.
- `infinitary.integration.call`: cada llamada a una integración.
  Lleva `integration.kind`, `integration.connection`, `integration.action`, `integration.effect` (`reads`, `changes` o `sends`), `integration.caller`, el sí que la dejó ejecutarse como `integration.approval` e `integration.outcome` (`ran`, `refused`, `unknown` o `asked`).
  La opción agrega la entrada de la llamada como `integration.input`, cortada a los 2000 caracteres.
- `claude_code.tool_result` con `tool_name` `Bash`: cada comando de shell que pidió el primer oficial o un tripulante, como Claude Code envía los suyos.
  Lleva `tool_use_id`, `success`, `duration_ms`, `tool_parameters` con el nombre del programa como `bash_command` y, cuando se conoce, el código de salida como `infinitary.shell.exit_code`.
  La opción agrega a `tool_parameters` el comando completo y su descripción como `full_command` y `description`, lo mismo como `tool_input`, y la carpeta relativa al proyecto como `infinitary.shell.folder`; el comando se corta a los 2000 caracteres.
- `infinitary.shell.job_end`: un comando que siguió ejecutándose en segundo plano, cuando termina.
  Lleva `tool_use_id`, `infinitary.shell.job_id`, `infinitary.shell.exit_code`, `success` y `duration_ms`.

Las claves, los tokens y las contraseñas que Infinitary reconoce se ocultan antes de cortar nada, y se quitan el nombre de usuario y la contraseña de una dirección.
Una sesión en Claude no envía ningún `claude_code.tool_result` de Infinitary: el cliente propio de Claude Code envía uno por cada uno de sus comandos, según el mismo `OTEL_LOG_TOOL_DETAILS`.

### Reenviar los eventos de auditoría a tu SIEM {#forward-audit-events-to-your-siem}

Tu recopilador puede enviar los eventos de auditoría a tu SIEM por sus nombres y todo lo demás a tu sistema de observabilidad.
Este [ejemplo de OpenTelemetry Collector](/policy/otel-collector.yaml) (`otel-collector.yaml`), para la distribución contrib del recopilador, hace eso:

```yaml
processors:
  filter/audit-events:
    error_mode: ignore
    logs:
      log_record:
        - >-
          not (body == "infinitary.browser.page"
          or body == "infinitary.browser.download"
          or body == "infinitary.integration.call"
          or body == "claude_code.tool_result"
          or body == "infinitary.shell.job_end")

service:
  pipelines:
    logs/siem:
      receivers: [otlp]
      processors: [filter/audit-events, batch]
      exporters: [otlphttp/siem]
```

El filtro deja solo los eventos de auditoría en la canalización del SIEM, mientras las demás canalizaciones siguen recibiendo cada registro.
`claude_code.tool_result` también lleva las demás herramientas que informa el cliente propio de Claude Code; para quedarte solo con los comandos de shell, escribe esa línea como `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`.
Reemplaza las direcciones del ejemplo por las tuyas, y define `SIEM_TOKEN` donde se ejecuta el recopilador.

### Detectar una computadora que deja de informar {#notice-a-computer-that-stops-reporting}

Cada computadora envía `infinitary.heartbeat` cuando Infinitary se inicia y cada 5 minutos después, con `host.name`, `user.name`, la versión como `infinitary.version`, un resumen de la directiva que lee como `infinitary.policy.digest` y las partes que la directiva desactiva como `infinitary.policy.on`.
Crea una alerta para una computadora cuyo latido se detiene durante más tiempo del que esperas que una computadora esté suspendida o apagada, y para un resumen distinto del resto de su grupo, que indica una directiva que alguien cambió o quitó.

Cuando no se puede llegar a tu recopilador, Infinitary guarda en la computadora lo que enviaría durante un máximo de 7 días o 100 MB, lo envía cuando el recopilador responde y luego envía un `infinitary.error` con `error.kind` `report_dropped` que cuenta lo que tuvo que descartar.
`infinitary.report.waiting` cuenta los lotes en espera, así que un hueco seguido de una ráfaga indica una interrupción, no una computadora que dejó de informar.
Tras un minuto de envíos fallidos, Configuración → **Uso** le indica a la persona que los informes no llegan a tu recopilador.

### Lo que deja fuera el registro de auditoría {#what-the-audit-log-leaves-out}

- Los procesos hijos propios de un comando, como lo que inicia un script: el registro anota cada comando que pidió el primer oficial o un tripulante.
- Todo lo que hace la persona mientras tiene el control del navegador de la tripulación, como iniciar sesión en un sitio.
- Las indicaciones, las respuestas y los títulos de las tareas. El cliente propio de Claude Code sigue `OTEL_LOG_USER_PROMPTS` como de costumbre.
- Una computadora cuya configuración administrada usa `policyHelper`, y una cuya configuración administrada no envía registros.
- Un marco dentro de una página, y un paso a `about:blank`.
- Una llamada a una integración rechazada antes de comprobarse, como una para una conexión que no existe.
- La salida de un comando en segundo plano detenido cuando termina su tarea.
- Los usos de Secretos y las fusiones: Secretos guarda su propio historial de usos.

## Infinitary es su propio entorno de ejecución {#infinitary-is-its-own-harness}

Infinitary es el entorno de ejecución en el que trabajan su primer oficial y su tripulación.
Ejecuta modelos a través de otros programas —Pi dentro de Infinitary, y los programas Claude Code y Antigravity que la persona instaló—, pero no deja la tripulación en manos de la directiva propia de cada programa.
Estableces las reglas de la tripulación en un solo lugar, la directiva de esta página, y las mismas reglas rigen sea cual sea el modelo o el proveedor en el que se ejecute una tarea.

### Trasladar una directiva de Claude Code o Codex {#carry-over-a-claude-code-or-codex-policy}

Cada control de abajo equivale al ajuste de Claude Code o Codex que tiene al lado, así que una directiva existente se puede volver a escribir aquí.

- **Dónde estableces las reglas**
  - Infinitary: la directiva de esta página, como perfil de configuración de Mac, directiva de grupo de Windows, archivo de directiva o dirección de directiva.
  - Claude Code: los ajustes administrados, como `managed-settings.json`, un perfil de administración de dispositivos, el registro de Windows o ajustes administrados por servidor.
  - Codex: `requirements.toml` y la configuración administrada.
- **Cómo se combinan los lugares**
  - Infinitary: gana el valor más estricto de todos los lugares, y un lugar que no se puede leer cuenta como el más estricto.
  - Claude Code: el nivel administrado está por encima de cualquier otro nivel de ajustes.
  - Codex: los requisitos limitan lo que la configuración puede elegir.
- **Qué modos de aprobación se permiten**
  - Infinitary: `allowedApprovalModes`.
  - Claude Code: `permissions.disableBypassPermissionsMode` y `permissions.disableAutoMode`.
  - Codex: `allowed_approval_policies` y `allowed_approvals_reviewers`.
- **Cuándo pregunta la tripulación a una persona**
  - Infinitary: **Acciones de la tripulación**, con **Acceso total**, **Revisión automática** o **Preguntar antes**, una tarjeta para todo lo delicado o costoso, y el clic de una persona para cada fusión.
  - Claude Code: los modos de permisos (`defaultMode`) y las reglas `ask`.
  - Codex: `approval_policy`.
- **Las reglas del revisor automático**
  - Infinitary: `autoReview`.
  - Claude Code: `autoMode`, con las mismas cuatro listas.
  - Codex: `guardian_policy_config` de Auto-review.
- **Cada acción que realiza un tripulante**
  - Infinitary: una comprobación antes de cada acción en cada modelo, donde las lecturas y ediciones dentro de la copia del proyecto propia del tripulante se ejecutan y el modo de aprobación decide el resto.
  - Claude Code: los hooks `PreToolUse` y las reglas de permisos (`permissions.allow`, `ask` y `deny`).
  - Codex: la política de aprobación y el sandbox.
- **Hooks que revisan cada acción**
  - Infinitary: `hooks`, con la forma de Claude Code, y `allowManagedHooksOnly`, con cada modelo.
  - Claude Code: `hooks` y `allowManagedHooksOnly` en los ajustes administrados.
  - Codex: sin equivalente.
- **Qué puede tocar la tripulación**
  - Infinitary: cada tripulante trabaja en su propia copia del proyecto, e Infinitary no tiene un sandbox propio.
  - Claude Code: `sandbox` y las reglas de permisos.
  - Codex: `allowed_permission_profiles` o `allowed_sandbox_modes`.
- **A qué herramientas externas se llega**
  - Infinitary: las integraciones, cada acción permitida siempre, para una tarea, una vez, o preguntada cada vez.
  - Claude Code: `allowedMcpServers` y `deniedMcpServers`.
  - Codex: `mcp_servers`.
- **El navegador de la tripulación y las conexiones desde otros dispositivos**
  - Infinitary: `disableBrowser` y `disableRemoteAccess`.
  - Claude Code y Codex: sin equivalente.
- **Qué modelo se ejecuta**
  - Infinitary: las cuentas que conecta la persona, y los modelos que Infinitary elige entre ellas.
  - Claude Code: `model` y `availableModels`.
  - Codex: `model`.
- **Registros de uso para tu empresa**
  - Infinitary: una configuración de informes de Claude Code en los ajustes administrados sigue informando, y `disableUsageConnection` desactiva los informes propios de la persona.
  - Claude Code: las claves de informes de `env` y `otelHeadersHelper`.
  - Codex: `otel`.

Los requisitos de Codex no se leen: un modelo de Codex se ejecuta dentro de Infinitary, a través de Pi, donde la directiva de esta página es la única.
Vuelve a escribir aquí una directiva de Codex existente; hasta que lo hagas, un modelo de Codex sigue solo la directiva de esta página.

### Lo que Claude Code y Antigravity siguen aplicando {#what-claude-code-and-antigravity-still-enforce}

Dos de los programas a través de los que Infinitary ejecuta modelos son programas completos con una directiva de empresa propia, que aplican en cada sesión pida lo que pida Infinitary.
Un modelo en cualquiera de los dos responde a dos directivas, la de esta página y la de su programa; un modelo a través de Pi responde solo a la de esta página.

- **Claude Code** lee sus ajustes administrados en cada sesión: sus reglas `deny` y `ask`, sus hooks, su sandbox, sus listas de servidores MCP, las reglas `autoMode` de su modo automático y los modos de permisos que acepta.
  Infinitary le pide solo un modo que esos ajustes permitan: omitir permisos cuando se permite, si no el modo automático, si no el modo que pregunta antes, en el que cada acción, salvo una lectura o una edición dentro de la copia del proyecto propia del tripulante, espera el sí de la persona en una tarjeta.
  Los ajustes administrados por servidor pueden llegar a Claude Code solo después de que se inicia: cuando desactivan la omisión de permisos, el Claude Code de un tripulante pasa al modo que permiten y el tripulante sigue trabajando.
  Una acción que Claude Code retiene para una persona se ejecuta solo después del sí de la persona en una tarjeta.
  Cuando tu directiva de Claude Code impone el modo automático, el propio revisor de Claude decide cada acción, con tus reglas `autoReview` pasadas como su ajuste `autoMode`, y no se consulta además al revisor de Infinitary, así que nunca se acumulan dos revisiones.
  Configuración → **General** nombra una directiva de Claude Code que desactiva la omisión de permisos, y dice en qué modo trabajan los tripulantes de Claude.
- **Antigravity** ejecuta su propio bucle de agente con la cuenta de Google de la persona y bajo las condiciones de Google.
  Le pregunta a Infinitary antes de cada acción, e Infinitary responde a cada una con la misma comprobación que a cualquier otro modelo, con su propio revisor en **Revisión automática**.
  Una acción que Antigravity rechaza por su cuenta sigue rechazada.

Infinitary nunca afloja la directiva de ninguno de los dos programas: no pasa ningún ajuste que la debilite, y nunca ejecuta una acción rechazada por otro camino.
