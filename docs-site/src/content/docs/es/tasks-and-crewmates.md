---
source:
  start:
    "806201a37b5f0720"
  "#where-a-task-stands":
    "efaed21c967abc09"
  "#the-mark-beside-each-task":
    "b439081ad954bb46"
  "#the-task-board":
    "3e251e34b174a872"
  "#a-tasks-card":
    "4364e2928c2d27d5"
  "#a-task-split-into-parts":
    "c785bee0ef72aedb"
  "#tags":
    "6bed00f97966b8f6"
  "#steering-a-crewmate":
    "1d3f51a22bed8474"
  "#rigor":
    "ef3bd6c097ab587b"
  "#when-a-new-review-runs":
    "6a247cbcabfa7cff"
  "#when-a-live-check-cannot-run":
    "9eacaca65498afce"
  "#which-model-reviews":
    "aafa49e9940f1417"
  "#switch-a-tasks-model":
    "d0c2bc351801c401"
  "#asking-before-merging":
    "253f96cb080d6559"
  "#a-step-that-waits-on-work":
    "0b054ac81962355a"
  "#closing-a-task":
    "7c8ffc068dacebfc"
title: Tareas y tripulantes
description: Qué es una tarea, cómo pasa de pendiente a terminada, dónde seguirla y cómo orientar al tripulante que la hace.
---

