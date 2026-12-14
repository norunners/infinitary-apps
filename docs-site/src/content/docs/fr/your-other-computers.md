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
title: Vos autres ordinateurs
description: Ajoutez vos autres ordinateurs pour piloter votre second depuis n’importe lequel d’entre eux, leur confier le travail de vos projets et garder une copie capable de prendre le relais.
---

Votre second vit sur un seul ordinateur.
Ses tâches, ses cartes et sa conversation y restent.
Depuis tout ordinateur que vous ajoutez, vous pouvez piloter votre second, et tout ordinateur que vous ajoutez peut exécuter le travail d’un projet.

Vous trouvez tout cela dans Réglages → **Appareils**, sous **Vos appareils**.
Ouvrez les Réglages avec ⌘, (Ctrl+, sous Linux et Windows).

## L’ordinateur où vit votre second {#the-computer-where-your-first-mate-lives}

Choisissez un ordinateur qui reste allumé le plus possible.
Vos autres ordinateurs et votre téléphone ont besoin qu’il soit éveillé, avec Infinitary ouvert.

Pendant qu’il est en veille ou hors de portée :

- Un autre ordinateur affiche ce qu’il a vu en dernier, et indique « Les modifications sont désactivées ».
  Un message que vous y tapez n’est pas envoyé, et vos mots restent dans la zone de message jusqu’au retour de cet ordinateur.
- Automatisation ne s’exécute que lorsqu’Infinitary y est ouvert et que l’ordinateur est éveillé.
  Une exécution manquée entre-temps a lieu une fois à son retour.

## Ajouter un ordinateur {#add-a-computer}

1. Sur l’ordinateur où vit votre second, ouvrez Réglages → **Appareils**.
2. Appuyez sur **+ Un ordinateur**.
3. Tapez l’adresse de l’autre ordinateur et appuyez sur **L’ajouter**.

Ajouter un ordinateur par son adresse est la façon de commencer : cet ordinateur tient ensuite l’autre à jour et le joint de lui-même, sans visite là-bas après la configuration.
Tapez l’adresse que vous utilisez avec SSH pour l’autre ordinateur, comme `you@mini.local`.
Session à distance doit y être activée ; sous Linux, son serveur SSH.
Les ordinateurs du même réseau sont listés sous **Sur ce réseau**, pour que vous puissiez en choisir un.
Vous pouvez aussi demander à votre second d’ajouter un ordinateur, et il recommande l’adresse.

Sur un nouveau Mac ou un nouvel ordinateur Linux x64 ou ARM64, le premier lancement d’Infinitary affiche l’adresse à taper : choisissez **Configurer depuis l’ordinateur de votre second**.
Il affiche d’abord l’adresse de cet ordinateur sur le réseau privé, comme celle de Tailscale, puis son adresse sur le réseau local, chacune avec **Copier**.
Une fois que l’ordinateur où vit votre second l’a ajouté, cette fenêtre ouvre votre second d’elle-même, tant que rien n’y a encore été configuré.
Une fenêtre où vous vous êtes déjà connecté, avez ajouté un projet ou parlé à son second garde son propre second, tout comme une fenêtre à côté d’un Infinitary que vous avez lancé vous-même depuis Terminal.
Si Infinitary était fermé sur cet ordinateur quand il a été ajouté, il ouvre votre second au prochain lancement, quoi qu’on y ait configuré.
Un PC Windows rejoint plutôt avec **Coller son lien**.

Sous l’adresse, **Impossible d’y activer la Session à distance ?** propose deux autres façons.
Chacune ajoute le même type d’ordinateur.

**Coller un lien dans Infinitary là-bas**, quand vous êtes devant cet ordinateur, ou que c’est un PC Windows.
Copiez le lien, puis ouvrez Infinitary pour la première fois sur l’autre ordinateur.
Sous **Votre second est sur un autre ordinateur**, choisissez **Coller son lien**, collez-le et appuyez sur **Continuer**.
Infinitary demande une fois s’il faut piloter votre second depuis là ; appuyez sur **Le contrôler d’ici**.

