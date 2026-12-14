---
source:
  start:
    "9d7e569be61670c2"
  "#the-stack":
    "825662c3f206eb1f"
  "#which-project-a-card-is-about":
    "18593b55bd1241fb"
  "#the-list":
    "67cce1561ba5ecb6"
  "#side-by-side-on-a-wide-window":
    "2de24cc20d9b6468"
  "#notes-and-decisions":
    "bf6b3aee1900440d"
  "#answering-a-decision":
    "bcfa5ef78ceec0be"
  "#old-and-new-wording":
    "c05bed1b00287465"
  "#the-reply-field-and-the-thread":
    "8861058583725f9d"
  "#pointing-at-part-of-a-card":
    "59a116f170d01d5d"
  "#pointing-at-a-picture":
    "fcd6ef23f15f740f"
  "#putting-a-card-aside":
    "991e188c22a3d426"
  "#maximizing-a-card":
    "85b900b8ab9b6012"
  "#when-a-card-no-longer-fits":
    "7933ab3dbe226270"
  "#finding-words-in-a-card":
    "b8d71a7e044ef381"
  "#links-in-a-card":
    "385e226415cbfc72"
  "#merge-cards":
    "2d88f0eeb6edcf79"
  "#critique-a-plan":
    "b0dd380476e9a04a"
  "#things-only-you-can-do":
    "025ed1270e1337c3"
  "#past-cards":
    "db44c21a731ab8a2"
title: Tarjetas y decisiones
description: Cómo tu primer oficial y tu tripulación te traen respuestas y decisiones como tarjetas, y cómo responderlas.
---

Una tarjeta es la forma en que tu primer oficial o un tripulante te trae algo.
Lleva una respuesta, un hallazgo o una decisión, con las pruebas que la respaldan.
Las tarjetas aparecen en el centro de la ventana, sobre tu primer oficial.

## La pila {#the-stack}

Cuando hay más de una tarjeta esperando, forman una pila, y ves una a la vez.
Una tarjeta nueva llega sin apartar la que estás leyendo.
Entre las tarjetas del mismo tipo, las de tareas más urgentes van primero y luego las más antiguas; cuando cambia la prioridad de una tarea, las tarjetas se reordenan sin mover la que estás leyendo.

