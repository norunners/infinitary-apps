---
source:
  start:
    "7c080db9059e33bf"
  "#the-sections":
    "acc8f324980df860"
  "#general":
    "dc60d6e31ea377f5"
  "#appearance":
    "ab2db7813aa64607"
  "#fonts":
    "1aabbfb466bd221d"
  "#language":
    "525df963d359e5a4"
  "#sound":
    "ce8c318fad843683"
  "#runbooks":
    "c087bb55ce4698c1"
title: Configuración
description: Lo que contiene cada sección de Configuración, con General y Apariencia explicadas aquí y un enlace para el resto.
---

Abre Configuración con ⌘, (Ctrl+, en Linux y Windows), el botón **Configuración** de la parte superior de la ventana, o **Abrir Configuración** en la búsqueda de comandos.
Las secciones aparecen en la columna de la izquierda.
Las flechas arriba y abajo se mueven entre ellas, y Escape o **Atrás** salen de Configuración.

También puedes pedirle a tu primer oficial que cambie una opción por ti, como «cambia al tema claro» o «activa la música ambiental».

<img class="picture-dark" src="/pictures/settings-dark.webp" alt="Configuración abierta en General: las secciones a la izquierda, de General a Devices con Observe debajo, y las filas Start at login, Show in dock, notificaciones, Dictation, Your panels, Keep a closed task's working files, Purge task data y Reset Infinitary." width="1100" height="764" />
<img class="picture-light" src="/pictures/settings-light.webp" alt="Configuración abierta en General: las secciones a la izquierda, de General a Devices con Observe debajo, y las filas Start at login, Show in dock, notificaciones, Dictation, Your panels, Keep a closed task's working files, Purge task data y Reset Infinitary." width="1100" height="764" />

## Las secciones {#the-sections}