**Exécuter une commande là-bas**, quand vous pouvez taper dans Terminal là-bas mais que Session à distance est désactivée.
Copiez la commande et exécutez-la une fois dans Terminal sur l’autre ordinateur, sous l’utilisateur qui doit exécuter son travail.
Elle récupère Infinitary depuis cet ordinateur, les deux doivent donc être sur le même réseau.

Quand votre second vit sur un PC Windows, **+ Un ordinateur** ne propose que le lien et la commande.

Un lien ou une commande fonctionne une fois, pendant dix minutes, et vous pouvez appuyer sur **L’arrêter** avant.
Vous pouvez aussi rejoindre depuis l’autre ordinateur : à son premier lancement, choisissez **Rejoindre par son adresse** et tapez l’adresse de l’ordinateur où vit votre second.

## Piloter votre second depuis un autre ordinateur {#control-your-first-mate-from-another-computer}

Une fois qu’un ordinateur a rejoint, ouvrir Infinitary dessus affiche votre second.
Le haut de la fenêtre indique « Contrôle de votre second sur » suivi du nom de cet ordinateur.
Vos cartes, vos tâches et votre conversation restent sur l’ordinateur où vit votre second.

Chaque ordinateur garde ses propres Apparence, Clavier et Panneaux.
Vos propres thèmes et styles de musique font exception : chaque ordinateur affiche les mêmes, gardés sur l’ordinateur où vit votre second, et chaque ordinateur choisit toujours celui qu’il porte et celui qu’il joue.
Quand vous demandez à votre second de modifier un de ces réglages depuis un ordinateur, il le lit et le modifie sur cet ordinateur sauf si vous en nommez un autre.
Les autres sections des Réglages se lisent et se changent sur l’ordinateur où vit votre second.

Pour arrêter, ouvrez Réglages → **Appareils** sur cet ordinateur et appuyez sur **Quitter**.
Pour couper un ordinateur de l’ordinateur où vit votre second, ouvrez son menu, les trois points sur sa ligne, et choisissez **Retirer**.
Un ordinateur qui ne fait que piloter votre second a besoin d’un nouveau lien pour revenir.

## Garder plusieurs seconds {#keep-several-first-mates}

Un ordinateur peut garder plusieurs seconds, comme le sien et un autre sur un autre ordinateur, et sa fenêtre en montre un à la fois.
Pour en ajouter un, ouvrez les Réglages → **Appareils** et, sous **Ajouter un autre second**, choisissez **Coller son lien** ou **Rejoindre par son adresse**.
Vos autres seconds restent, et un second sur cet ordinateur continue de tourner.
Au premier lancement, quand rien n'a encore été configuré, rejoindre remplace plutôt le second propre à cet ordinateur, et la question avant de rejoindre dit ce qui se passe.
Un ordinateur qui a son propre second, ou qui exécute le travail d'un second, ne fait que piloter les seconds qu'il ajoute, et leur travail n'y tourne pas.

Avec plus d'un, le coin supérieur gauche de la fenêtre nomme le second montré.
Cliquez dessus, ou appuyez sur ⌘I (Ctrl+I sous Linux et Windows), pour changer : le menu liste chaque second et s'il répond d'ici, puis **Ajouter un autre second** et **Gérer les seconds**.
Chaque second que vous gardez et qui n'est pas montré envoie ses cartes ici en notifications, chacune à son nom ; cliquez sur l'une d'elles pour montrer ce second et sa carte.

**Quitter** agit sur le second montré, et la fenêtre montre ensuite celui que vous montriez avant.

## Renommer un ordinateur {#rename-a-computer}