Una tarea es una pieza de trabajo que sigue tu primer oficial, con una clave como `WEB-12`.
Un tripulante es el ayudante de IA que hace el trabajo de una tarea, en su propia copia de trabajo de tu proyecto.
Cada tarea guarda un registro de lo que pediste, lo que cambió y lo que decidiste.
Las pruebas y otros archivos de trabajo de un tripulante se conservan una semana después de que la tarea se cierra, o más si así lo eliges en [Configuración](/es/settings/#general).

## En qué punto está una tarea {#where-a-task-stands}

Tareas, a la derecha de la ventana, enumera tus tareas según en qué punto están:

- **Esperándote**: una tarjeta de la tarea necesita tu decisión.
- **Trabajando**: un tripulante está en ella ahora.
  Una tarea que solo otra persona puede mover, como los mantenedores de otro proyecto, aparece al final bajo **esperando a otros**, y una que pospusiste hasta que tú lo digas aparece bajo **pospuesto por ti**; ninguna cuenta como trabajando.
  Una tarea que pospusiste sale de **pospuesto por ti** en cuanto vuelve a trabajar por su cuenta.
- **En cola**: empieza sola cuando termina aquello que espera, como otra tarea.
- **Pendientes**: espera a que la inicies.
  Presiona **Iniciar** en su fila cuando quieras que empiece.
  Una tarea asignada a tu primer oficial, como un paso que hace por sí mismo después de una fusión, también espera aquí: su **Iniciar** se la entrega a tu primer oficial en lugar de a un tripulante. Cuando tu primer oficial la tiene, pasa a **Trabajando**, dice *Con tu primer oficial* y ya no tiene **Iniciar**, y sigue ahí hasta que tu primer oficial la cierra.
- **Terminadas · 7 d**: terminadas esta semana.

Una fila puede agregar una palabra después de su título, como «bloqueada», «retenida», «comprobaciones» o «no pudo iniciarse».
Una tarea que no pudo iniciarse ofrece **Volver a intentar**.

Haz clic en una fila para abrir la tarea.
Si una tarjeta de ella te espera, esa tarjeta pasa primero al frente.

### La marca junto a cada tarea {#the-mark-beside-each-task}

Cada fila de Tareas empieza con una pequeña marca.
Su forma dice en qué punto está la tarea, y su color lo respalda.

- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg> **Pendientes**: espera a que presiones **Iniciar**.
  Una tarea que un tripulante creó mientras trabajaba en otra te dice, cuando te detienes sobre ella o sobre su ficha en el tablero de tareas, si tu primer oficial ya la ha revisado y, una vez revisada, por qué te espera.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> **En cola**: empieza sola cuando puede.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-track" cx="8" cy="8" r="5" fill="none" stroke-width="1.5"/><path class="task-mark-ring" d="M8 3a5 5 0 1 1-5 5" fill="none" stroke-width="1.5"/></svg> **Iniciando**: Infinitary está preparando a su tripulante.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Trabajando**: un tripulante está trabajando en ella ahora.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Trabajando, en trabajo de fondo**: algo que empezó su tripulante, como una compilación o una ejecución de pruebas larga, sigue en marcha.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Trabajando, esperando las comprobaciones**: su tripulante espera a que terminen las comprobaciones de su cambio.
  La fila agrega «comprobaciones».
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.441 3.085 A6 6 0 0 1 11.441 12.915 M4.559 12.915 A6 6 0 0 1 4.559 3.085" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Trabajando, esperando el lote**: su cambio aprobado espera las comprobaciones del lote al que se unió.
  La fila agrega «lote».
- <svg class="task-mark task-mark-ok" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **En reposo**: empezó, pero su tripulante no está trabajando ahora mismo, y su trabajo se guarda.
  Cuando espera otra tarea, la fila agrega «esperando».
- <svg class="task-mark task-mark-lava" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Interrumpida**: el turno de su tripulante se detuvo antes de terminar.
  Dile qué hacer a continuación.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Esperándote**: una tarjeta de la tarea necesita tu decisión.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8 6 12 14 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg> **Terminada**: está terminada.
- <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> **Abandonada**: se abandonó.
  El trabajo abandonado aparece en el tablero de tareas, no en Tareas.

Cuando la computadora en la que se ejecuta una tarea está fuera de alcance, su marca conserva su forma y se vuelve naranja, y la fila termina con «fuera de alcance» ([Tus otras computadoras](/es/your-other-computers/#a-computer-that-runs-work)).
Por ejemplo, una tarea Pendiente en esa computadora muestra <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>.

Una tarea dividida en partes enumera sus partes debajo.
Cuando una de sus partes empieza, la tarea aparece en Trabajando, con sus partes abiertas debajo.
Una tarea en cola conserva ahí la marca de En cola, mientras que una tarea de Pendientes cuyas partes hacen el trabajo toma la marca de su parte abierta más urgente, como Esperándote mientras la tarjeta de una parte espera.

Mientras una tarea está abierta o en curso, una prioridad urgente, alta o baja añade una marca junto a su marca de estado: <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.5 8 4.5 12 8.5 M4 12.5 8 8.5 12 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Urgente**, <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10 8 6 12 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Alta**, <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6 8 10 12 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Baja**.
Una tarea con prioridad normal no muestra ninguna.
Su ficha en el tablero y sus tarjetas muestran la misma marca, su registro nombra su prioridad, y al dejar el puntero sobre la marca se ve su palabra.
En cada grupo de Tareas, las tareas más urgentes aparecen primero.
**Agrupar tareas**, en la cabecera de Tareas, también puede enumerar tus tareas **Por prioridad**: un grupo por cada prioridad, con Urgente y Alta abiertos y Normal y Baja contraídos hasta que los abras.

Para leer en palabras el estado de una tarea y su motivo, deja el puntero sobre su fila, o ve a la fila con el teclado.

## El tablero de tareas {#the-task-board}

Para una vista más completa, presiona **Abrir el tablero de tareas** en el encabezado de Tareas.
El tablero muestra Esperándote arriba, y luego tres columnas: Pendientes, En cola y Trabajando.

<img class="picture-dark" src="/pictures/task-board-dark.webp" alt="El tablero de tareas: una fila con las etiquetas del proyecto, una tarea que te espera arriba, y luego las columnas Backlog, Queued y Working." width="876" height="493" />
<img class="picture-light" src="/pictures/task-board-light.webp" alt="El tablero de tareas: una fila con las etiquetas del proyecto, una tarea que te espera arriba, y luego las columnas Backlog, Queued y Working." width="876" height="493" />

Sus vistas también enumeran todos los pendientes, Terminadas · 7 d y el trabajo abandonado esta semana.
Escribe una clave o un título en **Buscar una tarea** para filtrar todas las columnas, incluido el trabajo terminado más antiguo.
Cuando tu proyecto tiene etiquetas, el tablero muestra una fila con ellas, y presionar una limita el tablero a sus tareas; consulta [Etiquetas](#tags).

Para mover una tarea, arrastra su ficha a otra columna, o usa su menú ⋯:

- A **En cola**, empieza sola cuando puede.
- A **Trabajando**, empieza ahora.
- De vuelta a **Pendientes**, vuelve a esperar tu palabra.
  Una tarea que ya empezó conserva su trabajo.
- A la bandeja **Abandonar tarea**, se abandona.

Un movimiento que iniciaría trabajo o lo abandonaría pregunta primero una vez.
El tablero nunca fusiona nada: una fusión solo ocurre en la tarjeta de fusión de la tarea.

Un tripulante puede detener su propia tarea cuando las instrucciones del proyecto, una comprobación o tus palabras dicen que se pause antes de que siga su revisión.
La tarea vuelve a Pendientes, y su estado dice quién la detuvo y por qué.
Nada vuelve a revisión hasta que presiones **Iniciar**, o tu primer oficial la inicie por tus palabras o cuando se haya resuelto lo que esperaba.
Su **Actividad** dice quién la volvió a iniciar y por qué.

## La tarjeta de una tarea {#a-tasks-card}

Abre una tarea para ver su tarjeta.
Debajo de su título hay una fila de pestañas:

- **Info**: lo que pediste, en qué punto está, sus etiquetas y cómo se entrega.
- **Cronología**: en qué se fue el tiempo de la tarea, desde que se creó hasta que se cerró, o hasta ahora. Cada carril - Trabajando, Comprobaciones, Revisión, Esperándote, Esperando turno, Fusión y Nada registrado - muestra sus tramos en un mismo reloj y su total. Los carriles pueden solaparse, así que sus totales pueden sumar más que el conjunto. Muévete entre carriles con las flechas arriba y abajo para oír el total de cada uno y ver sus tramos. Cuando una tarea se cierra, la app guarda su tiempo total y el total de cada carril, así que puedes preguntar al primer oficial en qué se fue el tiempo de las tareas de una semana, o mostrarlo en un panel propio.
- **Tarjetas**: las tarjetas que la tarea te ha mostrado, con cuántas son.
- **Archivos**: cada archivo, imagen, grabación y clip de sonido de las tarjetas de la tarea, cada uno una vez, con cuántos son. Guarda o abre los archivos, guárdalos todos a la vez y abre las imágenes y grabaciones en el visor de imágenes. Un archivo que es un PDF, una grabación, una imagen o un sonido tiene **Ver**, que lo abre en el visor propio de la app.
- **Actividad**: cada línea que la tarea ha escrito, en orden.
- **Tripulante**: la propia conversación del tripulante, línea por línea, mientras trabaja.
- **Navegador**: una página que el tripulante abrió en su propio navegador, cuando tiene una.
  Consulta [El navegador de la tripulación](/es/the-crews-browser/).

Una pestaña solo aparece cuando la tarea tiene algo que mostrar en ella.

## Una tarea dividida en partes {#a-task-split-into-parts}

En la pestaña **Info** de una tarea dividida en partes, la fila **Partes** cuenta las partes cerradas y lista cada parte con su estado, en el orden en que se registraron.
Presiona el recuento para plegar la lista, y presiónalo otra vez para abrirla.
Con más de ocho partes, las cerradas se pliegan tras una línea que puedes abrir.
Para abrir la tarjeta de una parte, haz clic en ella, o llega a ella con el teclado y presiona Enter; iníciala o respóndela allí.

Una tarea de tus pendientes cuyas partes hacen el trabajo nunca te pide su propio **Iniciar**.
En su lugar, lo alto de su pestaña **Info** dice qué esperan sus partes, como «Su última parte espera que presiones Iniciar», y la tarea se cierra sola cuando se cierran sus partes.

Cuando apruebas un plan de dos o más partes que no está bajo ninguna otra tarea, sus partes se archivan bajo el propio plan.
El plan sigue cerrado como respondido, y al fijarlo sus partes abiertas quedan juntas debajo de él en **Fijadas**.

## Etiquetas {#tags}

Una tarea puede llevar cualquiera de las etiquetas de su proyecto, como error o función.
Creas las etiquetas de un proyecto en Configuración → Proyectos; consulta [Proyectos](/es/projects/#tags).

Para etiquetar una tarea, abre su pestaña **Info** y presiona **Editar etiquetas** en la fila **Etiquetas**.
Un menú enumera las etiquetas del proyecto, y cada una que marcas se guarda de inmediato.
La fila **Etiquetas** aparece cuando el proyecto tiene etiquetas.
También puedes pedirle a tu primer oficial que etiquete una tarea.

Puedes encontrar tareas por etiqueta en tres lugares:

- **Buscar tareas**, en el encabezado de Tareas, muestra una fila con las etiquetas del proyecto.
  Presiona una etiqueta para ver solo las tareas que la llevan, **Sin etiqueta** para las tareas que no llevan ninguna, o **Todas las etiquetas** para volver a ver todas las tareas.
- **Agrupar tareas**, a su lado, enumera tus tareas **Por etiqueta** en lugar de **Por estado**.
  Cada etiqueta es un grupo, contraído hasta que lo abres.
  En cada grupo, las tareas más urgentes aparecen primero; una tarea **Esperándote** sigue a la vista aunque su grupo esté contraído.
- El tablero de tareas tiene su propia fila de etiquetas, y su vista **Por etiqueta** cuenta las tareas de cada etiqueta según en qué punto están.

Las etiquetas se muestran para un proyecto a la vez: el proyecto que está en el centro, o tu único proyecto con etiquetas.
Para centrarte en un proyecto, consulta [Proyectos](/es/projects/#focus-on-one-project).

## Orientar a un tripulante {#steering-a-crewmate}

Puedes decirle algo a un tripulante de tres formas:

1. Escribe debajo de una de sus tarjetas y presiona **Conversar**.
2. Escribe en el cuadro al pie de su pestaña **Tripulante**.
   También puedes pegar, soltar o agregar imágenes y archivos ahí, y enviarlos sin escribir nada.
   Un tripulante que está trabajando recibe tus palabras mientras trabaja; uno en reposo vuelve a empezar a partir de ellas.
   Un tripulante que hace una revisión independiente las recibe solo cuando termina su turno actual; hasta entonces, su pestaña **Actividad** las muestra como pendientes de entrega.
3. Díselo a tu primer oficial, en el cuadro de mensaje.

Para detener el turno de un tripulante, presiona **Detener** en su pestaña Tripulante.
La tarea sigue abierta, y puedes decirle qué hacer a continuación.

## Cuidado {#rigor}

El cuidado es la minuciosidad con que se comprueba el trabajo antes de que te llegue.
Tiene tres niveles:

- **Rápido**: las comprobaciones se superan, y poco más.
- **Predeterminado**: el tripulante muestra el cambio funcionando, con imágenes, y ejecuta las pruebas que importan.
- **Cuidadoso**: lo Predeterminado, y luego una revisión independiente y la prueba de que el cambio funciona, antes de la tarjeta de fusión.

Cada proyecto tiene su propio Cuidado, en Configuración → Proyectos.
Para una tarea, di con cuánto cuidado hacerla cuando la pidas, como «ten cuidado con esta».
En una tarjeta de fusión, **Revisar con cuidado** sube esa tarea a Cuidadoso.

### Cuándo se hace una revisión nueva {#when-a-new-review-runs}

En Cuidadoso, la revisión independiente y la prueba cubren la versión que leyeron.
Un envío posterior conserva las dos cuando sus archivos son los mismos, como un envío que solo cambia el texto de los commits, los reordena o los combina.
El dato **Revisión** de la tarea dice entonces «mismos archivos que esta versión».
Las comprobaciones que tu proyecto exige antes de un envío, como repetir las pruebas, corren junto a la revisión en vez de detenerla: quien revisa aprueba el código mientras corren, y la última revisión antes del envío confirma que pasaron en esa versión.
Un envío que pone la tarea al día con su rama principal conserva la revisión del código cuando el cambio en sí se lee igual, y quien revisa juzga si la prueba sigue valiendo.
Un envío que reconstruye el cambio sobre otros cambios aprobados que se fusionan con él conserva la revisión del código de la misma forma: solo cuentan las líneas propias del cambio, y quedan fuera los archivos que el proyecto marca como generados.
Antes de aprobar la fusión, un envío que cambie el trabajo puede necesitar una revisión de las diferencias y nuevas pruebas de los casos afectados.
Después de que apruebes la fusión de ese cambio, el miembro de la tripulación comprueba las actualizaciones y reparaciones posteriores sin otra revisión rutinaria.
Una reparación que modifica el trabajo aprobado termina esa aprobación; las comprobaciones obligatorias, las revisiones solicitadas y las reglas del proyecto siguen vigentes.
Cada paso entre la revisión y el tripulante se lee en la **Actividad** de la tarea como una línea, como «La ronda de revisión 2 en 7551832 encontró 8 cosas que corregir; la app se las envió al tripulante.», y las palabras que recibió el tripulante quedan en su pestaña **Tripulante**.
Una línea de una ronda de revisión también dice cuánto medía el cambio en esa versión, como «El cambio en 7551832 suma +4.621 −0 líneas.», contando aparte los archivos que el proyecto marca como generados, para que veas crecer un cambio de una ronda a la siguiente.
Cuando un cambio crece mucho más allá de su plan aprobado a lo largo de las rondas de revisión, el revisor, o el tripulante si no hay una revisión abierta, deja de añadir al mismo diseño y te pregunta en una tarjeta: un paso más pequeño que ya funcione, un diseño más simple que mantenga cada garantía, o seguir tal como está. Tu respuesta vale hasta que el cambio supere lo que aceptaste.

### Cuando una comprobación en vivo no puede ejecutarse {#when-a-live-check-cannot-run}

Cuando una comprobación de la prueba no puede ejecutarse, como una que necesita un segundo ordenador, el tripulante te pregunta en una tarjeta qué comprobaciones pueden seguir sin prueba en vivo; el resto queda retenido.
Tu primer oficial puede hacer la misma pregunta en su propia tarjeta, y tu respuesta allí cuenta para esa tarea.
El tripulante puede seguir corrigiendo el trabajo mientras la tarjeta espera: tu respuesta sigue contando mientras las comprobaciones que nombra digan lo mismo y nada más reciente las haya ejecutado.

### Qué modelo revisa {#which-model-reviews}

Una revisión independiente se hace con un modelo de un proveedor distinto del que construyó el cambio, en el mismo nivel, para que lo lea otra familia de modelos.
Si ningún otro proveedor en el que iniciaste sesión tiene un modelo en ese nivel, la revisión se hace en el proveedor de quien construyó el cambio.

Tu asignación es la única excepción.
Si a todos los modelos de los demás proveedores en ese nivel les queda un 10% o menos, o están gastando créditos, y el proveedor de quien construyó el cambio tiene ahí un modelo con más del 10%, la revisión se queda en ese proveedor.
Un modelo de otro proveedor cuya asignación todavía no se ha leído sigue haciendo la revisión.

**Why this model** en la tarea dice qué modelo revisa y nombra el que dejó de lado.

Para elegir tú el modelo, díselo a tu primer oficial:

- "Revisa mis cambios con" y el nombre del modelo: tu primer oficial lo guarda como una indicación permanente para las revisiones siguientes, y la usa mientras ese modelo pueda hacer la revisión.
- "Mueve" la clave de una revisión "a" un modelo: tu primer oficial mueve esa revisión en curso.

## Cambiar el modelo de una tarea {#switch-a-tasks-model}

Una tarea que ya empezó puede cambiar a otro modelo y seguir donde está.
Conserva su clave, su rama, su copia de trabajo, su registro y su pull request; solo cambia el modelo que hace el trabajo.

En la pestaña **Info** de la tarea, presiona el valor de **Modelo**, o ejecuta **Cambiar el modelo de la tarea** desde la búsqueda de comandos.
El menú lista los cuatro niveles de **Dificultad**: Premium, Difícil, Normal y Simple.
Cada nivel abre al lado una lista:

- **Auto** nombra el modelo que la app elegiría ahora en ese nivel; elígelo para dejar que la app elija.
- Después, cada modelo que pusiste en ese nivel en Configuración → **Inteligencia**. El que trabaja ahora dice **En uso**.

Un modelo que no puede tomar la tarea ahora sigue en la lista, atenuado, con el motivo: por ejemplo, que se agotó la asignación de su plan o que no puede leer las imágenes de lo que pediste.
Usa las flechas para moverte por el menú, la flecha derecha para abrir un nivel, la izquierda para volver y Escape para cerrarlo.

También puedes pedírselo a tu primer oficial, por ejemplo «Cambia WEB-12 a» y el nombre de un modelo.

Un tripulante en medio de un turno lo termina primero: el cambio espera, y el registro de la tarea dice «Cambiará a» el modelo nuevo «cuando termine este turno», con el modelo actual trabajando hasta entonces.
El valor de **Modelo** muestra el modelo actual, una flecha y el nuevo, y **Dificultad** muestra el nuevo nivel igual cuando cambia.
Mientras espera:

- **Cambiar ahora** detiene el turno y cambia de inmediato, y el modelo nuevo sigue con el trabajo.
- **Mantener**, seguido del nombre del modelo actual, se queda con el modelo actual.

Cada paso recibe una línea en la **Actividad** de la tarea.

Cambiar no es lo mismo que pedir un mejor resultado.
Un reintento con un modelo más fuerte inicia una tarea nueva que sigue con el trabajo, con su propia clave; un cambio conserva la misma tarea.

## Preguntar antes de fusionar {#asking-before-merging}

Cada proyecto pregunta antes de fusionar o fusiona por su cuenta.
El interruptor **Preguntar antes de fusionar** de Configuración → Proyectos lo define.
Cuando está activado, el trabajo terminado espera tu tarjeta de fusión.
Cuando está desactivado, el trabajo que supera las comprobaciones puede fusionarse sin preguntarte, y después recibes una tarjeta con su historia.
Para cambiarlo en una tarea, díselo a tu primer oficial.

## Un paso que espera al trabajo {#a-step-that-waits-on-work}

Cuando pides algo fuera de tu proyecto para cuando el trabajo termine, como cerrar una incidencia o publicar una novedad, tu primer oficial registra ese paso como una tarea propia.
Espera a cada tarea que hace el trabajo, incluidas las partes que se añadan después.

- Empieza solo cuando cada una de esas tareas ha fusionado su cambio, o ha terminado sin nada que fusionar.
- Si una de ellas se abandona, el paso no hace nada y tu primer oficial te avisa.
- Si pediste el paso para cuando el trabajo esté en una versión publicada, espera hasta que uno de los tags de tu proyecto contenga el trabajo; consulta [Automatización](/es/automation/#when-it-runs).
  Infinitary lee por sí mismo los tags de tu proyecto cada 5 minutos, así que el paso empieza poco después de que un tag contenga el trabajo; un proyecto que nunca pone tags a sus versiones no tiene nada que esperar.

Infinitary no añade a un cambio fusionado palabras que cierren una incidencia, así que una incidencia se cierra mediante la tarea propia de ese paso.

## Cerrar una tarea {#closing-a-task}

La mayoría de las tareas se cierran solas:

- Fusionar su cambio cierra la tarea.
- **Descartar** en su tarjeta de fusión abandona el trabajo.
- **Hecho** en una nota que responde tu pregunta la cierra como respondida.

También puedes cerrar una desde su tarjeta:

- **Abandonar tarea** la termina.
  Un tripulante que está trabajando se detiene, y su trabajo sin terminar se guarda.
- **Cerrar como terminada**, en una tarea que empezó, dice que el trabajo está hecho.

Una tarea cerrada conserva su registro.
El trabajo abandonado se queda en el tablero una semana, solo para leer.