| Sección | Lo que contiene | Más |
| --- | --- | --- |
| **General** | Abrir al iniciar sesión, notificaciones, dictado, tus paneles, cuánto tiempo se conservan los archivos de trabajo de una tarea cerrada, Compartir y la versión que usas | [Abajo](#general) |
| **Apariencia** | Tamaño, tarjetas, tema, fuentes, idioma y música ambiental | [Abajo](#appearance) |
| **Paneles** | Dónde va cada panel en los costados de la ventana, cuáles se muestran, y quitar los tuyos | [Paneles](/es/panels/#arrange-your-panels) |
| **Teclado** | Tu conjunto de teclas, y las teclas de cada comando y **Mostrar la tecla cuando el campo de entrada no tiene el foco** | [Teclado](/es/keyboard/) |
| **Proyectos** | Tus proyectos, y para cada uno su cuidado, cómo se fusiona y dónde se ejecuta | [Proyectos](/es/projects/) |
| **Inteligencia** | Tus suscripciones de IA, el modelo de tu primer oficial, los modelos que usa tu tripulación y un límite de gasto | [Suscripciones y asignación](/es/subscriptions-and-quota/) |
| **Manuales** | La guía que sigue tu primer oficial para tipos de trabajo, incluida la tuya | [Manuales](/es/runbooks/) |
| **Uso** | Cuánto han usado tu primer oficial y tu tripulación | [Uso](/es/subscriptions-and-quota/#usage) |
| **Automatización** | Indicaciones que se ejecutan según un horario o cuando pasa algo, y trabajos que siguen en marcha | [Automatización](/es/automation/) |
| **Integraciones** | Tus inicios de sesión de GitHub, GitLab y Bitbucket, los servicios que conectas, como Google, y lo que cada uno puede hacer sin preguntarte | [Integraciones](/es/integrations/) |
| **Secretos** | Valores que tu tripulación usa pero nunca ve, y los sitios en los que iniciaste sesión en el navegador de una tarea | [Secretos](/es/secrets/) |
| **Dispositivos** | Tus otras computadoras y teléfonos, y cómo encuentran esta computadora | [Tus otras computadoras](/es/your-other-computers/), [iPhone y iPad](/es/iphone-and-ipad/) |

En una computadora que controla a tu primer oficial desde otro lugar, Apariencia, Teclado y Paneles pertenecen a esa computadora, y las demás secciones a la computadora donde vive tu primer oficial.
Consulta [Tus otras computadoras](/es/your-other-computers/).

## General {#general}

- **Abrir al iniciar sesión** abre Infinitary cuando inicias sesión en tu computadora.
- **Mostrar en el Dock**, en una Mac, oculta el icono del Dock cuando está desactivado, mientras la ventana se queda.
- **Avisarme cuando mi primer oficial me necesite** envía una notificación discreta para decisiones e informes mientras la ventana está en segundo plano.
- **Dictado** te deja presionar o mantener una tecla para hablar en lugar de escribir, y lo convierte en palabras en tu computadora.
  Desactivado deja la tecla y el micrófono a otras apps.
  Consulta [El primer oficial](/es/the-first-mate/#talk-instead-of-typing).
- **Tus paneles** retira todos los paneles que tu primer oficial construyó para ti, y los que agregaste, hasta que lo vuelvas a activar.
- **Conservar los archivos de trabajo de una tarea cerrada** elige cuánto tiempo se conservan las pruebas, la carpeta temporal y los borradores de un tripulante después de que su tarea se cierra: **Una semana**, **30 días**, **90 días**, **Un año** o **Hasta que los elimine**.
  Un tiempo más largo los mueve a una carpeta de archivos de trabajo conservados, aparte del registro de la tarea, y los elimina cuando termina el tiempo.
  **Abrir carpeta** los muestra, y **Eliminar** los elimina todos tras una pregunta; un tiempo más corto dice de cuántas tareas elimina archivos y pregunta antes.
  En una computadora que hace trabajo, pasan a una carpeta de archivos de trabajo conservados en esa computadora, y la fila muestra cuánto conserva cada computadora.
  Una computadora con una versión anterior sigue borrando la carpeta temporal de una tarea al cerrarse, y deja sus demás archivos donde están hasta que termina el tiempo.
  Algunos archivos se van por su propia regla elijas lo que elijas: los archivos de Google a los 30 días, la copia de trabajo de una tarea al cerrarse y los archivos que Infinitary crea para sí mismo.
  Otros quedan fuera del alcance de Infinitary: los archivos propios de los programas de IA, los borradores que dejan en la carpeta temporal de tu computadora, lo que guardan los proveedores de IA, los registros en el host de tu proyecto y tus copias de seguridad.
- **Eliminar los datos de las tareas** quita todas las tareas, con su copia de trabajo, sus notas, sus tarjetas y sus archivos de trabajo conservados, y el conocimiento que registró tu tripulación.
  Tus proyectos, inicios de sesión y configuración se conservan.
  Presiona **Eliminar** y luego **Confirmar la eliminación**.
- **Restablecer Infinitary** devuelve Infinitary en esta computadora al estado en que quedó al instalarlo.
  Elimina todo lo que Infinitary guarda aquí, incluidas las tareas, los inicios de sesión, los Secretos, la configuración y los dispositivos vinculados, mientras que los proyectos en tus propias carpetas conservan todos sus archivos y commits.
  Presiona **Restablecer**, luego **Restablecer Infinitary**, y confirma que eres tú como te lo pida tu computadora.
  Consulta [Restablecer Infinitary](/es/update-and-remove/#reset-infinitary).
- **Compartir** contiene el interruptor **Diagnósticos**, una línea sobre lo que nos dice la búsqueda de actualizaciones diga lo que diga ese interruptor, y **Lo que saldría de esta computadora**.
  **Política de privacidad** abre nuestra política de privacidad, que está en inglés, en tu navegador; la Configuración del teléfono → **General** también la tiene.
  Consulta [Lo que sale de tu computadora](/es/what-leaves-your-computer/#diagnostics-the-one-switch-that-sends-to-us).
- **Versión** nombra la versión que usas, y vuelve a abrir cada nota de versión que se te mostró.
  Debajo, Infinitary dice si estás al día, con un botón como **Buscar actualizaciones**.
  Consulta [Actualizar y quitar Infinitary](/es/update-and-remove/).

En una computadora que controla a tu primer oficial desde otro lugar, General también enumera **Inicios de sesión en sitios web**: los sitios en los que iniciaste sesión en el [navegador de una tarea](/es/the-crews-browser/#signed-in-sites) ahí.
En la computadora donde vive tu primer oficial, están en **Sitios con sesión iniciada**, en **Secretos**.

Puedes quitar un panel propio o añadido desde la lista sin volver a activar los paneles, incluso en modo seguro.
Con **Tus paneles** desactivado, la lista aparece debajo del interruptor en **Ajustes → General**. Elige **Quitar** junto al panel y confirma.

## Apariencia {#appearance}

- **Tamaño** agranda el texto y todo lo que lo rodea, al 100, 110, 125 o 150 %.
- **Tamaño predeterminado de las tarjetas** elige cómo se abren las tarjetas: **Habitual**, **Ancha**, **Completa** o **Maximizada**.
  Aun así puedes cambiar el tamaño de cada tarjeta.
- **Mantener las tarjetas maximizadas** mantiene maximizada cada tarjeta después de que maximizas una, hasta que restauras una.
- **Nombres de los modelos de la tripulación** muestra los nombres de los modelos mientras tus tripulantes usan una sola órbita.
- **Agrupar la animación de la tripulación por proyecto** junta a los tripulantes de cada proyecto en la animación de la tripulación, sea cual sea la computadora que los ejecuta.
  Viene desactivado y aparece mientras tengas dos proyectos o más.
  También puedes cambiarlo desde la búsqueda de comandos o pedírselo a tu primer oficial.
- **Velo de la ventana**, en una Mac, define cuánto del color del tema cubre el fondo difuminado.
  40 % es el valor predeterminado, que mantiene el texto legible sobre un escritorio claro.
- **Tema** es **Oscuro**, **Claro** o uno de trece temas con el nombre que les dio su autor, como **Dracula**, **Catppuccin Mocha** o **Rosé Pine Dawn**.
  Tu elección cambia al instante los colores de la ventana, sus tarjetas y sus paneles, y las flechas del teclado pasan de una opción a otra.
  Para tener un tema propio, descríbeselo a tu primer oficial, por ejemplo «una terminal verde antigua»: lo guarda en **Tuyos** y lo aplica al instante, e Infinitary mantiene cada color fácil de leer.
  **Describe el tuyo** empieza ese mensaje, y **Quitar** borra el tema tuyo que tienes puesto.
  Tus temas están en todas tus computadoras, así que **Quitar** lo saca de todas, y una computadora que lo tenía puesto vuelve a **Oscuro** o **Claro**.

### Fuentes {#fonts}

Infinitary tiene tres fuentes que puedes elegir:

- **Fuente de la app**: las palabras de la ventana, sus paneles, botones y Configuración.
- **Fuente de lectura**: lo que escribe la tripulación en las tarjetas.
  Se queda en **La misma que la fuente de la app** hasta que elijas otra.
- **Fuente de código**: el código, las teclas y las claves de las tareas.

Cada una ofrece la fuente propia de Infinitary, **Fuente de esta computadora**, o una de tus **Fuentes instaladas**.

### Idioma {#language}

**Idioma** define las palabras que muestra Infinitary, y el idioma en el que te escriben tu primer oficial y tu tripulación.
El inglés es el predeterminado.
Los demás son chino simplificado, chino tradicional, japonés, coreano, español, francés, alemán, portugués como se escribe en Brasil, vietnamita, árabe y ruso, cada uno nombrado en su propio idioma.
Algunas partes de Infinitary todavía se muestran en inglés.

### Sonido {#sound}

**Música ambiental** reproduce música tranquila hecha en tu computadora mientras suena, así que nunca se repite.
Sigue a la tripulación, y suena cuando algo te espera.
Está desactivada hasta que la activas.

- **Estilo** elige la música, entre diez estilos de cuatro tipos: **Espacio**, **Piratas**, **Náutico** e **Isla**.
  Empieza en **Infinitary**.
- **Tu propia música** tiene **Describe la tuya**, que empieza un mensaje para tu primer oficial.
  Describe la música que quieres, y tu primer oficial la escribe como un estilo, en la lista **Tuyos** de **Estilo**.
  **Quitar** aparece mientras está elegido uno de tus propios estilos, y lo saca de la lista.
  Tus estilos también están en todas tus computadoras, así que **Quitar** lo saca de todas, y una computadora que lo reproducía pasa a **Infinitary**.
- **Volumen** define qué tan fuerte suena la música.
- **Pausar cuando no estés**, en una Mac o una PC con Windows, pausa la música mientras tu pantalla está apagada o bloqueada, para que no mantenga despierta tu computadora.
  Vuelve a sonar cuando regresas, y está activado hasta que lo desactivas.

Un botón de sonido aparece justo antes de **Configuración**, en la parte superior de la ventana, esté la música activada o desactivada.
Presiónalo para activar o desactivar la música; el interruptor **Música ambiental** cambia con él.
Deja el puntero sobre él y muestra el nombre de la música que suena; déjalo sobre el nombre, o presiónalo, para elegir otro estilo de la lista que aparece debajo.
La búsqueda de comandos también tiene **Reproducir o detener la música ambiental** y **Elegir la música ambiental**.

## Manuales {#runbooks}

Un manual es una guía escrita que tu primer oficial y tu tripulación siguen para un tipo de trabajo.

- **Incluidos** enumera los que vienen con Infinitary.
  **Ver** lee uno, y su interruptor lo activa o lo desactiva.
- **Tuyos** enumera los manuales que agregaste o hiciste con tu primer oficial.
- **Crea los tuyos** tiene **Tu carpeta de manuales**, donde viven, con **Abrir carpeta**.
  Para hacer uno, pídeselo a tu primer oficial con tus propias palabras.

[Lo que puedes pedir](/es/what-you-can-ask-for/) muestra parte del trabajo que guían los manuales incluidos, como las lecciones y los proyectos pequeños por diversión.
Consulta [Manuales](/es/runbooks/).