Chaque ordinateur que vous ajoutez, votre téléphone et l’ordinateur où vit votre second peuvent porter un nom que vous choisissez.
Ouvrez le menu de sa ligne, les trois points, et choisissez **Renommer**, ou demandez à votre second de le renommer.
Tapez le nom et appuyez sur Entrée : partout dans Infinitary, ce nom s’affiche, et son propre nom le désigne toujours quand vous le demandez.
Laissez le nom vide pour revenir à son propre nom.
Un nom qu’un autre de vos appareils affiche déjà est refusé.

## Choisir ce qu'un ordinateur peut faire {#choose-what-a-computer-can-do}

Chaque ordinateur de votre liste a deux interrupteurs sous **Ce qu’il peut faire**, sur sa ligne dans Réglages → Appareils.
**Peut contrôler votre second** : Infinitary ouvert là-bas affiche votre second et ses cartes.
Désactivez-le, et les fenêtres de cet ordinateur sont coupées aussitôt ; il reste dans votre liste et continue à exécuter du travail.
**Peut prendre du travail** : de nouvelles tâches peuvent y démarrer.
Désactivez-le, et les tâches déjà là-bas s'y terminent, aucune nouvelle tâche n'y démarre, et ses projets s'exécutent sur l'ordinateur où vit votre second.
Désactiver un interrupteur demande d'abord, et désactiver le dernier d'un ordinateur demande plutôt de le retirer.
Un interrupteur qu'un ordinateur ne peut pas utiliser reste désactivé et dit pourquoi : un téléphone ne fait que contrôler, par exemple.
Chaque ordinateur que vous ajoutez peut faire les deux jusqu'à ce que vous changiez cela.

## Un ordinateur qui exécute le travail {#a-computer-that-runs-work}

Tout ordinateur que vous ajoutez peut exécuter le travail d’un projet, sans fenêtre ouverte.
Il se connecte à ses propres abonnements, et une tâche qui s’y exécute n’utilise que ceux-là.
Connectez-le à un abonnement dans Réglages → **Intelligence**, où les connexions de chaque ordinateur sont listées sous son nom.
Confiez-lui ensuite un projet.

Dans Réglages → **Projets**, ouvrez un projet et réglez **S’exécute sur** : **Automatiquement**, **Cet ordinateur** ou l’un de **Vos ordinateurs**.
Tant que cet ordinateur est hors de portée, les tâches du projet attendent, et ne s’exécutent jamais sur cet ordinateur-ci à la place.

Un ordinateur peut aussi exécuter le travail sous un autre utilisateur de l’ordinateur où vit votre second.
Appuyez sur **+ Sous un autre utilisateur** pour créer sa commande.

Retirer un ordinateur qui exécute le travail ramène d’abord son travail non fusionné.

**Redémarrer Infinitary** sur la ligne d’un ordinateur relance Infinitary là-bas, comme le quitter et le rouvrir, sans rien y changer.
Le travail de son équipage est d’abord enregistré, pendant une minute au plus, et **Redémarrer plus tard** abandonne le redémarrage pendant l’enregistrement.
Un ordinateur ajouté par son adresse redémarre par votre SSH, ce qui fonctionne même quand Infinitary y est bloqué.
Votre second peut aussi en redémarrer un quand vous le lui demandez.

Votre second sait quels ordinateurs il joint avec votre clé SSH : ceux que vous avez ajoutés par leur adresse.
Un ordinateur où Infinitary a dû faire entrer sa propre clé avec un mot de passe n’en fait pas partie.
Sur l’un d’eux, il utilise d’abord les actions des Réglages, comme la mise à jour ou le redémarrage.
Pour une étape qu’aucune action ne couvre, comme lire un journal là-bas, il lance une tâche sur l’ordinateur où il vit, qui fait cette seule étape par votre SSH et laisse tout le reste là-bas tel quel.

Un ordinateur Linux associé qui exécute Infinitary depuis un paquet peut se mettre à jour seul s’il peut exécuter une copie sans désactiver le bac à sable.
Appareils indique alors qu’il exécute sa propre copie d’Infinitary.
Le paquet et la commande `infinitary` restent à la version installée. Retirer l’ordinateur supprime la copie, mais conserve le paquet.
Si l’ordinateur ne peut pas garder sa propre copie, la mise à jour du paquet Ubuntu exige toujours un clic et le mot de passe du compte.

