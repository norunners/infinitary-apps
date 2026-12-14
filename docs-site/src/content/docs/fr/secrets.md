---
source:
  start:
    "db66a3082a8aaf6b"
  "#where-your-secrets-live":
    "16852abef944707e"
  "#keep-a-secret":
    "b7dcb4bb45ef7e5d"
  "#when-a-crewmate-needs-one-you-have-not-kept":
    "2d0a0e30b49fc07e"
  "#copy-a-value":
    "1cc54d3483dc7550"
  "#allow-a-use":
    "fa8a79cde4c8ae41"
  "#when-several-runs-wait":
    "9a2d13b3580ea915"
  "#saved-decisions":
    "764dcaf5f8b2a097"
  "#approve-from-your-phone":
    "b52e6b6584befbef"
  "#move-secrets-from-another-tool":
    "7d70b65ca7f3fe05"
  "#keys-for-your-integrations":
    "c72fde7454e5ffb9"
  "#use-history-and-backups":
    "027ef3c0cb929478"
  "#when-your-computer-cannot-confirm-you":
    "44b4eb3914c7fc03"
  "#when-secrets-cannot-open":
    "8afb7d7f8c1f1271"
  "#signed-in-sites":
    "3555cb855578838e"
  "#when-your-first-mate-moves":
    "eb30b42b53a84d06"
title: Secrets
description: Gardez les mots de passe et les clés dont votre équipage a besoin, autorisez chaque utilisation sur une carte et voyez ce qui les a utilisés.
---

Secrets garde les mots de passe et les clés dont votre équipage a besoin pour son travail, comme la clé qui publie votre site web.
Un équipier utilise un secret par son nom, et seulement une fois que vous autorisez cette utilisation.
Chaque valeur va directement dans Secrets sur votre ordinateur : ni le second ni l’équipage ne la reçoivent, et elle reste masquée sauf si vous la copiez vous-même.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Réglages, section Secrets : trois secrets protégés, la clé de messagerie de la newsletter pour Production, le mot de passe de la base de données de la boutique pour Staging et la clé du service météo pour Personnel, aucun encore utilisé, la ligne du mot de passe de la base de données de la boutique ouverte sur Copier la valeur, Remplacer et Oublier, avec Rechercher des secrets, Ajouter un secret, Importer d’un autre outil et Accès, historique et récupération, et une liste Sites connectés vide en dessous." width="1164" height="596" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Réglages, section Secrets : trois secrets protégés, la clé de messagerie de la newsletter pour Production, le mot de passe de la base de données de la boutique pour Staging et la clé du service météo pour Personnel, aucun encore utilisé, la ligne du mot de passe de la base de données de la boutique ouverte sur Copier la valeur, Remplacer et Oublier, avec Rechercher des secrets, Ajouter un secret, Importer d’un autre outil et Accès, historique et récupération, et une liste Sites connectés vide en dessous." width="1164" height="596" />

## Où se trouvent vos secrets {#where-your-secrets-live}

Ouvrez **Réglages**, puis **Secrets**, ou cherchez **Ouvrir Secrets** dans la recherche de commandes.

**Secrets protégés** liste chaque secret par son nom et son emplacement, et indique quelle tâche l’a utilisé en dernier, et quand.
**Rechercher des secrets** en trouve un par son nom, son emplacement ou la tâche qui l’a utilisé en dernier.

Sur un Mac, la ligne sous la liste indique « Conservés sur cet ordinateur. Votre équipage les utilise sans jamais les voir, sauf si vous en copiez un. »
Sous Linux et Windows, elle indique que votre équipage ne les utilise qu’avec votre approbation, mais que tout programme que vous exécutez peut y accéder tant que le stockage de secrets de votre système est déverrouillé.

