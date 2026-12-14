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
title: Tâches et équipiers
description: Ce qu’est une tâche, comment elle passe de la réserve à terminée, où la suivre et comment orienter l’équipier qui s’en charge.
---

Une tâche est un travail que suit votre second, avec une clé comme `WEB-12`.
Un équipier est l’assistant d’IA qui fait le travail d’une tâche, dans sa propre copie de travail de votre projet.
Chaque tâche garde une fiche de ce que vous avez demandé, de ce qui a changé et de ce que vous avez décidé.
Les preuves et autres fichiers de travail d’un équipier restent une semaine après la clôture de la tâche, ou plus longtemps si vous le choisissez dans les [Réglages](/fr/settings/#general).

## Où en est une tâche {#where-a-task-stands}

Tâches, à droite de la fenêtre, classe vos tâches selon leur état :

- **En attente de vous** : une carte de la tâche demande votre décision.
- **En cours** : un équipier s’en occupe maintenant.
  Une tâche que seule une autre personne peut faire avancer, comme les mainteneurs d’un autre projet, apparaît en dernier sous **en attente d'autres personnes**, et une tâche que vous avez reportée jusqu’à votre signal apparaît sous **reporté par vous** ; aucune ne compte comme en cours.
  Une tâche que vous avez reportée quitte **reporté par vous** dès qu’elle se remet au travail d’elle-même.
- **En attente** : elle démarre d’elle-même une fois terminé ce qu’elle attend, comme une autre tâche.
- **Réserve** : elle attend que vous la démarriez.
  Appuyez sur **Démarrer** sur sa ligne quand vous voulez qu’elle commence.
  Une tâche confiée à votre second, comme une étape qu’il fait lui-même après une fusion, attend aussi ici : son bouton **Démarrer** la remet à votre second plutôt qu’à un membre d’équipage. Une fois que votre second l’a, elle passe dans **En cours**, affiche *Avec votre second* et n’a plus de bouton **Démarrer**, et elle reste jusqu’à ce que votre second la ferme.
- **Terminées · 7 j** : finies cette semaine.

Une ligne peut ajouter un mot après son titre, comme « bloquée », « retenue », « vérifications » ou « n’a pas pu démarrer ».
Une tâche qui n’a pas pu démarrer propose **Réessayer**.

Cliquez sur une ligne pour ouvrir la tâche.
Si une carte de la tâche vous attend, cette carte passe d’abord au premier plan.

### La marque à côté de chaque tâche {#the-mark-beside-each-task}

Chaque ligne de Tâches commence par une petite marque.
Sa forme dit où en est la tâche, et sa couleur le confirme.

- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg> **Réserve** : elle attend que vous appuyiez sur **Démarrer**.
  Une tâche qu’un membre d’équipage a créée en travaillant sur une autre vous indique, quand vous vous arrêtez dessus ou sur sa tuile du tableau des tâches, si votre second l’a déjà examinée, puis pourquoi elle vous attend.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> **En attente** : elle démarre d’elle-même dès qu’elle le peut.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-track" cx="8" cy="8" r="5" fill="none" stroke-width="1.5"/><path class="task-mark-ring" d="M8 3a5 5 0 1 1-5 5" fill="none" stroke-width="1.5"/></svg> **Démarrage** : Infinitary prépare son équipier.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **En cours** : un équipier y travaille maintenant.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **En cours, sur un travail de fond** : quelque chose que son équipier a lancé, comme une longue compilation ou une série de tests, tourne encore.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **En cours, en attente des vérifications** : son équipier attend la fin des vérifications sur son changement.
  La ligne ajoute « vérifications ».
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.441 3.085 A6 6 0 0 1 11.441 12.915 M4.559 12.915 A6 6 0 0 1 4.559 3.085" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **En cours, en attente du lot** : son changement approuvé attend les vérifications du lot qu’il a rejoint.
  La ligne ajoute « groupe ».
- <svg class="task-mark task-mark-ok" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Inactive** : elle a démarré, mais son équipier ne travaille pas pour le moment, et son travail est gardé.
  Quand elle attend une autre tâche, la ligne ajoute « en attente ».
- <svg class="task-mark task-mark-lava" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Interrompue** : le tour de son équipier s’est arrêté avant la fin.
  Dites-lui quoi faire ensuite.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **En attente de vous** : une carte de la tâche demande votre décision.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8 6 12 14 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg> **Terminée** : elle est finie.
- <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> **Écartée** : elle a été écartée.
  Le travail écarté s’affiche sur le tableau des tâches, pas dans Tâches.

Quand l’ordinateur sur lequel s’exécute une tâche est hors de portée, sa marque garde sa forme et devient orange, et la ligne se termine par « hors de portée » ([Vos autres ordinateurs](/fr/your-other-computers/#a-computer-that-runs-work)).
Par exemple, une tâche de la réserve sur cet ordinateur affiche <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>.

Une tâche découpée en parties liste ses parties en dessous.
Dès que l’une de ses parties démarre, la tâche se range sous En cours, avec ses parties ouvertes en dessous.
Une tâche en attente y garde la marque En attente, tandis qu’une tâche de la réserve dont les parties font le travail prend la marque de sa partie ouverte la plus urgente, comme En attente de vous pendant que la carte d’une partie attend.

Tant qu'une tâche est ouverte ou en cours, une priorité urgente, haute ou basse ajoute une marque à côté de sa marque d'état : <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.5 8 4.5 12 8.5 M4 12.5 8 8.5 12 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Urgente**, <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10 8 6 12 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Haute**, <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6 8 10 12 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Basse**.
Une tâche de priorité normale n'en montre aucune.
Sa tuile sur le tableau et ses cartes montrent la même marque, sa fiche nomme sa priorité, et laisser le pointeur sur la marque montre son mot.
Dans chaque groupe de Tâches, les tâches les plus urgentes apparaissent en tête.
**Grouper les tâches**, dans l’en-tête de Tâches, peut aussi lister vos tâches **Par priorité** : un groupe par priorité, Urgente et Haute ouverts, Normale et Basse repliés jusqu’à ce que vous les ouvriez.

Pour lire en toutes lettres l’état d’une tâche et sa raison, laissez le pointeur sur sa ligne, ou placez-vous sur la ligne avec le clavier.

## Le tableau des tâches {#the-task-board}

Pour une vue plus complète, appuyez sur **Ouvrir le tableau des tâches** dans l’en-tête de Tâches.
Le tableau affiche En attente de vous en haut, puis trois colonnes : Réserve, En attente et En cours.

<img class="picture-dark" src="/pictures/task-board-dark.webp" alt="Le tableau des tâches : une rangée des étiquettes du projet, une tâche en attente de vous en haut, puis les colonnes Réserve, En attente et En cours." width="876" height="493" />
<img class="picture-light" src="/pictures/task-board-light.webp" alt="Le tableau des tâches : une rangée des étiquettes du projet, une tâche en attente de vous en haut, puis les colonnes Réserve, En attente et En cours." width="876" height="493" />

Ses vues listent aussi toute la réserve, Terminées · 7 j et le travail écarté cette semaine.
Tapez une clé ou un titre dans **Rechercher une tâche** pour restreindre chaque colonne, y compris le travail terminé plus ancien.
Quand votre projet a des étiquettes, le tableau en affiche une rangée, et appuyer sur l’une d’elles restreint le tableau à ses tâches ; voir [Étiquettes](#tags).

Pour déplacer une tâche, faites glisser sa vignette vers une autre colonne, ou utilisez son menu ⋯ :

- Vers **En attente**, elle démarre d’elle-même dès qu’elle le peut.
- Vers **En cours**, elle démarre maintenant.
- De retour dans **Réserve**, elle attend de nouveau votre feu vert.
  Une tâche déjà démarrée garde son travail.
- Vers le bac **Écarter la tâche**, elle est écartée.

Un déplacement qui lancerait le travail ou l’écarterait demande d’abord une fois.
Le tableau ne fusionne jamais rien : une fusion n’a lieu que sur la carte de fusion de la tâche.

Un équipier peut arrêter sa propre tâche quand les instructions du projet, une vérification ou vos mots disent de faire une pause avant que sa revue continue.
La tâche retourne dans Réserve, et son statut indique qui l’a arrêtée et pourquoi.
Rien ne retourne en revue tant que vous n’appuyez pas sur **Démarrer**, ou que votre second ne la démarre pas sur vos mots ou une fois réglé ce qu’elle attendait.
Son **Activité** indique qui l’a redémarrée et sur quoi.

## La carte d’une tâche {#a-tasks-card}

Ouvrez une tâche pour voir sa carte.
Sous son titre se trouve une rangée d’onglets :

- **Infos** : ce que vous avez demandé, où elle en est, ses étiquettes et comment elle est livrée.
- **Chronologie** : où est passé le temps de la tâche, de sa création à sa clôture, ou jusqu’à maintenant. Chaque piste - Au travail, Vérifications, Revue, En attente de vous, En file d’attente, Fusion et Rien d’enregistré - montre ses périodes sur une même horloge et son total. Les pistes peuvent se chevaucher, donc leurs totaux peuvent dépasser l’ensemble. Passez d’une piste à l’autre avec les flèches haut et bas pour entendre le total de chacune et voir ses périodes. Quand une tâche se clôt, l’app garde son temps total et le total de chaque piste : vous pouvez demander au second où est passé le temps des tâches d’une semaine, ou le représenter dans un panneau à vous.
- **Cartes** : les cartes que la tâche vous a montrées, avec leur nombre.
- **Fichiers** : chaque fichier, image, enregistrement et extrait sonore des cartes de la tâche, chacun une seule fois, avec leur nombre. Enregistrez ou ouvrez les fichiers, enregistrez-les tous d’un coup, et ouvrez les images et les enregistrements dans la visionneuse d’images. Un fichier qui est un PDF, un enregistrement, une image ou un son a **Voir**, qui l’ouvre dans la visionneuse de l’app.
- **Activité** : chaque ligne qu’a écrite la tâche, dans l’ordre.
- **Équipier** : la conversation de l’équipier lui-même, ligne par ligne, pendant qu’il travaille.
- **Navigateur** : une page que l’équipier a ouverte dans son propre navigateur, quand il en a une.
  Voir [Le navigateur de l’équipage](/fr/the-crews-browser/).

Un onglet n’apparaît qu’une fois que la tâche a quelque chose à y montrer.

## Une tâche découpée en parties {#a-task-split-into-parts}

Dans l’onglet **Infos** d’une tâche découpée en parties, la ligne **Parties** compte les parties closes et liste chaque partie avec son statut, dans l’ordre où elles ont été créées.
Appuyez sur le décompte pour replier la liste, et appuyez de nouveau pour l’ouvrir.
Au-delà de huit parties, les parties closes se replient derrière une ligne que vous pouvez ouvrir.
Pour ouvrir la carte d’une partie, cliquez dessus, ou atteignez-la au clavier et appuyez sur Entrée ; démarrez-la ou répondez-y là.

Une tâche de votre réserve dont les parties font le travail ne vous demande jamais son propre **Démarrer**.
Le haut de son onglet **Infos** dit plutôt ce qu’attendent ses parties, par exemple « Sa dernière partie attend que vous appuyiez sur Démarrer », et la tâche se ferme d’elle-même une fois ses parties closes.

Quand vous approuvez un plan de deux parties ou plus qui ne se trouve sous aucune autre tâche, ses parties sont classées sous le plan lui-même.
Le plan reste fermé comme répondu, et l’épingler garde ses parties ouvertes ensemble sous lui dans **Épinglées**.

## Étiquettes {#tags}

Une tâche peut porter une ou plusieurs des étiquettes de son projet, comme bogue ou fonctionnalité.
Vous créez les étiquettes d’un projet dans Réglages → Projets ; voir [Projets](/fr/projects/#tags).

Pour étiqueter une tâche, ouvrez son onglet **Infos** et appuyez sur **Modifier les étiquettes** sur la ligne **Étiquettes**.
Un menu liste les étiquettes du projet, et chaque coche est enregistrée aussitôt.
La ligne **Étiquettes** apparaît dès que le projet a des étiquettes.
Vous pouvez aussi demander à votre second d’étiqueter une tâche.

Vous pouvez retrouver des tâches par étiquette à trois endroits :

- **Rechercher des tâches**, dans l’en-tête de Tâches, affiche une rangée des étiquettes du projet.
  Appuyez sur une étiquette pour ne lister que les tâches qui la portent, sur **Sans étiquette** pour celles qui n’en portent aucune, ou sur **Toutes les étiquettes** pour revoir toutes les tâches.
- **Grouper les tâches**, juste à côté, liste vos tâches **Par étiquette** au lieu de **Par état**.
  Chaque étiquette forme un groupe, replié jusqu’à ce que vous l’ouvriez.
  Dans chaque groupe, les tâches les plus urgentes apparaissent en tête ; une tâche **En attente de vous** reste visible même quand son groupe est replié.
- Le tableau des tâches a sa propre rangée d’étiquettes, et sa vue **Par étiquette** compte les tâches de chaque étiquette selon leur état.

Les étiquettes s’affichent pour un seul projet à la fois : le projet qui a le focus, ou votre seul projet à avoir des étiquettes.
Pour vous concentrer sur un projet, voir [Projets](/fr/projects/#focus-on-one-project).

## Orienter un équipier {#steering-a-crewmate}

Vous pouvez dire quelque chose à un équipier de trois façons :

1. Tapez sous l’une de ses cartes, et appuyez sur **Discuter**.
2. Tapez dans la zone au pied de son onglet **Équipier**.
   Vous pouvez aussi y coller, déposer ou ajouter des images et des fichiers, et les envoyer sans rien taper.
   Un équipier en cours de travail prend en compte vos mots tout en travaillant ; un équipier inactif repart de ces mots.
   Un équipier qui fait une revue indépendante ne les prend en compte qu’à la fin de son tour en cours ; d’ici là, son onglet **Activité** les montre comme en attente de remise.
3. Dites-le à votre second, dans la zone de message.

Pour arrêter le tour d’un équipier, appuyez sur **Arrêter** dans son onglet Équipier.
La tâche reste ouverte, et vous pouvez lui dire quoi faire ensuite.

## Soin {#rigor}

Le soin est le degré de vérification du travail avant qu’il ne vous parvienne.
Il a trois niveaux :

- **Rapide** : les vérifications réussissent, et guère plus.
- **Par défaut** : l’équipier montre le changement en marche, avec des images, et exécute les tests qui comptent.
- **Minutieux** : Par défaut, puis une revue indépendante et la preuve que le changement fonctionne, avant la carte de fusion.

Chaque projet a son propre Soin, dans Réglages → Projets.
Pour une seule tâche, dites avec quel soin travailler quand vous la demandez, par exemple « sois minutieux avec celle-ci ».
Sur une carte de fusion, **Revoir minutieusement** fait passer cette tâche à Minutieux.

### Quand une nouvelle revue a lieu {#when-a-new-review-runs}

En Minutieux, la revue indépendante et la preuve couvrent la version qu'elles ont lue.
Un envoi ultérieur garde les deux quand ses fichiers sont les mêmes, par exemple un envoi qui ne fait que reformuler, réordonner ou regrouper des commits.
L'information **Revue** de la tâche indique alors « mêmes fichiers que cette version ».
Les vérifications que ton projet exige avant un envoi, comme des tests relancés plusieurs fois, tournent à côté de la revue au lieu de la bloquer : le relecteur valide le code pendant qu'elles tournent, et la dernière revue avant l'envoi confirme qu'elles ont réussi sur cette version.
Un envoi qui met la tâche à jour avec sa branche principale garde la revue du code quand le changement lui-même se lit de la même façon, et le relecteur juge si la preuve tient toujours.
Un envoi qui reconstruit le changement sur d'autres changements approuvés fusionnés avec lui garde la revue du code de la même façon : seules comptent les lignes propres au changement, et les fichiers que le projet marque comme générés sont laissés de côté.
Avant que vous approuviez la fusion, un envoi qui modifie le travail peut demander une revue des différences et de nouvelles preuves pour les scénarios touchés.
Après votre approbation de la fusion de ce changement, le membre d’équipage vérifie les rebasages et réparations suivants sans nouvelle revue systématique.
Une réparation qui modifie le travail approuvé met fin à cette approbation ; les contrôles obligatoires, les revues demandées et les règles du projet restent applicables.
Chaque étape entre la revue et l’équipier se lit dans l’**Activité** de la tâche en une ligne, comme « Le tour de revue 2 sur 7551832 a trouvé 8 points à corriger ; l’app les a envoyés à l’équipier. », et les mots envoyés à l’équipier restent dans son onglet **Équipier**.
Une ligne issue d’un tour de revue dit aussi la taille de la modification à cette version, comme « La modification à 7551832 compte +4 621 −0 lignes. », les fichiers que le projet marque comme générés étant comptés à part, pour que vous voyiez une modification grandir d’un tour à l’autre.
Quand une modification dépasse largement son plan approuvé au fil des tours de revue, le relecteur, ou l’équipier si aucune revue n’est ouverte, cesse d’ajouter à la même conception et vous pose la question sur une carte : une étape plus petite qui fonctionne déjà, une conception plus simple qui garde chaque garantie, ou continuer tel quel. Votre réponse vaut jusqu’à ce que la modification dépasse ce que vous avez accepté.

### Quand une vérification en direct ne peut pas tourner {#when-a-live-check-cannot-run}

Quand une vérification de la preuve ne peut pas tourner, par exemple une qui demande un second ordinateur, l’équipier vous demande sur une carte quelles vérifications peuvent avancer sans preuve en direct ; les autres restent en attente.
Votre second peut poser la même question sur sa propre carte, et votre réponse y compte pour cette tâche.
L’équipier peut continuer à corriger le travail pendant que la carte attend : votre réponse compte tant que les vérifications qu’elle nomme restent formulées de la même façon et que rien de plus récent ne les a lancées.

### Quel modèle fait la revue {#which-model-reviews}

Une revue indépendante tourne sur un modèle d’un autre fournisseur que celui qui a construit le changement, au même niveau, pour qu’une autre famille de modèles le lise.
Si aucun autre fournisseur auquel vous êtes connecté n’a de modèle à ce niveau, la revue tourne chez le fournisseur du constructeur.

Votre allocation est la seule exception.
Quand il reste 10 % ou moins à chaque modèle des autres fournisseurs à ce niveau, ou qu’il consomme des crédits, et que le fournisseur du constructeur y a un modèle avec plus de 10 % restant, la revue reste chez le fournisseur du constructeur.
Un modèle d’un autre fournisseur dont l’allocation n’a pas encore été lue prend toujours la revue.

Le **Why this model** de la tâche dit quel modèle fait la revue et nomme celui qui a été écarté.

Pour choisir vous-même le modèle, dites-le à votre second :

- « Fais la revue de mes changements avec » et le nom du modèle : votre second le garde comme une consigne permanente pour les revues suivantes, utilisée tant que ce modèle peut prendre la revue.
- « Déplace » la clé d’une revue « vers » un modèle : votre second déplace cette revue en cours.

## Changer le modèle d’une tâche {#switch-a-tasks-model}

Une tâche déjà lancée peut passer à un autre modèle et continuer là où elle en est.
Elle garde sa clé, sa branche, sa copie de travail, son historique et sa pull request ; seul le modèle qui fait le travail change.

Dans l’onglet **Infos** de la tâche, appuyez sur la valeur de **Modèle**, ou lancez **Changer le modèle de la tâche** depuis la recherche de commandes.
Le menu liste les quatre niveaux de **Difficulté** : Premium, Difficile, Normale et Simple.
Chaque niveau ouvre une liste à côté :

- **Auto** nomme le modèle que l’app choisirait maintenant à ce niveau ; choisissez-le pour laisser l’app choisir.
- Ensuite, chaque modèle que vous avez placé à ce niveau dans Réglages → **Intelligence**. Celui qui travaille en ce moment indique **En cours**.

Un modèle qui ne peut pas prendre la tâche maintenant reste dans la liste, grisé, avec la raison : par exemple, l’allocation de son forfait est épuisée ou il ne peut pas lire les images de ce que vous avez demandé.
Utilisez les flèches pour parcourir le menu, la flèche droite pour ouvrir un niveau, la flèche gauche pour revenir et Échap pour le fermer.

Vous pouvez aussi le demander à votre second, par exemple « Passe WEB-12 sur » suivi du nom d’un modèle.

Un équipier au milieu d’un tour le termine d’abord : le changement attend, et l’historique de la tâche indique « Passage à » le nouveau modèle « à la fin de ce tour », le modèle actuel continuant de travailler d’ici là.
La valeur de **Modèle** montre le modèle actuel, une flèche et le nouveau, et **Difficulté** montre le nouveau niveau de la même façon quand il change.
Pendant l’attente :

- **Changer maintenant** arrête le tour et change tout de suite, et le nouveau modèle poursuit le travail.
- **Garder**, suivi du nom du modèle actuel, reste sur le modèle actuel.

Chaque étape reçoit une ligne dans l’**Activité** de la tâche.

Changer n’est pas la même chose que demander un meilleur résultat.
Une nouvelle tentative avec un modèle plus fort lance une nouvelle tâche qui poursuit le travail, avec sa propre clé ; un changement garde la même tâche.

## Demander avant de fusionner {#asking-before-merging}

Chaque projet soit demande avant de fusionner, soit fusionne seul.
L’interrupteur **Demander avant de fusionner** dans Réglages → Projets en décide.
Quand il est activé, le travail terminé attend votre carte de fusion.
Quand il est désactivé, le travail qui réussit les vérifications peut fusionner sans vous demander, et vous recevez ensuite une carte avec son récit.
Pour le changer pour une seule tâche, dites-le à votre second.

## Une étape qui attend du travail {#a-step-that-waits-on-work}

Quand vous demandez quelque chose hors de votre projet une fois le travail fini, comme fermer un ticket ou publier une nouvelle, votre second enregistre cette étape comme une tâche à part.
Elle attend chaque tâche qui fait le travail, y compris les parties ajoutées plus tard.

- Elle ne démarre qu’une fois que chacune de ces tâches a fusionné son changement, ou s’est terminée sans rien à fusionner.
- Si l’une d’elles est abandonnée, l’étape ne fait rien et votre second vous prévient.
- Si vous avez demandé l’étape pour quand le travail sera dans une version publiée, elle attend qu’un des tags de votre projet contienne le travail ; voir [Automatisation](/fr/automation/#when-it-runs).
  Infinitary lit lui-même les tags de votre projet toutes les 5 minutes, donc l’étape démarre peu après qu’un tag contient le travail ; un projet qui ne pose jamais de tag sur ses versions n’a rien à attendre.

Infinitary n’ajoute à un changement fusionné aucun mot qui ferme un ticket, donc un ticket se ferme par la tâche propre à cette étape.

## Fermer une tâche {#closing-a-task}

La plupart des tâches se ferment d’elles-mêmes :

- Fusionner son changement ferme la tâche.
- **Abandonner** sur sa carte de fusion écarte le travail.
- **Terminé** sur une note qui répond à votre question la ferme comme traitée.

Vous pouvez aussi en fermer une depuis sa carte :

- **Écarter la tâche** y met fin.
  Un équipier en cours de travail s’arrête, et son travail inachevé est gardé.
- **Fermer comme terminée**, sur une tâche qui a démarré, indique que le travail est fait.

Une tâche fermée garde sa fiche.
Le travail écarté reste une semaine sur le tableau, en lecture seule.