## Espace disque sur un ordinateur qui exécute des tâches {#disk-space-on-a-computer-that-runs-work}

L’activité vous avertit une fois si un disque risque d’être plein dans les deux heures ou s’il reste moins de 20 Gio, même lorsque l’équipage ne travaille pas.
Votre second contacte le membre d’équipage dont la tâche écrit le fichier, ou s’adresse à vous si l’équipage ne peut pas intervenir.
Un avertissement n’empêche pas le démarrage de nouvelles tâches.
S’il reste moins de 10 Gio sur un Mac, Infinitary peut mettre en pause un programme de tâche dont le fichier continue de grossir et remplirait le disque en 30 minutes.
L’activité et le dossier de la tâche nomment le programme. Les autres tâches continuent, et un espace libre faible mais stable ne déclenche aucune pause.
Le membre d’équipage peut arrêter ou reprendre le programme. Infinitary ne le reprend jamais automatiquement.

## Déplacer une tâche vers un autre ordinateur {#move-a-task-to-another-computer}

Une tâche démarrée peut passer sur un autre ordinateur qui exécute le travail.
Ouvrez sa fiche et appuyez sur **Déplacer vers un ordinateur**, puis choisissez sa destination.
Elle garde sa clé, sa branche, ses fichiers et sa fiche.
La tâche se déplace une fois que son équipier a fini ce qu’il fait ; d’ici là, vous pouvez appuyer sur **Annuler le déplacement**.

## Les fichiers sur un autre ordinateur {#files-on-another-computer}

Un équipier peut copier un fichier d’un autre de vos ordinateurs dans sa tâche, pour le lire.
Il ne fait que lire : rien n’est écrit sur un autre ordinateur.
Chaque copie ajoute une ligne à l’Activité de la tâche, qui nomme le fichier et l’ordinateur d’où il vient.

## Déplacer votre second {#move-your-first-mate}

