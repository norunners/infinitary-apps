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
title: Cartes et décisions
description: Comment votre second et votre équipage vous apportent réponses et décisions sous forme de cartes, et comment y répondre.
---

Une carte est la façon dont votre second ou un équipier vous apporte quelque chose.
Elle porte une réponse, un constat ou une décision, avec les éléments qui l’appuient.
Les cartes apparaissent au milieu de la fenêtre, par-dessus votre second.

## La pile {#the-stack}

Quand plusieurs cartes attendent, elles forment une pile, et vous en voyez une à la fois.
Une nouvelle carte arrive sans écarter celle que vous lisez.
Parmi les cartes du même genre, celles des tâches plus urgentes passent en premier, puis les plus anciennes ; quand la priorité d'une tâche change, les cartes se réordonnent sans déplacer celle que vous lisez.

- **Afficher la carte suivante** : ⇧⌘] (Ctrl+Shift+] sous Linux et Windows).
- **Afficher la carte précédente** : ⇧⌘[ (Ctrl+Shift+[ sous Linux et Windows).

Pour trouver directement une carte, ouvrez la recherche de commandes avec ⌘K (Ctrl+K sous Linux et Windows) et saisissez une partie de son titre, de son projet ou de sa clé de tâche.
Sélectionnez la carte sous **Cartes** et appuyez sur Entrée pour la ramener au premier plan, même si vous l’avez mise de côté ou si le projet sélectionné la masque.
Choisissez **Aller à une carte** dans la recherche de commandes pour afficher toutes les cartes ouvertes sans saisir de filtre.

Une tâche dont une carte vous attend est listée sous En attente de vous dans Tâches.
Les touches de cette page sont les touches standard ; [Clavier](/fr/keyboard/) liste toutes les touches, pour chaque ensemble de touches que vous pouvez choisir.

## De quel projet parle une carte {#which-project-a-card-is-about}

Une carte sur une tâche commence sa ligne du haut par la clé de la tâche, comme `WEB-12`.
Sa partie projet, `WEB`, est plus vive que son numéro : vous voyez d’un coup d’œil quel projet a envoyé une carte.
Pointez la partie projet, ou rejoignez-la avec Tab, pour voir le nom du projet, combien de ses tâches vous attendent, travaillent ou sont inactives, et ses dépôts s’il en a plusieurs.
Pointez le numéro pour voir le résumé de la tâche.
Un clic sur l’une ou l’autre partie, ou Entrée dessus, ouvre la tâche.
Une clé de tâche dans le texte d’une carte, dans son fil ou dans le panneau Activité se partage de la même façon, et ses parties fonctionnent de la même façon.
Une carte écrite par votre second ne nomme aucune tâche dans sa ligne du haut. Elle nomme à la place les projets des tâches sur lesquelles elle agit ou qu’elle mentionne, comme `APP · WEB · first mate`, et un nombre comme `+1` pour les projets au-delà des deux premiers.
Pointez un projet, ou rejoignez-le avec Tab, pour voir son résumé ; un clic dessus ouvre la tâche de ce projet.

## La liste {#the-list}

Pour voir toutes les cartes en attente d’un coup, appuie sur **Liste** dans le sélecteur de vues à gauche des numéros de carte, ou sur ⇧⌘U (Ctrl+Shift+U sous Linux et Windows).
Le sélecteur a trois parties, **Liste**, **Pile** et **Conversation**, et éclaire la vue affichée ; ⌥⌘← et ⌥⌘→ montrent la vue à sa gauche ou à sa droite.
Au repos, il ne montre que la vue où tu es ; les deux autres apparaissent quand le pointeur ou le clavier l’atteint.
Chaque carte devient une ligne, dans le même ordre que la pile, avec son type, la clé de sa tâche, son titre et son heure d’arrivée ; un point bleu signale une carte que tu n’as pas lue, et un point orange signale une carte dont l’équipier travaille en ce moment (il remplace le point bleu tandis que le titre reste vif et en gras).
Appuie sur une ligne, ou va dessus avec ↑ et ↓ puis appuie sur Entrée, pour ouvrir sa carte.
Une fois la carte répondue ou mise de côté, la liste revient avec la carte suivante sélectionnée ; Échap ou **Liste** dans le sélecteur y retourne sans répondre.
Sous le pointeur, une ligne propose **Mettre de côté**, et une note propose aussi sa propre coche, pour la traiter sans l’ouvrir.
Le moins en haut à droite de la barre de titre de la liste met toutes les cartes de côté d’un coup, comme ⌥⇧⌘M (Ctrl+Alt+Shift+M sous Linux et Windows), pour libérer le milieu de la fenêtre.
Les cartes mises de côté sont repliées en bas de la liste.
Appuie sur **Pile** pour revenir à une carte à la fois ; l’app retient ton choix.

## Côte à côte dans une fenêtre large {#side-by-side-on-a-wide-window}

Dans une fenêtre large, la liste, la carte et la conversation s’affichent côte à côte en colonnes, là où le centre de la fenêtre resterait sinon vide à côté d’une carte.
Avec la place pour deux, la liste se tient à côté de la carte, et ouvrir la conversation l’affiche à la place de la liste ; avec la place pour trois, les trois s’affichent.
Une seule colonne à la fois reçoit ↑, ↓ et Entrée, et sa partie du sélecteur est soulignée : ⌥⌘← et ⌥⌘→ passent d’une colonne à l’autre, et ⇧⌘U (Ctrl+Shift+U sous Linux et Windows) passe de la liste à la carte.
Dans la liste, ↑ et ↓ affichent chaque carte à côté au fur et à mesure, et Entrée passe à la carte.
Échap revient à la colonne d’où vous veniez ; avec deux colonnes, Échap dans la conversation la ferme et fait revenir la liste.
Une carte agrandie couvre toujours les colonnes, et Échap les fait revenir.
Pour garder une seule vue à la fois, désactivez **Afficher les vues côte à côte dans les fenêtres larges** dans Réglages, Apparence.

## Notes et décisions {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Une carte de décision au milieu de la fenêtre, au-dessus de la zone de message : une question à deux options, le champ de réponse et les boutons Refuser, Garder pour plus tard et Approuver et construire." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Une carte de décision au milieu de la fenêtre, au-dessus de la zone de message : une question à deux options, le champ de réponse et les boutons Refuser, Garder pour plus tard et Approuver et construire." width="1280" height="720" />

Une carte est de l’un de deux types, indiqué en haut :

- Une **Note** vous apprend quelque chose et ne demande rien.
  Son unique bouton est **Compris**, ou **Terminé** quand sa lecture clôt la tâche à laquelle elle répond.
- Une **Décision** vous demande de choisir.
  Elle propose deux ou trois choix, et celui que recommande son auteur est le bouton principal.

La plupart des décisions ont aussi un discret bouton **Refuser**, pour mettre fin à la carte sans aucun de ses choix ; écrivez dans le champ dessous si vous voulez dire pourquoi.

## Répondre à une décision {#answering-a-decision}

Appuyez sur un bouton pour choisir.
⌘1 (Ctrl+1 sous Linux et Windows) appuie sur le bouton principal, et ⌘2 à ⌘4 sur les autres.

Certaines cartes posent plusieurs questions dans leur corps, à côté de la partie que concerne chaque question.
Choisissez une réponse pour chacune, puis appuyez sur un bouton pour les envoyer toutes ensemble.
Cliquer dans la carte n’envoie jamais rien à lui seul.
Pour envoyer vos réponses sans choisir, appuyez sur ⌘Enter (Ctrl+Enter sous Linux et Windows) dans une question : elles partent en réponse, avec ce que contient le champ de réponse, et la carte reste.

- Rien n’est choisi à votre place.
  L’option que recommande son auteur porte l’étiquette **Recommandé**.
- Une question que vous pouvez passer étiquette plutôt cette option **Par défaut**.
  Si vous ne touchez pas à la question, votre réponse est celle par défaut.
- Un compteur près des boutons indique combien de questions attendent encore une réponse.
  Quand les boutons ne tiennent pas sur une ligne, le compteur et **Refuser** se placent à côté du champ de réponse.
- Chaque question à options se termine par **Autre chose**.
  Choisissez-la et écrivez votre propre réponse dans le champ qui s’ouvre.

## Ancienne et nouvelle formulation {#old-and-new-wording}

Quand une carte vous demande de confirmer une nouvelle formulation pour quelque chose déjà en vigueur, comme une consigne, la consigne d'une automatisation, une procédure ou le fichier d'instructions d'un projet, elle montre la formulation actuelle à côté de la formulation proposée.
Les mots que la nouvelle formulation retire sont barrés, et ceux qu'elle ajoute sont surlignés.
Sur une carte étroite, la formulation proposée se place sous la formulation actuelle.
Une formulation très longue, ou qui n'a presque rien en commun avec la formulation actuelle, s'affiche entière et sans marques.

## Le champ de réponse et le fil {#the-reply-field-and-the-thread}

Chaque carte a, sous son corps, un champ qui indique « quelque chose à ajouter ? », sauf la carte de bienvenue.
Une réponse sous une carte affichée pendant que votre second est arrêté attend son retour, et la carte reste affichée jusqu’à ce que votre second y réponde.

- Tapez-y et appuyez sur **Discuter** pour envoyer une réponse sans choisir.
- Tapez-y et appuyez sur un choix pour envoyer vos mots avec ce choix.

Une réponse va à celui qui a écrit la carte.
Sur une carte qu’Infinitary affiche lui-même, une réponse va à l’équipier qui l’a demandée, sinon à votre second.
La première réponse ouvre un fil à côté de la carte, et l’auteur y répond.
Le champ et les boutons de la carte passent au pied du fil, avec **Discuter** toujours en dernier, après le choix principal.
Quand l’auteur modifie la carte en réponse, la carte est révisée sur place, et le fil le signale.
Pour replier le fil dans la carte, appuyez sur ⌘\ (Ctrl+\ sous Linux et Windows).

La carte reste à sa place pendant que son auteur traite votre réponse.
Un équipier redessine sa carte une seule fois, quand il a terminé.

Quand vos mots dans le fil décident de ce que demande une carte de décision, son auteur peut marquer sa réponse comme réglant la carte.
Les choix de la carte disparaissent, et elle reste devant vous, marquée « Réglée par votre réponse », avec ce qui a été décidé et un seul **Fermer**.
Vos mots sont gardés comme réponse de la carte, si bien que la même question n’est pas reposée.

## Désigner une partie d’une carte {#pointing-at-part-of-a-card}

Pour dire de quelle partie d’une carte parlent vos mots, désignez-la.

1. Appuyez sur **Désigner**, le pointeur en haut à droite de la carte, avant la loupe, ou sur ⇧⌘A (Ctrl+Shift+A sous Linux et Windows).
2. Cliquez sur une partie de la carte, ou allez-y avec les flèches et appuyez sur Entrée.
3. Tapez un commentaire, ou laissez-le vide, et appuyez sur **Garder**.

Vous pouvez aussi sélectionner des mots dans la carte et appuyer sur **Annoter**, juste en dessous.
Juste à côté, **Copier** copie les mots sélectionnés en entier, comme ⌘C (Ctrl+C sous Linux et Windows).
Un clic droit sur des mots sélectionnés dans la fenêtre principale d’Infinitary ouvre un menu avec **Copier** ; dans un champ de texte, il propose aussi **Couper**, **Coller** et **Tout sélectionner**.
Une page web dans l’onglet Navigateur d’une tâche, une image ouverte et le graphe des connaissances gardent leur propre clic droit.

Vous pouvez aussi déplacer un curseur dans les mots d’une carte et sélectionner ou répondre au clavier, comme dans les modes normal et visuel de Vim.
Avec les touches Vim ou Tmux, appuyer sur une touche de déplacement sur une carte (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Début ou Fin) affiche le curseur là où vous avez cliqué ou sur les premiers mots visibles, tandis que ↑, ↓ et Espace font toujours défiler et entraînent le curseur.
Avec d’autres touches, cherchez **Déplacer un curseur dans la carte** dans les commandes (ou **Sélectionner des mots dans la carte** pour sélectionner tout de suite).
Sur une carte de décision, utilisez `{` et `}` avec Vim ou Tmux (ou **Question suivante** et **Question précédente** avec d’autres touches) pour passer d’une question à l’autre et aux boutons du bas après la dernière ; Espace choisit une option, Entrée choisit une option unique et passe à la question suivante, `1` à `9` choisissent par numéro, et `i` ou Entrée ouvrent un champ texte où Échap ramène au curseur.
Depuis le curseur, appuyez sur Maj avec une flèche (ou `v` avec Vim ou Tmux) pour sélectionner des mots, étendez la sélection avec les touches de déplacement (`o` échange ses bouts avec Vim ou Tmux), puis appuyez sur Entrée pour écrire une note, `y` pour copier ou `V` (Maj+V) avec Vim ou Tmux pour désigner la partie entière.
Échap quitte la sélection pour revenir au curseur et un second Échap masque le curseur ; après avoir mis une note en attente, le curseur revient à la fin de ces mots.
Une bande en bas de la fenêtre liste les touches actives de chaque mode.

Chaque note attend dans le fil, marquée **Non envoyée**, avec **Modifier** et **Retirer**.
**Désigner** se désactive après chaque note : appuyez de nouveau dessus pour la partie suivante.
Avec deux notes en attente, **Discuter** indique **Envoyer 2 notes**, et les envoie ensemble en une seule réponse.
L’auteur de la carte lit chaque note avec la partie qu’elle désigne, et avec son emplacement en mots : l’option ou la ligne qui contient les mots choisis, la question ou le titre au-dessus, et sur la carte d’une automatisation la tâche dont la ligne les contient.
Ainsi, une note sur un mot que la carte répète souvent atteint quand même la seule question que vous visiez.
Votre second ne transmet une note qu’à la tâche ou à l’élément que cet endroit désigne ; quand l’endroit peut en désigner plusieurs, il vous demande dans le fil de la carte lequel vous visiez avant de transmettre la note.

### Désigner un endroit sur une image {#pointing-at-a-picture}

Cliquez sur une image d’une carte pour l’agrandir.
Là, appuyez sur **Désigner** pour marquer un endroit sur l’image.

- Avec **Cadre ou point**, tracez un cadre ou appuyez sur un point.
- Avec **Trait à main levée**, tracez un trait.
- Au clavier, les flèches déplacent un cadre, Maj avec une flèche le redimensionne, et Entrée écrit la note.

Chaque repère reçoit un numéro, et sa note attend dans le fil avec une petite copie de l’image.
Quand vous envoyez, l’auteur reçoit l’image avec chaque repère dessiné dessus.
Une réponse porte des images jusqu’à 25 Mo au total.

## Mettre une carte de côté {#putting-a-card-aside}

Chaque carte a un signe moins dans son coin, **Mettre de côté**.
Il masque la carte sans y répondre.
Vos choix et tout ce que vous avez tapé restent avec elle.
La carte attend sous En attente de vous dans Tâches, et revient quand son auteur la modifie.
Sur une décision, le travail qui attend cette décision reste en suspens jusqu’à ce que vous répondiez ou appuyiez sur **Refuser**.

- **Mettre la carte de côté** : ⇧⌘M (Ctrl+Shift+M sous Linux et Windows).
- **Mettre toutes les cartes de côté ou les ramener** : ⌥⇧⌘M (Ctrl+Alt+Shift+M sous Linux et Windows).

Pour ramener une carte, cliquez sur sa tâche dans Tâches.

## Agrandir une carte {#maximizing-a-card}

**Agrandir la carte**, les flèches juste avant le moins dans le coin d’une carte, donne à la carte toute la hauteur de la fenêtre pour une longue lecture ; **Restaurer la carte** ou Échap lui rend sa taille habituelle.
La zone de message s’efface tant qu’une carte est agrandie.
Vos panneaux latéraux ouverts restent à côté de la carte tant que l’espace entre eux contient encore une carte de taille Pleine, et F6 les atteint toujours.
Dans une fenêtre plus étroite, ils s’effacent et la carte remplit la fenêtre ; repliez vos panneaux pour lui donner toute la fenêtre dans une fenêtre large aussi.

## Quand une carte ne convient plus {#when-a-card-no-longer-fits}

Chaque raison pour laquelle vous voulez qu’une carte parte a une seule voie :

- **Non, aucun de ces choix** : appuyez sur **Refuser**. La carte se ferme et son auteur poursuit sans ces choix.
- **Réglé ailleurs** : indiquez où cela a été réglé et appuyez sur **Refuser**. La carte se ferme et son auteur lit ce travail et repart de là sans le refaire ni le défaire.
- **Ne s’applique plus** : indiquez pourquoi et appuyez sur **Refuser**. La carte se ferme et son auteur abandonne la question.
- **Pas encore** : appuyez sur **Mettre de côté**. La carte se masque et son travail attend toujours votre réponse.
- **En discuter** : écrivez votre message et appuyez sur **Discuter**. La carte reste ouverte pendant que son auteur répond, la révise ou la retire.
- **Vu et terminé** : appuyez sur **Fermer** sur une carte terminée, ou **Compris** sur une note. La carte quitte votre écran et l’historique reste inchangé.

## Rechercher des mots dans une carte {#finding-words-in-a-card}

Appuyez sur ⌘F (Ctrl+F sous Linux et Windows), ou sur la loupe en haut de la carte, pour rechercher des mots dans la carte à l’écran.
Tapez dans le champ qui s’ouvre, et les résultats s’allument à mesure que vous tapez.
Les majuscules et les accents ne comptent pas.
Un compteur comme « 2 sur 7 » dit sur quel résultat vous êtes.

- **Résultat suivant** : Entrée ou ⌘G (Ctrl+G sous Linux et Windows).
- **Résultat précédent** : Maj+Entrée ou ⇧⌘G (Ctrl+Shift+G sous Linux et Windows).
- **Fermer la recherche** : Échap.

Avec les touches Vim ou Tmux, / ouvre la recherche dans la carte affichée, Entrée quitte le champ pour la carte en gardant les résultats surlignés, et N et Maj+N vont au résultat suivant et au précédent.

La recherche parcourt toute la carte : son titre, son corps, ses sections repliées et son fil.
Une section repliée s’ouvre quand le résultat s’y trouve.
Elle marche de la même façon dans une carte passée, dans [toute la conversation](/fr/the-first-mate/#the-whole-conversation) et sur la carte d’une tâche, sauf sur son onglet Navigateur.

## Liens dans une carte {#links-in-a-card}

Une adresse web dans une carte s’ouvre dans votre navigateur par défaut quand vous cliquez dessus, la touchez ou appuyez sur Entrée.
Cela vaut aussi pour une adresse qu’un membre d’équipage a écrite en texte simple, comme une étape qui dit d’ouvrir une page de connexion, sur votre ordinateur et sur votre iPhone ou iPad.
Cela concerne les adresses qui commencent par https://, et les adresses http:// de votre propre ordinateur.
Une longue adresse passe à la ligne dans la carte.
Une adresse que l’app ne peut pas ouvrir reste du texte, dans la carte et dans son fil, pour ne jamais ressembler à un lien qui ne fait rien.
Une adresse dans le fil d’une carte, dans vos réponses comme dans celles de l’équipage, s’ouvre de la même façon.

## Cartes de fusion {#merge-cards}

Quand un changement est prêt, son équipier apporte une carte de fusion.
Elle raconte le récit du changement : pourquoi, ce qui a changé et ce qui a été vérifié.

**Images Avant et Après.**
Chaque écran que touche le changement montre son aspect avant et son aspect après, côte à côte.
Un nouvel écran ne montre que Après.
Cliquez sur une image pour l’agrandir, et pour [désigner un endroit dessus](#pointing-at-a-picture).
Dans la grande vue, les touches fléchées ou les flèches sur ses côtés parcourent toutes les images de la carte : l’Avant et l’Après d’un écran ne sont qu’à une touche l’un de l’autre.
Un enregistrement de démo a un bouton de lecture.

**Le dessin du risque.**
En haut à droite de la carte, un petit dessin évalue le changement sur sept points : Étendue des effets, Comportement, Annulation, Éléments, Sensibilité, Nouveauté et Dépendances.
Chacun est faible, moyen ou élevé, et la forme s’étire vers les plus élevés.
Laissez le pointeur sur un point pour lire la raison de l’équipier.
Il n’y a pas de note globale.

**Fichiers à enregistrer.**
Un changement peut apporter des fichiers à conserver, comme un document qu’il modifie ou une image créée à partir de lui.
Chacun a une ligne avec **Enregistrer**, et rien n’arrive sur votre ordinateur avant que vous appuyiez dessus.
Quand les mots de la carte ont besoin de la place, deux fichiers ou plus se replient en une seule ligne qui les nomme, avec **Tout afficher** et **Tout enregistrer**.
Un PDF, un enregistrement, une image ou un son a aussi **Voir**, qui l’ouvre dans la visionneuse de l’app par-dessus la fenêtre : tournez les pages ou zoomez dans un PDF avec les flèches et + ou -, lisez un enregistrement avec Espace, enregistrez-le de là et appuyez sur Échap pour fermer.
Un fichier de la modification vient de la version proposée, et la ligne indique quand un fichier a été créé à partir d’une version précédente.

**Les boutons.**
**Fusionner la demande de tirage** la fusionne, **Revoir minutieusement** demande d’abord une revue indépendante, et **Abandonner** écarte le travail.
Quand l’hébergeur du projet attend encore la revue d’une personne, le bouton indique **Fusionner une fois approuvée** : votre clic est conservé, la tâche attend les relecteurs qu’il nomme, et la modification est fusionnée dès qu’ils l’approuvent. Si GitHub laisse votre connexion fusionner sans la revue, le bouton reste **Fusionner la demande de tirage**, la ligne **Approbation** indique que votre connexion peut fusionner sans elle, et votre clic fusionne aussitôt.
Quand les fusions d’un projet demandent une revue, sa demande de tirage s’ouvre en brouillon, et le bouton indique **Envoyer en revue** : votre clic la marque comme prête pour les personnes que la carte nomme, ou la carte indique qui peut l’approuver quand l’hébergeur ne sollicite personne, et la modification est fusionnée une fois approuvée.
Voir [Votre première tâche](/fr/your-first-task/) pour ce que fait chaque bouton pendant que les vérifications tournent ou après leur échec.

## Faire critiquer un plan {#critique-a-plan}

Une carte de plan prête à approuver a un bouton **Critiquer** à gauche de son bouton principal.
Appuie dessus pour qu’un relecteur indépendant lise le plan avant que tu l’approuves : il lit la carte, tes mots et le rapport du planificateur, jamais la conversation du planificateur, et regarde si la direction et la forme du plan sont justes.
Rien n’est approuvé ni fermé, et la carte reste affichée avec une ligne Critique qui dit quel modèle la lit.
Quand la critique est faite, la ligne compte ses remarques selon leur gravité, et le planificateur révise la même carte : il change le plan là où il est d’accord, te demande là où seul ton choix tranche, et replie les remarques dans la carte.
Une fois le plan changé, le bouton devient **Critiquer à nouveau**.
Décider automatiquement et le balayage ne l’appuient jamais.

## Ce que vous seul pouvez faire {#things-only-you-can-do}

Parfois, un changement demande après sa fusion quelque chose que vous seul pouvez faire, comme mettre à jour une app sur un autre ordinateur.
La carte de fusion le liste alors après la description du changement, sous « Après la fusion, vous devez… », avec ce qui se passe si vous attendez.
Un plan peut aussi demander une telle étape, comme un achat ou une demande en votre nom.
Sa carte la liste sous « Étapes que vous seul pouvez faire », et une fois le plan approuvé, les parties qui en ont besoin l’attendent.
Un plan en plusieurs parties affiche « Quand chaque partie et chaque étape démarre » sous forme de graphique après son propre texte et ses questions, avec ces étapes juste après ; tout autre plan liste ses étapes en haut.
Dans le graphique, chaque partie et chaque étape est une barre placée là où elle démarre, par exemple quand vous approuvez le plan ou quand une partie précédente est fusionnée, avec une ligne pointillée depuis chaque chose qu’elle attend.
Chaque barre a la même longueur : l’app connaît l’ordre de démarrage des parties, pas leur durée.
Une légende sous le graphique nomme chaque marque qu’il dessine, et une partie qui livre une modification a sa case de revue minutieuse sur sa ligne ; une partie qui trouve seulement une réponse indique qu’elle ne modifie rien et n’a pas de case.
Quand chaque partie et chaque étape démarre dès que vous approuvez le plan, la carte les liste sans le graphique, chacune avec son démarrage, sa condition et sa case de revue minutieuse.
La carte d’une étape n’arrive qu’une fois que l’équipage a fini le travail dont elle a besoin.
Une étape peut aussi attendre une version publiée : sa carte revient dès qu’un des tags de votre projet contient ce travail, et nomme le tag.
Un plan peut l’indiquer sur sa carte, pour une étape ou pour une partie qui ne doit démarrer qu’une fois qu’une version publiée contient le travail dont elle a besoin, et le diagramme nomme cette attente dans sa ligne.

La carte qui annonce l’étape et la carte de l’étape elle-même expliquent pourquoi l’équipage ne peut pas la faire à votre place.
Après la fusion du changement ou l’approbation du plan, chacune de ces actions revient sous forme de carte à part.
Faites ce qu’elle dit, puis appuyez sur son bouton pour confirmer.
Si cela n’a pas marché, collez ce que vous avez vu dans son champ et choisissez **Ça n’a pas marché**, et votre second organise une correction.
Une étape sur un site web peut aussi proposer **Le faire dans le navigateur de l’équipage** : votre second lance une tâche qui fait l’étape dans le navigateur de l’équipage, et vous n’y faites que vous connecter, saisir un code, payer ou choisir.
**Pas maintenant** la laisse sous En attente de vous dans Tâches.
**Refuser** indique que vous ne le ferez pas : la carte se ferme, l’étape est abandonnée, et votre second reçoit votre refus avec ce que vous avez écrit.

Une étape qui demande des droits d’administrateur, comme reconstruire le système d’un Mac, affiche sa commande exacte en entier, avec **Copier**.
Dans la fenêtre d’Infinitary sur un ordinateur que l’étape nomme, **Exécuter dans Terminal** ouvre la commande dans votre propre terminal sur place.
Votre terminal affiche à nouveau la commande et ne l’exécute que lorsque vous appuyez sur Retour ; fermer la fenêtre n’exécute rien.
Son issue revient dans le fil de la carte avec la fin de sa sortie, et une étape terminée par la réussite de sa commande se termine d’elle-même.
Dans une fenêtre sur un autre ordinateur, ou sur votre téléphone, la carte indique où appuyer sur **Exécuter dans Terminal**.

## Cartes passées {#past-cards}

Une carte à laquelle vous avez répondu est gardée.
Ouvrez sa tâche et choisissez l’onglet **Cartes** pour la relire, avec ce que vous avez choisi.
Si la carte contenait des fichiers, ils réapparaissent dessous avec **Enregistrer** (ou **Ouvrir** une fois enregistrés) et **Tout enregistrer** quand ils se replient, depuis la dernière version de la carte ; rien n’est copié tant que vous n’appuyez pas dessus.
Un PDF, un enregistrement, une image ou un son y a aussi **Voir**.
[Toute la conversation](/fr/the-first-mate/#the-whole-conversation) liste aussi les cartes auxquelles vous avez répondu, dans sa vue **Cartes**.