- **Mostrar la tarjeta siguiente**: ⇧⌘] (Ctrl+Shift+] en Linux y Windows).
- **Mostrar la tarjeta anterior**: ⇧⌘[ (Ctrl+Shift+[ en Linux y Windows).

Para encontrar una tarjeta directamente, abre la búsqueda de comandos con ⌘K (Ctrl+K en Linux y Windows) y escribe parte de su título, proyecto o clave de tarea.
Selecciona la tarjeta en **Tarjetas** y pulsa Enter para traerla al frente, incluso si la apartaste o el enfoque del proyecto la oculta.
Elige **Ir a una tarjeta** en la búsqueda de comandos para ver todas las tarjetas abiertas sin escribir un filtro.

Una tarea con una tarjeta que te espera aparece en Esperándote, en Tareas.
Las teclas de esta página son las estándar; [Teclado](/es/keyboard/) enumera cada tecla, para cada conjunto de teclas que puedes elegir.

## De qué proyecto es una tarjeta {#which-project-a-card-is-about}

Una tarjeta sobre una tarea empieza su línea superior con la clave de la tarea, como `WEB-12`.
Su parte de proyecto, `WEB`, es más brillante que su número, así que ves de un vistazo qué proyecto envió una tarjeta.
Señala la parte de proyecto, o llega a ella con Tab, para ver el nombre del proyecto, cuántas de sus tareas te esperan, trabajan ahora o están inactivas, y sus repositorios cuando tiene más de uno.
Señala el número para ver el resumen de la tarea.
Hacer clic en cualquiera de las dos partes, o pulsar Enter sobre ella, abre la tarea.
Una clave de tarea en las palabras de una tarjeta, en su conversación o en el panel Actividad se divide igual, y sus partes funcionan igual.
Una tarjeta que escribe tu primer oficial no nombra ninguna tarea en su línea superior. En su lugar nombra los proyectos de las tareas sobre las que actúa o que menciona, como `APP · WEB · first mate`, y una cuenta como `+1` para los proyectos después de los dos primeros.
Señala un proyecto, o llega a él con Tab, para ver su resumen; hacer clic en él abre la tarea de ese proyecto.

## La lista {#the-list}

Para ver todas las tarjetas en espera a la vez, pulsa **Lista** en el selector de vistas a la izquierda de los números de tarjeta, o ⇧⌘U (Ctrl+Shift+U en Linux y Windows).
El selector tiene tres partes, **Lista**, **Pila** y **Conversación**, y resalta la vista que ves; ⌥⌘← y ⌥⌘→ muestran la vista de su izquierda o de su derecha.
En reposo solo muestra la vista en la que estás; las otras dos aparecen cuando el puntero o el teclado llegan a él.
Cada tarjeta se convierte en una fila, en el mismo orden que la pila, con su tipo, la clave de su tarea, su título y cuándo llegó; un punto azul marca una tarjeta que no has leído y un punto naranja marca una en la que su tripulante está trabajando ahora (sustituye al punto azul mientras el título sigue brillante y en negrita).
Pulsa una fila, o ve a ella con ↑ y ↓ y pulsa Enter, para abrir su tarjeta.
Cuando respondes o apartas la tarjeta, vuelve la lista con la siguiente tarjeta seleccionada; Esc o **Lista** en el selector vuelve sin responder.
Bajo el puntero, una fila ofrece **Apartar**, y una nota ofrece además su propia marca, para resolverla sin abrirla.
El signo menos en la esquina superior derecha de la barra de título de la lista aparta todas las tarjetas a la vez, como hace ⌥⇧⌘M (Ctrl+Alt+Shift+M en Linux y Windows), para despejar el centro de la ventana.
Las tarjetas que apartas quedan plegadas al pie de la lista.
Pulsa **Pila** para volver a ver una tarjeta cada vez; la app recuerda tu elección.

## Lado a lado en una ventana ancha {#side-by-side-on-a-wide-window}

En una ventana ancha, la lista, la tarjeta y la conversación se muestran lado a lado como columnas, allí donde el centro de la ventana quedaría vacío junto a una tarjeta.
Con espacio para dos, la lista está junto a la tarjeta, y al abrir la conversación esta aparece en el lugar de la lista; con espacio para tres, aparecen las tres.
Solo una columna a la vez recibe ↑, ↓ y Enter, y su parte del selector aparece subrayada: ⌥⌘← y ⌥⌘→ pasan de una columna a otra, y ⇧⌘U (Ctrl+Shift+U en Linux y Windows) pasa entre la lista y la tarjeta.
En la lista, ↑ y ↓ muestran cada tarjeta a su lado a medida que avanzas, y Enter pasa a la tarjeta.
Esc vuelve a la columna de la que viniste; con dos columnas, Esc en la conversación la cierra y trae de vuelta la lista.
Una tarjeta maximizada sigue cubriendo las columnas, y Esc las trae de vuelta.
Para ver una sola vista a la vez, desactiva **Mostrar las vistas lado a lado en ventanas anchas** en Configuración, Apariencia.

## Notas y decisiones {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Una tarjeta de decisión en el centro de la ventana, encima del cuadro de mensaje: una pregunta con dos opciones, el campo de respuesta y los botones Decline, Save and defer y Approve and build." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Una tarjeta de decisión en el centro de la ventana, encima del cuadro de mensaje: una pregunta con dos opciones, el campo de respuesta y los botones Decline, Save and defer y Approve and build." width="1280" height="720" />

Una tarjeta es de uno de dos tipos, marcado en su parte superior:

- Una **Nota** te dice algo y no pregunta nada.
  Su único botón es **Entendido**, o **Hecho** cuando leerla cierra la tarea que responde.
- Una **Decisión** te pide que elijas.
  Ofrece dos o tres opciones, y la que recomienda su autor es el botón principal.

La mayoría de las decisiones también tienen un discreto botón **Rechazar**, para terminar la tarjeta sin elegir ninguna de sus opciones; escribe en el campo de abajo si quieres explicar por qué.

## Responder una decisión {#answering-a-decision}

Presiona un botón para elegir.
⌘1 (Ctrl+1 en Linux y Windows) presiona el botón principal, y de ⌘2 a ⌘4 los demás.

Algunas tarjetas hacen más de una pregunta en su cuerpo, junto a la parte a la que se refiere cada pregunta.
Elige una respuesta para cada una y luego presiona un botón para enviarlas todas juntas.
Hacer clic dentro de la tarjeta nunca envía nada por sí solo.
Para enviar tus respuestas sin elegir, presiona ⌘Enter (Ctrl+Enter en Linux y Windows) en una pregunta: van como respuesta, con lo que hayas escrito en el campo de respuesta, y la tarjeta se queda.

- No se elige nada por ti.
  La opción que recomienda su autor lleva la etiqueta **Recomendada**.
- Una pregunta que puedes omitir marca esa opción como **Predeterminada**.
  Si no tocas la pregunta, tu respuesta es la predeterminada.
- Un contador junto a los botones dice cuántas preguntas todavía necesitan respuesta.
  Cuando los botones no caben en una fila, el contador y **Rechazar** se colocan junto al campo de respuesta.
- Cada pregunta con opciones termina con **Otra cosa**.
  Elígela y escribe tu propia respuesta en el campo que se abre.

## Redacción antigua y nueva {#old-and-new-wording}

Cuando una tarjeta te pide confirmar una nueva redacción para algo que ya está en vigor, como una directriz, la indicación de una automatización, un manual o el archivo de instrucciones de un proyecto, muestra la redacción actual junto a la redacción propuesta.
Las palabras que la nueva redacción quita aparecen tachadas, y las que añade aparecen resaltadas.
En una tarjeta estrecha, la redacción propuesta queda debajo de la actual.
Una redacción muy larga, o que casi no comparte nada con la actual, se muestra entera y sin marcas.

## El campo de respuesta y el hilo {#the-reply-field-and-the-thread}

Cada tarjeta tiene, debajo de su cuerpo, un campo que dice «¿algo que agregar?», salvo la de bienvenida.
Una respuesta bajo una tarjeta que aparece mientras tu primer oficial está detenido espera a que vuelva, y la tarjeta sigue ahí hasta que tu primer oficial responde en ella.

- Escribe en él y presiona **Conversar** para enviar una respuesta sin elegir.
- Escribe en él y presiona una opción para enviar tus palabras con esa opción.

Una respuesta le llega a quien escribió la tarjeta.
En una tarjeta que muestra el propio Infinitary, la respuesta le llega al tripulante que la pidió, o si no, a tu primer oficial.
La primera respuesta abre un hilo junto a la tarjeta, y el autor responde ahí.
El campo y los botones de la tarjeta pasan al pie del hilo, con **Conversar** todavía al final, después de la opción principal.
Cuando el autor cambia la tarjeta como respuesta, la tarjeta se revisa en su lugar, y el hilo lo dice.
Para volver a plegar el hilo en la tarjeta, presiona ⌘\ (Ctrl+\ en Linux y Windows).

La tarjeta se queda en su lugar mientras su autor trabaja en tu respuesta.
Un tripulante vuelve a dibujar su tarjeta una vez, cuando ha terminado.

Cuando tus palabras en el hilo deciden lo que pregunta una tarjeta de decisión, su autor puede marcar su respuesta como la que la resuelve.
Las opciones de la tarjeta desaparecen, y la tarjeta sigue delante de ti marcada «Resuelta por tu respuesta», con lo decidido y un solo **Cerrar**.
Tus palabras quedan como la respuesta de la tarjeta, así que no se vuelve a hacer la misma pregunta.

## Señalar una parte de una tarjeta {#pointing-at-part-of-a-card}

Para decir de qué parte de una tarjeta hablan tus palabras, señálala.

1. Presiona **Señalar**, el puntero arriba a la derecha de la tarjeta, antes de la lupa, o ⇧⌘A (Ctrl+Shift+A en Linux y Windows).
2. Haz clic en una parte de la tarjeta, o ve hasta ella con las teclas de flecha y presiona Enter.
3. Escribe un comentario, o déjalo vacío, y presiona **Poner en cola**.

También puedes seleccionar palabras de la tarjeta y presionar **Anotar** debajo de ellas.
A su lado está **Copiar**, que copia las palabras seleccionadas completas, como ⌘C (Ctrl+C en Linux y Windows).
Un clic derecho sobre palabras seleccionadas en la ventana principal de Infinitary abre un menú con **Copiar**; en un campo de texto también tiene **Cortar**, **Pegar** y **Seleccionar todo**.
Una página web en la pestaña Navegador de una tarea, una imagen abierta y el grafo de conocimiento conservan su propio clic derecho.

También puedes mover un cursor por las palabras de una tarjeta y seleccionar o responder con el teclado, como en los modos normal y visual de Vim.
Con las teclas de Vim o Tmux, al pulsar una tecla de movimiento en una tarjeta (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Inicio o Fin) aparece el cursor donde hiciste clic o en las primeras palabras visibles, mientras ↑, ↓ y Espacio siguen desplazando y llevando el cursor consigo.
Con otras teclas, busca en los comandos **Mover un cursor en la tarjeta** (o **Seleccionar palabras en la tarjeta** para seleccionar directamente).
En una tarjeta de decisión, usa `{` y `}` con Vim o Tmux (o **Pregunta siguiente** y **Pregunta anterior** con otras teclas) para pasar entre preguntas y a los botones del pie al pasar la última; Espacio elige una opción, Intro elige una opción única y pasa a la siguiente pregunta, `1` a `9` eligen por número, e `i` o Intro abren un campo de texto para escribir y Escape vuelve al cursor.
Desde el cursor, pulsa Mayús con una flecha (o `v` con Vim o Tmux) para seleccionar palabras, amplía la selección con las teclas de movimiento (`o` intercambia sus extremos con Vim o Tmux) y pulsa Intro para escribir una nota, `y` para copiar o `V` (Mayús+V) con Vim o Tmux para señalar la parte entera.
Escape sale de la selección y vuelve al cursor, y un segundo Escape oculta el cursor; al poner una nota en cola, el cursor vuelve al final de esas palabras.
Una franja al pie de la ventana muestra las teclas activas de cada modo.

Cada nota espera en el hilo, marcada **Sin enviar**, con **Editar** y **Quitar**.
**Señalar** se desactiva después de cada nota, así que presiónalo otra vez para la parte siguiente.
Con dos notas en espera, **Conversar** dice **Enviar 2 notas**, y las envía juntas como una sola respuesta.
El autor de la tarjeta lee cada nota con la parte que señala, y con dónde está dicho en palabras: la opción o la línea que contiene las palabras que elegiste, la pregunta o el encabezado que tienen encima y, en la tarjeta de una automatización, la tarea en cuya fila están.
Así, una nota sobre una palabra que la tarjeta repite muchas veces llega igualmente a la única pregunta que querías.
Tu primer oficial pasa una nota solo a la tarea o el punto que nombra ese lugar; cuando el lugar puede referirse a varios, te pregunta en el hilo de la tarjeta cuál querías antes de pasar la nota.

### Señalar un lugar en una imagen {#pointing-at-a-picture}

Haz clic en una imagen de una tarjeta para verla más grande.
Ahí, presiona **Señalar** para marcar un lugar en ella.

- Con **Recuadro o punto**, arrastra un recuadro o presiona un punto.
- Con **Línea a mano alzada**, dibuja una línea.
- Desde el teclado, las teclas de flecha mueven un recuadro, Mayús con una flecha cambia su tamaño y Enter escribe la nota.

Cada marca recibe un número, y su nota espera en el hilo con una copia pequeña de la imagen.
Cuando envías, el autor recibe la imagen con todas las marcas dibujadas en ella.
Una respuesta lleva imágenes hasta 25 MB en total.

## Apartar una tarjeta {#putting-a-card-aside}

Cada tarjeta tiene un signo menos en su esquina, **Apartar**.
Oculta la tarjeta sin responderla.
Lo que elegiste y lo que escribiste se quedan con ella.
La tarjeta espera en Esperándote, en Tareas, y vuelve cuando su autor la cambia.
En una decisión, el trabajo que espera esa decisión sigue detenido hasta que respondas o pulses **Rechazar**.

- **Apartar la tarjeta**: ⇧⌘M (Ctrl+Shift+M en Linux y Windows).
- **Apartar todas las tarjetas o traerlas de vuelta**: ⌥⇧⌘M (Ctrl+Alt+Shift+M en Linux y Windows).

Para traer de vuelta una tarjeta, haz clic en su tarea en Tareas.

## Maximizar una tarjeta {#maximizing-a-card}

**Maximizar la tarjeta**, las flechas justo antes del menos en la esquina de una tarjeta, le da a la tarjeta toda la altura de la ventana para una lectura larga; **Restaurar la tarjeta** o Esc le devuelve su tamaño habitual.
El cuadro de mensaje se aparta mientras una tarjeta está maximizada.
Tus paneles laterales abiertos se quedan junto a la tarjeta mientras entre ellos aún quepa una tarjeta de tamaño Completa, y F6 sigue llegando a ellos.
En una ventana más estrecha se apartan y la tarjeta ocupa toda la ventana; pliega tus paneles para darle toda la ventana también en una ventana ancha.

## Cuando una tarjeta ya no encaja {#when-a-card-no-longer-fits}

Cada motivo por el que quieres quitar una tarjeta tiene una forma:

- **No, ninguna de estas**: pulsa **Rechazar**. La tarjeta se cierra y su autor sigue adelante sin esas opciones.
- **Resuelto en otro sitio**: escribe dónde se resolvió y pulsa **Rechazar**. La tarjeta se cierra y su autor lee ese trabajo y sigue desde ahí sin rehacerlo ni deshacerlo.
- **Ya no aplica**: escribe por qué y pulsa **Rechazar**. La tarjeta se cierra y su autor descarta la pregunta.
- **Todavía no**: pulsa **Apartar**. La tarjeta se oculta y su trabajo sigue esperándote.
- **Hablarlo**: escribe tus palabras y pulsa **Conversar**. La tarjeta sigue abierta mientras su autor responde, la corrige o la retira.
- **Visto y listo**: pulsa **Cerrar** en una tarjeta terminada o **Entendido** en una nota. La tarjeta sale de tu pantalla y el registro no cambia.

## Buscar palabras en una tarjeta {#finding-words-in-a-card}

Presiona ⌘F (Ctrl+F en Linux y Windows), o la lupa de la parte superior de la tarjeta, para buscar palabras en la tarjeta en pantalla.
Escribe en el campo que se abre, y las coincidencias se iluminan mientras escribes.
Las mayúsculas y los acentos no importan.
Un contador como «2 de 7» dice en qué coincidencia estás.

- **Siguiente coincidencia**: Enter o ⌘G (Ctrl+G en Linux y Windows).
- **Coincidencia anterior**: Shift+Enter o ⇧⌘G (Ctrl+Shift+G en Linux y Windows).
- **Cerrar la búsqueda**: Escape.

Con las teclas de Vim o Tmux, / abre la búsqueda en la tarjeta en pantalla, Enter sale del campo hacia la tarjeta con las coincidencias aún resaltadas, y N y Shift+N van a la coincidencia siguiente y a la anterior.

Busca en toda la tarjeta: su título, su cuerpo, sus secciones plegadas y su hilo.
Una sección plegada se abre cuando la coincidencia está dentro.
Funciona igual en una tarjeta anterior, en [toda la conversación](/es/the-first-mate/#the-whole-conversation) y en la tarjeta de una tarea, salvo en su pestaña Navegador.

## Enlaces en una tarjeta {#links-in-a-card}

Una dirección web en una tarjeta se abre en tu navegador predeterminado cuando haces clic en ella, la tocas o pulsas Intro sobre ella.
Eso incluye una dirección que un tripulante escribió como texto normal, como un paso que dice que abras una página de inicio de sesión, en tu computadora y en tu iPhone o iPad.
Se aplica a las direcciones que empiezan por https:// y a las direcciones http:// de tu propia computadora.
Una dirección larga se ajusta dentro de la tarjeta.
Una dirección que la app no puede abrir se queda como texto, en la tarjeta y en su hilo, para que nunca parezca un enlace que no hace nada.
Una dirección en el hilo de una tarjeta, en tus respuestas y en las de la tripulación, se abre de la misma manera.

## Tarjetas de fusión {#merge-cards}

Cuando un cambio está listo, su tripulante trae una tarjeta de fusión.
Cuenta la historia del cambio: por qué, qué cambió y qué se comprobó.

**Imágenes de Antes y Después.**
Cada pantalla que toca el cambio muestra cómo se veía antes y cómo se ve después, una junto a otra.
Una pantalla nueva solo muestra Después.
Haz clic en una imagen para verla más grande y para [señalar un lugar en ella](#pointing-at-a-picture).
En la vista grande, las teclas de flecha o las flechas a sus lados recorren todas las imágenes de la tarjeta, así que el Antes y el Después de una pantalla están a una tecla de distancia.
Una grabación de demo tiene un botón de reproducir.

**El dibujo del riesgo.**
En la esquina superior derecha de la tarjeta, un pequeño dibujo evalúa el cambio en siete aspectos: Alcance del cambio, Comportamiento, Deshacer, Evidencia, Sensibilidad, Novedad y Dependencias.
Cada uno es bajo, medio o alto, y la forma crece hacia los más altos.
Deja el puntero sobre un punto para leer el motivo del tripulante.
No hay una puntuación global.

**Archivos para guardar.**
Un cambio puede traerte archivos para conservar, como un documento que edita o una imagen hecha a partir de él.
Cada uno tiene una fila con **Guardar**, y nada llega a tu computadora hasta que lo pulsas.
Cuando las palabras de la tarjeta necesitan el espacio, dos o más archivos se pliegan en una sola fila que los nombra, con **Mostrar todo** y **Guardar todo**.
Un PDF, una grabación, una imagen o un sonido tiene además **Ver**, que lo abre en el visor propio de la app sobre la ventana: pasa páginas o haz zoom en un PDF con las flechas y + o -, reproduce una grabación con Espacio, guárdalo desde ahí y pulsa Esc para cerrar.
Un archivo del cambio sale de la versión que se ofrece, y la fila indica cuándo un archivo se hizo a partir de una versión anterior.

**Los botones.**
**Fusionar la solicitud de incorporación de cambios** la fusiona, **Revisar con cuidado** pide primero una revisión independiente, y **Descartar** abandona el trabajo.
Cuando el servidor del proyecto todavía necesita la revisión de una persona, el botón dice **Fusionar cuando se apruebe**: tu clic se guarda, la tarea espera a los revisores que nombra, y el cambio se fusiona en cuanto lo aprueban. Si GitHub permite a tu sesión fusionar sin la revisión, el botón sigue diciendo **Fusionar la solicitud de incorporación de cambios**, la línea **Aprobación** dice que tu sesión puede fusionar sin ella, y tu clic fusiona en el acto.
Cuando las fusiones de un proyecto necesitan revisión, su solicitud de incorporación de cambios se abre como un borrador, y el botón dice **Enviar a revisión**: tu clic la marca como lista para las personas que nombra la tarjeta, o la tarjeta dice quién puede aprobarla cuando el servicio no pide revisión a nadie, y el cambio se fusiona cuando se aprueba.
Consulta [Tu primera tarea](/es/your-first-task/) para saber qué hace cada botón mientras las comprobaciones están en curso o después de que fallan.

## Criticar un plan {#critique-a-plan}

Una tarjeta de plan lista para aprobar tiene un botón **Criticar** a la izquierda de su botón principal.
Púlsalo para que un revisor independiente lea el plan antes de aprobarlo: lee la tarjeta, tus palabras y el informe del planificador, nunca su conversación, y mira si la dirección y la forma del plan son correctas.
No se aprueba ni se cierra nada, y la tarjeta sigue visible con una línea de crítica que dice qué modelo la está leyendo.
Cuando la crítica termina, la línea cuenta sus hallazgos según su gravedad, y el planificador revisa la misma tarjeta: cambia el plan donde está de acuerdo, te pregunta donde solo tu elección lo decide y pliega los hallazgos en la tarjeta.
Después de que el plan cambie, el botón dice **Criticar de nuevo**.
Decidir automáticamente y deslizar nunca lo pulsan.

## Cosas que solo tú puedes hacer {#things-only-you-can-do}

A veces un cambio necesita, después de fusionarse, algo que solo tú puedes hacer, como actualizar una app en otra computadora.
La tarjeta de fusión lo enumera entonces después de describir el cambio, bajo «Después de fusionar, necesitas…», con lo que pasa si esperas.
Un plan también puede necesitar un paso así, como una compra o una solicitud a tu nombre.
Su tarjeta lo enumera bajo «Pasos que solo tú puedes hacer», y cuando apruebas el plan, las partes que necesitan el paso lo esperan.
Un plan dividido en partes muestra «Cuándo empieza cada parte y cada paso» como un gráfico después de su propio texto y sus preguntas, con esos pasos justo después; cualquier otro plan enumera sus pasos en su parte superior.
En el gráfico, cada parte y cada paso es una barra donde empieza, como cuando apruebas el plan o cuando se fusiona una parte anterior, con una línea discontinua desde cada cosa que espera.
Todas las barras miden lo mismo: la app sabe en qué orden empiezan las partes, no cuánto tarda cada una.
Una leyenda bajo el gráfico nombra cada marca que dibuja, y una parte que entrega un cambio tiene su casilla de revisión cuidadosa en su fila; una parte que solo encuentra una respuesta dice que no cambia nada y no tiene casilla.
Cuando cada parte y cada paso empiezan en cuanto apruebas el plan, la tarjeta los enumera sin el gráfico, cada uno con su inicio, su condición y su casilla de revisión cuidadosa.
La tarjeta de un paso llega solo cuando la tripulación termina el trabajo que el paso necesita.
Un paso también puede esperar a una versión publicada: su tarjeta vuelve en cuanto uno de los tags de tu proyecto contiene ese trabajo, y nombra el tag.
Un plan puede indicarlo en su tarjeta, para un paso o para una parte que solo debe empezar cuando una versión publicada contenga el trabajo que necesita, y el diagrama nombra esa espera en su fila.

La tarjeta que anuncia el paso y la tarjeta del propio paso explican por qué la tripulación no puede hacerlo por ti.
Después de fusionar el cambio o aprobar el plan, cada una de estas cosas vuelve como una tarjeta propia.
Haz lo que dice y luego presiona su botón para confirmarlo.
Si no funcionó, pega lo que viste en su campo y elige **Falló**, y tu primer oficial organiza una corrección.
Un paso que se hace en un sitio web también puede ofrecer **Hacerlo en el navegador de la tripulación**: tu primer oficial inicia una tarea que hace el paso en el navegador de la tripulación, y tú allí solo inicias sesión, escribes un código, pagas o eliges.
**Ahora no** la deja en Esperándote, en Tareas.
**Rechazar** dice que no lo harás: la tarjeta se cierra, el paso se descarta y tu primer oficial recibe tu negativa con lo que hayas escrito.

Un paso que necesita permisos de administrador, como reconstruir el sistema de un Mac, muestra su comando exacto completo, con **Copiar**.
En la ventana de Infinitary en un ordenador que nombra el paso, **Ejecutar en Terminal** abre el comando en tu propia terminal allí.
Tu terminal vuelve a mostrar el comando y solo lo ejecuta cuando pulsas Return; cerrar la ventana no ejecuta nada.
Cómo terminó vuelve al hilo de la tarjeta con el final de su salida, y un paso que se completa cuando su comando tiene éxito se completa solo.
En una ventana en otro ordenador, o en tu teléfono, la tarjeta dice dónde pulsar **Ejecutar en Terminal**.

## Tarjetas anteriores {#past-cards}

Una tarjeta que respondiste se guarda.
Abre su tarea y elige la pestaña **Tarjetas** para volver a leerla, con lo que elegiste.
Si la tarjeta traía archivos, vuelven a aparecer debajo con **Guardar** (o **Abrir** una vez guardados) y **Guardar todo** cuando se pliegan, desde la última versión de la tarjeta; nada se copia hasta que los presionas.
Un PDF, una grabación, una imagen o un sonido tiene ahí también **Ver**.
[Toda la conversación](/es/the-first-mate/#the-whole-conversation) también enumera las tarjetas que respondiste, en su vista **Tarjetas**.