Dans le menu d’un ordinateur qui exécute le travail, les trois points sur sa ligne, **Déplacer votre second ici** y déplace votre second.
Une liste montre d’abord tout ce qui fait obstacle.
La liste vérifie aussi que vos autres appareils pourraient joindre votre second là-bas : cet ordinateur écoute un instant à chaque adresse qu’il leur donnerait, et celui-ci l’y appelle.
Quand aucune ne répond, la liste nomme chaque adresse et la raison, et **Déplacer maintenant** reste désactivé ; si le pare-feu de cet ordinateur peut bloquer vos appareils, la liste montre la commande qui les laisse entrer.
Sur un Mac où macOS n’a pas laissé Infinitary utiliser votre réseau local, la liste le dit et nomme où l’autoriser : Réglages Système › Confidentialité et sécurité › Réseau local.
Vos [Secrets](/fr/secrets/#when-your-first-mate-moves) partent avec lui une fois que vous confirmez sur l’ordinateur qu’il quitte, et vous vous reconnectez là-bas à vos abonnements.
Quand un ordinateur manque de l’espace disque dont le déplacement a besoin, **Chercher de l’espace à libérer** sous cette ligne demande à votre second d’y regarder ; sa carte liste ce qui peut partir, et rien n’est supprimé sans votre choix.

## Garder une copie sur un autre ordinateur {#keep-a-copy-on-another-computer}

Un ordinateur qui exécute le travail peut garder une copie à jour de la fiche de votre second.
Si l’ordinateur où vit votre second est alors perdu, ou longtemps hors de portée, cet ordinateur peut [prendre le relais](#take-over).

1. Sur l’ordinateur où vit votre second, ouvrez Réglages → **Appareils** et choisissez l’autre ordinateur.
2. Ouvrez son menu, les trois points sur sa ligne, et choisissez **Garder une copie ici**.

Il prend une copie complète, puis chaque changement qu’enregistre votre second.
Sa ligne indique où en est la copie, comme **Copie à jour** ou **Copie en rattrapage · 3 modifications**, et, tant qu’il est hors de portée, **Copie de** suivi d’une heure.
Vous pouvez garder une copie sur plusieurs ordinateurs.

La copie contient les tâches, les cartes, la conversation, les connaissances et les automatisations de votre second.
Cet ordinateur ne l’ouvre jamais tant qu’il ne prend pas le relais.
À elle seule, la copie ne contient aucun de vos projets, aucune connexion ni aucun Secret :

- Quand il prend le relais, chaque projet est de nouveau cloné depuis l’endroit où il est hébergé.
  Un projet gardé uniquement sur l’ordinateur perdu y démarre vide.
- **Prêt à prendre le relais**, dans son menu, liste ce dont cet ordinateur aurait encore besoin, comme sa propre connexion à chaque abonnement qu’utilise votre second, et à l’endroit où vos projets sont hébergés.
  Un bouton pour chacun, comme **Se connecter à GitHub là-bas**, lance cette connexion depuis cette fenêtre.
- **Y garder les Secrets**, dans la même liste, garde vos Secrets avec la copie une fois que vous confirmez sur cet ordinateur lui-même.
  Voir [Secrets](/fr/secrets/#when-your-first-mate-moves).

**Ne plus garder de copie**, dans cette liste, y met fin, et cet ordinateur supprime sa copie dès qu’il est à portée.

Avant une fusion, un envoi ou une utilisation de secret, votre second attend que chaque copie à portée ait reçu tous les changements jusque-là.
Un ordinateur qui prend le relais sait alors ce qui a déjà été fait, et ne le refait pas.

## Prendre le relais {#take-over}

Pendant que l’ordinateur où vit votre second est hors de portée, un ordinateur qui garde une copie peut prendre le relais : votre second y démarre à partir de sa copie.
Rien ne prend le relais de soi-même, et aucun minuteur n’en décide : seul votre clic le fait.

Ouvrez Infinitary sur un ordinateur qui garde une copie, et ouvrez Réglages → **Appareils**.
Sous **Contrôle**, **Prendre le relais** indique de quand date cette copie, et si l’ordinateur de votre second a signalé qu’il allait se mettre en veille ou qu’Infinitary y avait quitté.
Il liste aussi chaque autre copie, marquée **peut-être plus récente** quand elle peut contenir plus de changements.
Si une copie plus récente est à portée, cet ordinateur la récupère d’abord.

1. Appuyez sur **Prendre le relais**.
2. Appuyez de nouveau sur **Prendre le relais** pour confirmer, ou sur **Rester** pour laisser les choses en l’état.
3. Sur un Mac, confirmez avec Touch ID ou votre mot de passe ; sur un PC Windows, avec Windows Hello ou votre mot de passe Windows.

Votre second démarre alors sur cet ordinateur, qui devient l’ordinateur où vit votre second.
Vos autres ordinateurs et votre téléphone l’y trouvent d’eux-mêmes, sans nouveau lien.
Une carte y demande chaque connexion qui lui manque, et vous ajoutez de nouveau vos Secrets, sauf s’il les a gardés.

Votre téléphone peut aussi demander à un ordinateur de prendre le relais.
Pendant que votre ordinateur est hors de portée, touchez la ligne sous la barre du haut du téléphone qui l’indique, ou ouvrez Réglages sur le téléphone et touchez **Votre ordinateur**.
Vous y trouvez **Prendre le relais** pour chaque ordinateur qui garde une copie, puis Face ID ou votre code vous est demandé.

### Si l’ordinateur perdu revient {#if-the-lost-computer-comes-back}

L’ordinateur perdu cesse d’être l’ordinateur de votre second quand il revient, et garde une copie à la place.
Sous **Relayé**, ses Réglages → **Appareils** listent ce qu’il a enregistré après la copie, qui n’a jamais atteint votre second.
Il garde cette fiche de côté, et rien ne l’ouvre de nouveau.

Si deux ordinateurs répondent tous deux comme votre second, Réglages → **Appareils** demande sous **Deux seconds** : **Garder celui-ci**, ou garder l’autre.
Les fusions, les envois et les utilisations de secret attendent votre choix, et celui que vous ne gardez pas s’arrête et garde une copie de l’autre.

## Comment les ordinateurs se trouvent {#how-computers-find-each-other}

Réglages → **Appareils** affiche **Comment les autres appareils trouvent cet ordinateur** : **Sur ce réseau** et **Sur votre réseau privé**.
**Par Internet** indique « Jamais. Infinitary n’ouvre pas cet ordinateur à Internet. »
Pour piloter votre second depuis ailleurs, placez les deux ordinateurs sur le même réseau privé.

### Joindre votre second à une autre adresse {#reach-your-first-mate-at-another-address}

Un ordinateur peut transmettre l’un de ses ports à un autre, comme un PC Windows à un système Linux qu’il exécute.
Votre second répond alors à une adresse que son propre ordinateur ne connaît pas.
Sur un ordinateur qui le contrôle, pendant qu’il est hors de portée, ouvrez Réglages → **Appareils** et appuyez sur **Joindre … à une autre adresse** sous sa ligne.
Saisissez l’adresse, ou l’adresse et le port, puis appuyez sur **Essayer**.
Infinitary garde l’adresse seulement si votre second y répond avec sa propre clé, puis s’y connecte.
Votre second propose ensuite cette adresse à vos autres appareils après les siennes, sous **Adresses données par vos appareils**, où **Retirer** la retire.

## Tailscale intégré {#built-in-tailscale}

Vous pouvez aussi connecter directement à votre réseau Tailscale un ordinateur exécutant Infinitary sans installer l’application Tailscale séparée dessus. Ouvrez **Réglages → Appareils**, activez **Tailscale**, puis connectez-vous sur la page de Tailscale. Depuis l’ordinateur où vit votre second ou tout ordinateur de contrôle, vous pouvez aussi activer Tailscale intégré, le connecter et le déconnecter depuis la ligne de chaque ordinateur connecté dans **Réglages → Appareils**.
Sur un ordinateur qui contrôle votre second, l’interrupteur de cet ordinateur se trouve sur sa propre ligne dans **Vos appareils**, sous le titre **Tailscale sur cet ordinateur**. Il y reste tant que l’ordinateur de votre second est hors de portée, sur la seule ligne de cet ordinateur.

**Vos appareils** montre lesquels de vos appareils sont sur Tailscale. Chaque ligne entre deux appareils indique **Sans Tailscale** en orange quand l’un des deux bouts n’est pas sur Tailscale, et la barre compte combien de vos appareils y sont. Un ordinateur qui n’y est pas indique sur sa ligne que, depuis un autre réseau, il ne peut pas joindre l’ordinateur où vit votre second. Un ordinateur avec l’application Tailscale séparée compte comme connecté, et la ligne d’un téléphone n’avertit que tant que l’ordinateur où vit votre second n’est pas sur Tailscale.

Lorsque Tailscale intégré est activé, cet ordinateur apparaît dans votre tailnet sous `infinitary-<computer>`, les nouveaux liens d’association incluent son adresse Tailscale et un ordinateur de contrôle ou de travail doté de Tailscale intégré s’y connecte directement via son propre appareil lorsque les adresses locales ne répondent pas. L’accès exige toujours l’association Infinitary et les clés épinglées ; le nom Tailscale n’est affiché qu’à titre indicatif.

Tailscale voit uniquement que cet ordinateur est en ligne sur votre tailnet et relaie des paquets WireGuard chiffrés lorsqu’une connexion directe échoue ; il ne voit jamais vos tâches, messages, fichiers ou clés, et l’envoi de journaux Tailscale est exclu à la compilation.

Voir aussi [iPhone et iPad](/fr/iphone-and-ipad/) et [Dépannage](/fr/troubleshooting/).