Les secrets restent sur l’ordinateur où vit votre second.
Sur un ordinateur qui contrôle votre second depuis ailleurs, **Réglages**, puis **Secrets** affiche les mêmes secrets.
Vous pouvez y ajouter, remplacer et oublier un secret, mettre fin à un accès, examiner ou annuler une demande en attente, et exporter ou supprimer l’**Historique d’utilisation**.
**Déverrouiller ou revérifier**, **Sauvegarde et restauration**, **Tout recommencer** et configurer les appareils qui approuvent restent sur l’ordinateur où vit votre second.
Si le stockage des secrets de votre second est GNOME Keyring sous Linux, vous pouvez aussi le déverrouiller ou le configurer depuis là ([Quand Secrets ne s'ouvre pas](#when-secrets-cannot-open)).
Tant que cet ordinateur ne peut pas confirmer que c’est vous, vous configurez plutôt un appareil qui approuve depuis un ordinateur qui le contrôle ([Quand votre ordinateur ne peut pas confirmer que c’est vous](#when-your-computer-cannot-confirm-you)).
**Copier la valeur** fonctionne aussi dans une fenêtre Mac liée et configurée pour approuver, après confirmation avec Touch ID sur ce Mac.
Dans une fenêtre liée d’un Mac ou d’un PC Windows déjà configuré pour approuver, vous pouvez retirer une décision enregistrée ou arrêter les approbations d’un appareil avec Touch ID, le mot de passe ou Windows Hello de cet ordinateur.
Les changements de secrets, d’accès ou d’historique apparaissent dans **Activité**, avec le nom de l’ordinateur.

## Garder un secret {#keep-a-secret}

1. Choisissez **Ajouter un secret**.
2. Donnez-lui un **Nom**, comme « Déploiement du site web ».
3. Collez la valeur dans **Valeur du secret**.
4. Si vous gardez deux secrets du même nom, distinguez-les avec **Emplacement (facultatif)**, comme staging ou production.
5. Choisissez **Enregistrer le secret**.

La valeur reste masquée après l’enregistrement.
Seule une utilisation que vous autorisez la reçoit, sauf si vous la copiez vous-même.
Ouvrez la ligne d’un secret pour [copier sa valeur](#copy-a-value), la **Remplacer** ou l’**Oublier**.
Oublier le retire de l’ordinateur où vit votre second, mais ne désactive pas la clé là où elle a été créée.

### Quand un équipier en a besoin d’un que vous n’avez pas gardé {#when-a-crewmate-needs-one-you-have-not-kept}

Un équipier qui a besoin d’un secret que vous n’avez pas gardé le demande par son nom, jamais par sa valeur.
Infinitary affiche alors sa propre carte, comme « Ajouter Déploiement du site web à Secrets ? », avec la raison de l’équipier dans ses propres mots.
Quand vous devez créer ou trouver le secret vous-même, la carte affiche aussi **Comment l’obtenir** : les étapes, noms ou endroits que l’équipier a indiqués pour ce cas, et une ligne qui dit qui les a écrits.
Vérifiez chaque adresse qu’elle affiche avant de vous y connecter.

Tapez ou collez chaque valeur dans le champ masqué qu’Infinitary dessine sur la carte, puis choisissez **Enregistrer le secret**.
**Ne pas enregistrer** n’enregistre rien.
L’équipier reçoit le nom du secret, jamais sa valeur, et chaque utilisation vous demande toujours.

Ne tapez un secret que dans un champ dessiné par Infinitary, jamais dans le champ de réponse d’une carte ni dans votre zone de message.

## Copier une valeur {#copy-a-value}

Quand vous avez vous-même besoin d’une valeur, par exemple pour coller une clé dans un site web, ouvrez la ligne du secret et choisissez **Copier la valeur**.
Sur l’ordinateur du second, macOS accepte Touch ID ou votre mot de passe, Linux demande votre mot de passe et Windows accepte Windows Hello ou votre mot de passe Windows.
Dans une fenêtre Mac liée et configurée pour approuver, Touch ID est requis sur ce Mac ; un mot de passe ne confirme pas cette copie.

La valeur va uniquement dans le presse-papiers de l’ordinateur où vous avez confirmé la copie.
Sur un Mac et sous Windows, elle ne part pas vers vos autres appareils.
Sous Linux, un outil d’historique du presse-papiers peut tout de même la garder, et la ligne le dit.

La ligne indique alors « Copiée. Elle quitte le presse-papiers à » suivi de l’heure, 90 secondes après la copie.
Infinitary l’efface du presse-papiers à ce moment-là, ou quand vous choisissez **Effacer maintenant**, ou quand vous quittez Infinitary.
Si vous avez copié autre chose entre-temps, il ne touche pas à votre presse-papiers.

Sur l’ordinateur du second, la ligne du secret et l’[historique d’utilisation](#use-history-and-backups) indiquent **Copiée par vous**. Sur un Mac lié, la ligne indique quand vous avez autorisé la copie et l’historique nomme le Mac qui l’a autorisée, sans confirmer que la valeur est arrivée dans son presse-papiers.
Quand votre ordinateur ne peut pas confirmer que c’est vous, le bouton est désactivé et la ligne dit pourquoi.

Votre second ne copie jamais de valeur.
Demandez-lui-en une, et il vous apporte une carte, comme « Ouvrir Déploiement du site web dans Secrets », dont le bouton **Ouvrir Secrets** ouvre pour vous la ligne de ce secret.

## Autoriser une utilisation {#allow-a-use}

Quand un équipier veut utiliser un secret, Infinitary affiche une carte, comme « Donner la clé App Store Connect à python3 ? », avec la tâche qui l’a demandé au-dessus du titre.
La carte indique exactement ce qui le recevrait :

- **Secret** : chaque secret, et le nom sous lequel le programme le reçoit.
- **Exécute** : la commande exacte.
- **Raison de l’équipier** : la raison de l’équipier, dans ses propres mots.

**Tout ce qui a été vérifié** liste ce qu’Infinitary a vérifié sur le programme, et ce qu’il n’a pas pu vérifier.
Choisissez ensuite :

- **Seulement cette fois** donne le secret à cette exécution seulement.
- **Autoriser pour cette tâche** le donne à cette exécution, et permet au même programme, comme python3, d’utiliser de nouveau le même secret pour cette tâche, avec n’importe quels arguments ou script.
  Cela dure jusqu’à ce que la tâche se ferme, qu’Infinitary redémarre, que vous remplaciez le secret ou que vous appuyiez sur **Mettre fin à l’accès** sur la ligne du secret dans Réglages → Secrets.
  Ce choix n’est proposé que pour la tâche d’un équipier, et jamais pour un secret réglé pour demander à chaque fois.
  Vous pouvez aussi le choisir sur un téléphone, un Mac ou un PC Windows qui approuve l’utilisation des secrets, pour qu’une série d’exécutions d’un même script dans une tâche ne vous demande qu’une fois.
  Quand le programme s’exécute sur un autre ordinateur qui exécute du travail, il ne couvre que les exécutions de ce programme depuis cette tâche sur cet ordinateur, et la ligne à côté du bouton nomme l’ordinateur.
- **Toujours autoriser** le donne à cette exécution et enregistre cette exécution exacte, pour n’importe quelle tâche : le même programme, les mêmes fichiers, arguments et dossier.
  Une exécution dans la copie de travail d’une tâche est enregistrée par sa place dans le projet, donc une autre tâche du même projet peut la lancer sans changement, sur cet ordinateur ou sur n’importe quel ordinateur qui exécute votre travail.
  Tout ce qui diffère demande de nouveau.
- **Pas maintenant** refuse, et la prochaine exécution demande de nouveau.

Une ligne au-dessus des boutons indique jusqu’où va chacun.

Chaque autorisation vous demande d’abord de confirmer : sur un Mac avec Touch ID ou votre mot de passe, sous Linux avec votre mot de passe, et sous Windows avec Windows Hello ou votre mot de passe Windows.
Là où Windows Hello est configuré, Windows vous demande votre visage, votre empreinte ou votre code PIN à la place de votre mot de passe.
Ce qui reçoit un secret peut le garder.
Autoriser n’approuve jamais une action distincte, comme déployer ou envoyer quelque chose.
L’équipier apprend quand son programme démarre, pour continuer son travail, puis si l’exécution s’est terminée, jamais ce qu’elle a affiché.
Une demande vous attend tant que sa tâche est ouverte, vous pouvez donc y répondre des heures plus tard.
Si quelque chose qu’elle utiliserait a changé entre-temps, comme le programme ou le secret, Infinitary n’exécute rien et l’équipier demande de nouveau.
Un équipier qui redemande le même programme avec les mêmes secrets met à jour son exécution en attente au lieu d’en ajouter une.
Si Infinitary se ferme pendant qu’une demande attend ou que son programme tourne, l’équipier apprend comment elle s’est terminée à la prochaine ouverture d’Infinitary.

Pendant qu’une demande attend, Réglages → Secrets l’affiche en haut, avec **Examiner la demande** pour ouvrir sa carte.

### Quand plusieurs exécutions attendent {#when-several-runs-wait}

Quand des équipiers demandent plusieurs exécutions en même temps, depuis une tâche ou plusieurs, une seule carte affiche chaque exécution sur une ligne, avec la tâche qui l’a demandée.
Chaque ligne arrive cochée, et le nombre au-dessus des boutons indique combien vous en autorisez ; décochez une exécution dont vous ne voulez pas.
Une seule confirmation autorise chaque exécution cochée, chacune exactement comme sa ligne la montre, et une exécution décochée est refusée, ce que son équipier apprend.
**Autoriser pour chaque tâche** et **Toujours autoriser** n’apparaissent que lorsque chaque exécution de la carte pourrait les recevoir, et chaque exécution garde la sienne.
Une exécution qui demande pendant que la carte est affichée la rejoint, et un clic sur la carte telle qu’elle était avant ne fait rien : relisez-la, puis choisissez.
Une demande qu’Infinitary fait pour lui-même, et non pour un équipier, garde sa propre carte.
Un téléphone, un Mac ou un PC Windows qui approuve pour cet ordinateur autorise toutes les exécutions cochées en un clic et une confirmation sur cet appareil, comme Face ID, Touch ID ou Windows Hello, pour cette fois ou pour chaque tâche.
Un appareil dont Infinitary est plus ancien autorise une exécution cochée par clic.

## Décisions enregistrées {#saved-decisions}

Ouvrez **Accès, historique et récupération** sous la liste des secrets, puis **Décisions enregistrées**.
Chaque décision que vous avez enregistrée avec **Toujours autoriser** est listée en une phrase.

Vous n’enregistrez une décision que sur la carte d’une demande.
Ici, vous pouvez en **Retirer** une : votre ordinateur vous demande de confirmer, et l’équipage vous redemande avant sa prochaine utilisation.

## Approuver depuis votre téléphone {#approve-from-your-phone}

Vous pouvez autoriser une utilisation depuis votre iPhone ou votre iPad quand vous êtes loin de votre ordinateur.

1. Dans Réglages → **Appareils**, activez **Approuve l’utilisation des secrets** sur la ligne de votre téléphone.
2. Ouvrez Infinitary sur le téléphone, qui affiche alors son code.
3. Choisissez **Comparer les codes**, et vérifiez que le code de la carte sur votre ordinateur correspond à celui des Réglages du téléphone.
4. Choisissez **Confirmer et autoriser** sur votre ordinateur, qui vous demande de confirmer.

Dès lors, la carte d’une demande sur le téléphone propose **Seulement cette fois** et **Pas maintenant**, ainsi que **Autoriser pour cette tâche** quand la carte le propose.
Chaque autorisation demande Face ID, Touch ID ou le code du téléphone.
Une décision qui autorise toujours une exécution, ou l’autorise pendant 10 minutes, ne se prend que sur votre ordinateur.
Un Mac qui contrôle votre second depuis ailleurs peut aussi approuver des utilisations, configuré de la même façon depuis sa ligne.
Un PC Windows le peut aussi, avec Windows Hello pour chaque autorisation.
Si Windows Hello n’est pas configuré sur ce PC, sa ligne indique de le configurer d’abord là-bas ; votre mot de passe Windows n’approuve jamais à sa place.

Pour arrêter, désactivez l’interrupteur, ou choisissez **Arrêter les approbations** sous **Appareils qui approuvent** dans **Accès, historique et récupération**.

## Importer des secrets d’un autre outil {#move-secrets-from-another-tool}

Si vous gardez des secrets dans un autre outil, comme Automic Vault, un fichier .env ou le Trousseau de votre Mac, un équipier peut les importer dans Secrets sans voir aucune valeur.

1. Choisissez **Importer d’un autre outil** dans Réglages → Secrets, ou **Importer des secrets d’un autre outil** dans la recherche de commandes.
2. Votre zone de message commence la demande à votre second ; nommez l’outil et envoyez.
3. L’équipier affiche une carte, comme « Importer 3 secrets depuis Automic Vault ? », qui nomme la commande qu’il exécute ou le fichier qu’il lit, et pourquoi.
4. Cochez chaque secret à garder, puis choisissez **Importer dans Secrets**, ou **Ne pas importer**.

Infinitary exécute la commande ou lit le fichier lui-même, et ne garde que ce que vous cochez.
Pour un fichier comme un fichier .env, **Le lire** liste d’abord les noms qu’il contient.
L’équipier reçoit des noms, jamais une valeur, et la copie dans l’autre outil reste telle quelle.
Vous pouvez les choisir dans la fenêtre d’Infinitary sur l’ordinateur où vit votre second, ou sur la carte de votre iPhone ou iPad.
Quand la commande a besoin d’une clé que Secrets conserve, comme la clé de déverrouillage de votre coffre, **Importer dans Secrets** vous demande de confirmer là où vous le choisissez, comme une autorisation : un téléphone, un Mac ou un PC Windows doit d’abord avoir **Approuve l’utilisation des secrets** activé.

Si l’outil se trouve sur un autre de vos ordinateurs qui exécutent du travail, nommez cet ordinateur dans votre demande, et un équipier qui y travaille importe les secrets depuis celui-ci.
La carte s’affiche toujours sur l’ordinateur où vit votre second, avec une ligne **Sur l’ordinateur** qui nomme l’ordinateur où la commande s’exécute.
Quand vous choisissez **Importer dans Secrets**, cet ordinateur exécute la commande et n’envoie que les secrets que vous avez cochés, une seule fois, par la connexion entre vos ordinateurs.
**Le lire** envoie une fois chaque valeur que contient le fichier, pour que la carte puisse lister leurs noms, et Secrets ne garde toujours que ce que vous cochez.
Quand cette commande a besoin d’une clé que Secrets conserve, vous confirmez de la même façon, et Infinitary envoie la clé à cet ordinateur pour cette seule exécution.

## Les clés de vos intégrations {#keys-for-your-integrations}

Quand vous vous connectez à Google ou à un serveur MCP, ou ajoutez un serveur MCP avec des clés, dans Réglages → **Intégrations**, Infinitary garde ces clés dans Secrets.
Il garde aussi le secret du client Google que vous y configurez.
Secrets les liste avec **Gérer dans Intégrations** à la place de Remplacer et Oublier.
La clé d’un serveur propose aussi **Copier la valeur** ; l’entrée d’une connexion ne le propose pas.
Infinitary les utilise sans demander, car vous connecter, ou ajouter le serveur avec ses clés, valait votre accord.
Votre équipage ne peut ni les voir ni demander à les utiliser.
Déconnectez-vous, ou retirez le serveur, dans Intégrations pour les oublier.
Voir [Intégrations](/fr/integrations/).

## Historique d’utilisation et sauvegardes {#use-history-and-backups}

**Historique d’utilisation** liste chaque utilisation : quels secrets, la raison, le programme, comment elle a été autorisée et comment elle s’est terminée, jamais une valeur.
Les utilisations que l’app fait d’elle-même avec une clé ou une connexion que vous lui avez donnée, comme **Recherche web** ou un modèle de décision, affichent les dix plus récentes une par une et comptent les plus anciennes sur une ligne par jour, avec leur issue.
Il reste jusqu’à ce que vous le supprimiez, avec **Exporter l’historique** et **Supprimer l’historique**.

**Sauvegarde et restauration** propose **Enregistrer une sauvegarde chiffrée**, qui enregistre une copie chiffrée et une clé de récupération séparée.
Conservez-les à l’écart l’une de l’autre : quiconque a les deux peut lire les valeurs enregistrées, et il n’existe aucune réinitialisation de la clé.
**Restaurer depuis une sauvegarde** remplace vos valeurs stockées, et efface les décisions enregistrées, les approbations par téléphone et les accès temporaires.

## Quand votre ordinateur ne peut pas confirmer que c’est vous {#when-your-computer-cannot-confirm-you}

Certains ordinateurs n’ont aucun moyen de confirmer que c’est vous, comme un ordinateur Linux qui exécute l’AppImage.
Là, Secrets garde toujours les connexions d’**Intégrations**, mais aucune nouvelle utilisation par votre équipage ne peut être autorisée.
Un avis en haut de la section Secrets le dit, et comment changer cela, par exemple en installant le paquet .deb, .rpm ou Arch.
Sur un ordinateur Linux avec le paquet .deb, .rpm ou Arch qui n’a pas de bureau sur son propre écran, ou auquel vous accédez par un bureau à distance ou SSH, l’avis indique plutôt de configurer un appareil qui approuve l’utilisation des secrets, comme décrit ci-dessous.
**Ajouter un secret** et **Importer d’un autre outil** sont désactivés, tout comme **Approuve l’utilisation des secrets** dans Réglages → **Appareils** sur cet ordinateur, **Retirer** dans **Décisions enregistrées** et **Arrêter les approbations**.
Une utilisation que vous avez enregistrée avec **Toujours autoriser** s’exécute toujours.
Si un téléphone, un Mac ou un PC Windows approuve déjà l’utilisation des secrets, la section le nomme, tout comme chaque utilisation en attente : autorisez chaque utilisation depuis celui-ci, une fois ou pour sa tâche, et **Ajouter un secret** et **Importer d’un autre outil** restent activés.
Si une fenêtre liée d’un Mac ou d’un PC Windows peut déjà approuver, Retirer et Arrêter les approbations sont de nouveau disponibles dans les réglages Secrets du second.
Répondez à la question, puis ouvrez Secrets sur l’ordinateur nommé et confirmez avec son Touch ID, son mot de passe ou Windows Hello.

Pour configurer un appareil qui approuve, utilisez un Mac, un PC Windows ou un ordinateur Linux qui contrôle votre second :

1. Dans Réglages → **Appareils** sur cet ordinateur, activez **Approuve l’utilisation des secrets** sur la ligne du téléphone, du Mac ou du PC Windows qui doit approuver.
2. Quand la carte apparaît, vérifiez que son code correspond à celui qu’affiche cet appareil.
3. Choisissez **Confirmer et autoriser** sur la carte, sur l’ordinateur que vous utilisez, qui demande son propre Touch ID, Windows Hello ou mot de passe.

**Activité** nomme ensuite l’ordinateur qui l’a confirmé.

## Quand Secrets ne peut pas s’ouvrir {#when-secrets-cannot-open}

Si le stockage de secrets de votre ordinateur est verrouillé, Secrets affiche **Stockage verrouillé**, avec **Déverrouiller ou revérifier**.
Les demandes attendent jusqu’à son ouverture.

Sous Linux, si le stockage des secrets n'a pas encore de trousseau, Secrets affiche **Aucun trousseau**, avec **Configurer le trousseau** : votre système demande, sur l'ordinateur Linux lui-même, le mot de passe du nouveau trousseau ; choisissez votre mot de passe de session pour que le trousseau s'ouvre à chaque connexion.
Si aucun stockage des secrets n'est lancé, Secrets affiche **Aucun stockage des secrets** : installez GNOME Keyring, ou activez le stockage des secrets dans KWallet ou KeePassXC, puis appuyez sur **Vérifier à nouveau**.
Une carte qui vous demande d'ajouter un secret affiche la même étape à la place de **Enregistrer le secret**.

Si votre second vit sur un ordinateur Linux sans écran, l'invite du stockage des secrets n'a nulle part où s'afficher.
Si ce stockage est GNOME Keyring, ouvrez **Réglages**, puis **Secrets** sur l'ordinateur depuis lequel vous contrôlez votre second : **Configurer le trousseau** demande deux fois un nouveau mot de passe de trousseau, et **Déverrouiller** demande le mot de passe du trousseau.
Le mot de passe va une seule fois à l'ordinateur sans écran et n'est conservé nulle part.
Avec un autre stockage des secrets, Secrets indique que seul l'écran de cet ordinateur l'ouvre.

Si Infinitary ne peut plus lire ce qu’il a gardé, Secrets affiche **Récupération nécessaire** et n’autorise aucune utilisation.
**Options de récupération** ouvre **Sauvegarde et restauration**, pour restaurer depuis une sauvegarde.
**Tout recommencer** efface vos secrets stockés, vos décisions enregistrées, vos approbations par téléphone et vos accès temporaires, et ne peut pas être annulé.
Sur un ordinateur qui ne peut pas confirmer que c’est vous, **Restaurer depuis une sauvegarde** et **Tout recommencer** sont désactivés, et l’avis indique ce qu’il faut changer pour que cet ordinateur puisse vous confirmer.

## Sites connectés {#signed-in-sites}

Le pied de Secrets liste les **Sites connectés** : les sites auxquels vous vous êtes connecté dans le navigateur d’une tâche.
Ils restent dans le profil de navigateur de cet ordinateur, pas dans le stockage protégé.
Voir [Le navigateur de l’équipage](/fr/the-crews-browser/#signed-in-sites).

## Quand votre second déménage {#when-your-first-mate-moves}

Quand votre second déménage sur un autre ordinateur, vos secrets partent avec lui.
Appuyez sur **Déplacer maintenant** et confirmez une fois sur l’ordinateur qu’il quitte : sur un Mac avec Touch ID ou votre mot de passe, sous Linux avec votre mot de passe, et sous Windows avec Windows Hello ou votre mot de passe Windows.
Ils passent scellés pour que seul le nouvel ordinateur puisse les ouvrir, et rien n’est demandé là-bas.
Si le trousseau de cet ordinateur est verrouillé quand votre second y démarre, une carte là-bas vous demande de le déverrouiller et d’appuyer sur **Réessayer**.
Vos appareils qui approuvent suivent aussi, et un Mac que votre second quitte en devient un.
Les décisions enregistrées repartent de zéro sur le nouvel ordinateur.
Si vous ne confirmez pas, votre second reste où il est.
Un ordinateur plus ancien, ou qui ne peut pas les garder, n’en reçoit aucun : vos secrets restent alors sur l’ordinateur que votre second quitte, et vous les ajoutez de nouveau sur le nouveau.

Un ordinateur qui [garde une copie de votre second](/fr/your-other-computers/#keep-a-copy-on-another-computer) peut aussi garder vos secrets.
Choisissez **Y garder les Secrets** dans sa liste **Prêt à prendre le relais** dans Réglages → **Appareils**, puis confirmez sur cet ordinateur lui-même.
Si votre second déménage ensuite là-bas, ou [démarre depuis cette copie](/fr/your-other-computers/#take-over), il emporte les valeurs.
Si cet ordinateur garde déjà ses propres secrets, une carte sur place demande quel ensemble utiliser.
Il n’emporte ni les décisions enregistrées ni les appareils qui approuvent, donc chaque utilisation vous redemande et chaque téléphone est configuré de nouveau.

Voir aussi [Vos autres ordinateurs](/fr/your-other-computers/#move-your-first-mate) et [Ce qui quitte votre ordinateur](/fr/what-leaves-your-computer/#secrets).
