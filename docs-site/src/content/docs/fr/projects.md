---
source:
  start:
    "ffd055e0083c7e6c"
  "#add-a-project":
    "090669ea089c0625"
  "#your-github-gitlab-or-bitbucket-sign-in":
    "aa29f8ec21026628"
  "#several-repositories-in-one-project":
    "32a59e372a5d527f"
  "#move-a-repository-to-another-project":
    "c8f36ce7b626de8d"
  "#tags":
    "6943174dfe3fb49d"
  "#working-copies":
    "d41ec02a271c0d74"
  "#focus-on-one-project":
    "063e21dd28f4633a"
  "#how-changes-reach-your-project":
    "5d43118fa2735990"
  "#settings-from-a-projects-files":
    "0a8db2ad1713381e"
  "#the-accounts-a-project-uses":
    "a5e960276b4c3c6e"
  "#remove-a-project":
    "075fb61057ceb150"
  "#next":
    "064e29330dd32907"
title: Projets
description: Comment ajouter un projet à Infinitary, y réunir plusieurs dépôts, lui donner des étiquettes, concentrer la fenêtre sur un seul projet, choisir comment ses changements sont fusionnés et le retirer.
---

Un projet est ce sur quoi travaille votre équipage : un dépôt, ou plusieurs qui vont ensemble, comme une app et son service.
Un dépôt est un dossier à vous, géré avec git.
Chaque tâche appartient à un projet, et chaque clé de tâche commence par la clé de son projet, comme `WEB-12`.
Vos projets sont listés dans **Réglages → Projets**, et appuyer sur la ligne d’un projet ouvre sa page.

## Ajouter un projet {#add-a-project}

Vous pouvez ajouter un projet de deux façons.

- **Demandez à votre second.**
  Dites sur quel projet travailler, par exemple « Cloner le projet à l’adresse » suivi de son lien, ou demandez un travail à lancer dans un nouveau projet.
  Lorsque votre demande nomme un travail à faire, la carte de configuration met ce travail en tête, replie les réglages suggérés sur une ligne et démarre lorsque vous appuyez sur **Démarrer**.
  Lorsqu’il n’y a pas encore de travail à lancer, la carte nomme le projet et ses réglages, et rien n’est ajouté tant que vous n’appuyez pas sur **Ajouter un projet**.
- **Ajoutez-le vous-même.**
  Ouvrez **Réglages → Projets** et utilisez la ligne **Ajouter un projet** au pied de la liste.

La ligne **Ajouter un projet** a quatre boutons :

1. **Dossier sur cet ordinateur** ajoute un dossier que vous avez déjà.
   Si le dossier n’utilise pas encore git, Infinitary y initialise git avec un premier commit vide.
2. **Dépôt GitHub**, **Dépôt GitLab** ou **Dépôt Bitbucket** clone un projet depuis l’endroit où il est hébergé.
   Choisissez-le dans **Vos dépôts GitHub**, utilisez **Trouver un dépôt** pour chercher, ou collez son lien.
   Avec beaucoup de dépôts, certains peuvent ne pas avoir été vérifiés, et la liste le signale ; collez un lien pour en ajouter un qui manque.
3. **Nouveau projet** démarre un projet vide avec le nom que vous tapez.
4. **Migrer une configuration kunchenguid/firstmate** ouvre le sélecteur de dossier sur l’ordinateur de votre second et prépare la demande de migration avec le chemin de ce dossier dans la zone de message sans l’envoyer (ou prépare seulement le texte depuis un autre ordinateur) ; voir [Migrer depuis kunchenguid/firstmate](/fr/from-firstmate/).

Un projet cloné ou nouveau va dans votre dossier de projets.
La ligne **Les nouveaux projets vont dans** affiche ce dossier, et **Choisir un dossier** le change.
Les projets déjà ajoutés ne bougent jamais quand vous le changez.

**Clé des tâches** est facultative.
Tapez jusqu’à quatre lettres ou chiffres, et les tâches du prochain projet sont numérotées avec.
Laissez-la vide, et Infinitary fabrique une clé à partir du nom du projet.

Pour un projet chez un autre hébergeur, demandez à votre second.

Si des comptes sont limités à certains projets, **Ajouter un projet** les affiche avec des cases non cochées. Cochez uniquement ceux que le nouveau projet pourra utiliser. Les comptes réglés sur **Tous les projets** l’incluent déjà.

## Votre connexion GitHub, GitLab ou Bitbucket {#your-github-gitlab-or-bitbucket-sign-in}

Pour cloner un projet et proposer ses changements, Infinitary utilise votre connexion à GitHub, GitLab ou Bitbucket.

Si vous n’êtes pas connecté quand vous appuyez sur **Dépôt GitHub**, **Dépôt GitLab** ou **Dépôt Bitbucket**, la ligne affiche **Se connecter à GitHub**, **Se connecter à GitLab** ou **Se connecter à Bitbucket** au lieu de vos projets.
Ce bouton ouvre **Réglages → Intégrations**, où se trouvent vos connexions ; voir [Intégrations](/fr/integrations/).
Pour GitHub, vous saisissez un code sur la page de GitHub dans votre navigateur.
Pour GitLab, vous pouvez vous connecter dans votre navigateur ou coller une clé, sur gitlab.com ou sur votre propre serveur GitLab.
Pour Bitbucket, vous créez un jeton d’API sur votre compte Atlassian et vous le collez, pour les projets sur bitbucket.org.
Le formulaire de clé nomme les autorisations à cocher sur la page d’Atlassian.
Pour votre propre serveur Bitbucket Data Center, en version 8.19 ou plus récente, vous saisissez son adresse et collez un jeton d’accès HTTP avec les autorisations Project read et Repository write.
Les changements d’un projet Data Center sont proposés en demandes de tirage, et la fusion ne se fait qu’à la version que vous avez approuvée : si quelqu’un pousse entre-temps, rien n’est fusionné et la tâche le signale.
Un projet Data Center peut aussi choisir les demandes de tirage groupées, et votre équipage peut lire et écrire sur le serveur, contribuer par votre fork, et se réveiller sur les nouveaux commentaires de sa demande de tirage et sur une vérification échouée sur sa branche principale.
Un serveur Data Center ne conserve ni journaux de vérification, ni exécutions, ni fichiers de version qui lui soient propres : ses vérifications viennent d’un autre service, et chacune renvoie à l’endroit où se trouve son journal.
Vos projets Bitbucket sont listés à partir des espaces de travail dont vous faites partie ; s’il y en a beaucoup, certains peuvent ne pas avoir été vérifiés, et la liste le signale.
Les changements d’un projet Bitbucket sont proposés en demandes de tirage, comme sur GitHub et GitLab ; un projet ajouté avant cela fonctionne de la même façon dès sa prochaine tâche.
La description d’une demande de tirage Bitbucket porte le récit sous forme de texte, et ses images restent sur la carte.
Un projet Bitbucket peut aussi choisir les demandes de tirage groupées, et ses fusions suivent les stratégies et la file de fusion de sa branche principale sur bitbucket.org.
Sur un projet Bitbucket, votre équipage peut aussi lire les pipelines du projet et le journal d’une étape, déposer un fichier de version dans ses Downloads et se réveiller à chaque nouveau commentaire sur sa demande de tirage, comme sur GitHub et GitLab ; Bitbucket ne propose pas de télécharger les artefacts d’un pipeline.
Votre connexion reste sur cet ordinateur.

Si une connexion cesse de fonctionner, une carte vous demande de vous reconnecter.
Le travail qui en a besoin attend que vous le fassiez.

Dans **Réglages → Intégrations**, appuyez sur **Modifier** à côté de **Commits au nom de**, sous une connexion dans le groupe d’un ordinateur, pour choisir le nom et l’adresse e-mail des nouveaux commits des tâches sur cet ordinateur.
Choisissez **Utiliser les réglages de Git** pour conserver le comportement par défaut.
Votre connexion et les commits précédents ne changent pas.

## Plusieurs dépôts dans un même projet {#several-repositories-in-one-project}

Un projet commence avec un seul dépôt et peut en contenir d’autres.
Sa page les liste sous **Dépôts**, avec un onglet pour chacun.

Vous pouvez ajouter un dépôt à un projet de deux façons.

- **Demandez à votre second.**
  Dites quel projet le dépôt doit rejoindre.
  Votre second vous apporte une carte, et rien n’est ajouté tant que vous n’appuyez pas sur **Ajouter un dépôt** sur cette carte.
- **Ajoutez-le vous-même.**
  Appuyez sur **Ajouter un dépôt**, après le dernier onglet, et choisissez un dossier, un dépôt à cloner ou **Nouveau dépôt**, comme pour un projet.

Les tâches du dépôt prennent la clé des tâches du projet.
Chaque tâche se déroule dans un seul dépôt, et l’onglet **Infos** de la tâche le nomme à côté du projet.
Chaque dépôt garde ses propres réglages, comme **Où vont les modifications**, **Demander avant de fusionner** et **Soin** : choisissez son onglet pour les changer.
Un projet à plusieurs dépôts porte son propre nom, que **Nom**, dans le cadre **Projet**, permet de changer.

## Déplacer un dépôt dans un autre projet {#move-a-repository-to-another-project}

Un dépôt peut être déplacé dans un autre projet, ou dans un projet à part.

- **Demandez à votre second.**
  Quand vous indiquez précisément le déplacement voulu, il a lieu aussitôt.
  Quand c’est votre second qui en propose un, une carte montre où va chaque dépôt et quelles tâches le suivent, et rien ne bouge tant que vous n’appuyez pas sur **Appliquer le déplacement**.
- **Déplacez-le vous-même.**
  Dans l’onglet du dépôt, choisissez un projet sur la ligne qui propose de déplacer ce dépôt dans un autre projet, appuyez sur **Déplacer**, puis appuyez de nouveau sur **Déplacer** pour confirmer.

Le dépôt garde son nom, son dossier et ses réglages.
Ses tâches le suivent, et chaque tâche garde sa clé.
Un projet qui se retrouve sans dépôt quitte la liste : les tâches qui lui restent, ses étiquettes et ses automatisations rejoignent l’autre projet, et sa clé ne sert plus jamais.
Pour réunir deux projets, déplacez les dépôts de l’un dans l’autre.

## Étiquettes {#tags}

Chaque projet garde sa propre liste d’étiquettes, comme bogue, fonctionnalité ou idée.
Une étiquette a un nom et une description qui dit quelles tâches y entrent.
Les étiquettes vous aident à retrouver et à grouper des tâches, et rien d’autre dans Infinitary n’en tient compte.

La page d’un projet liste ses étiquettes sous **Étiquettes**, chacune avec le nombre de tâches qui la portent.

- **Suggérer des étiquettes**, affiché tant qu’un projet n’a pas d’étiquette, demande à votre second de lire les tâches du projet et de répondre par une carte d’étiquettes suggérées, que vous modifiez en répondant.
- **Ajouter une étiquette** demande le nom de l’étiquette et quelles tâches y entrent.
- **Modifier** change le nom ou la description d’une étiquette.
  Une étiquette renommée reste sur les tâches qui la portent.
- **Retirer** enlève l’étiquette de toutes les tâches qui la portent, après une question qui dit combien il y en a.

Vous pouvez aussi demander à votre second d’ajouter, de modifier ou de retirer les étiquettes d’un projet.
Une tâche qui passe dans un autre projet perd ses étiquettes, sauf si son projet tout entier a rejoint l’autre.
Pour étiqueter une tâche et retrouver des tâches par étiquette, voir [Tâches et équipiers](/fr/tasks-and-crewmates/#tags).

## Copies de travail {#working-copies}

Votre équipage ne travaille jamais directement dans le dossier de votre projet.
Chaque équipier travaille dans sa propre copie de travail de votre projet, sur sa propre branche.
Vos fichiers restent tels quels jusqu’à ce que vous fusionniez un changement.

## Se concentrer sur un projet {#focus-on-one-project}

À partir de deux projets, la barre du haut affiche une pastille de projet.
Appuyez dessus, ou appuyez sur ⇧⌘P (Ctrl+Shift+P sous Linux et Windows), pour ouvrir une rangée de vos projets.
Chaque pastille compte les tâches qui vous attendent, l'équipage qui travaille en ce moment et les tâches au repos sous En cours, comme une tâche qui attend ses vérifications.
Choisissez un projet pour y concentrer la fenêtre.

Tant qu’un projet a le focus :

- Le panneau Tâches et le tableau des tâches n’affichent que les tâches de ce projet.
- Activité n’affiche que les lignes sur ce projet, et les lignes qui ne concernent aucune tâche.
- Les cartes sur d’autres projets attendent que le focus change.
  Rien n’est fermé, et chaque projet envoie toujours des notifications.
- Les lignes au-dessus de la zone de message et [toute la conversation](/fr/the-first-mate/#the-whole-conversation) n’affichent que les messages et les cartes de ce projet, et ceux qui ne concernent aucun projet.
- Une courte ligne à côté de la pastille indique combien de tâches vous attendent ailleurs, comme « 2 en attente ailleurs ».
- Votre second connaît le focus à chaque message que vous envoyez.
  Sauf si vous nommez un autre projet, il place le nouveau travail dans ce projet, et ses réponses et ses actions sur de nombreuses tâches ne couvrent que ce projet et disent ce qu'elles ont laissé de côté.

Pour voir où tourne le travail d’un projet sans vous concentrer dessus, pointez un équipier au centre de la fenêtre, ou touchez-le sur votre téléphone.
Tant que son résumé est ouvert, chaque équipier d’un autre projet garde un quart de sa lumière, sur chaque ordinateur, et personne ne bouge.
Fermez le résumé et la lumière revient.

Chaque clé de tâche dans l’en-tête d’une carte, son texte, son titre et son fil, la page d’une tâche, le panneau Activité et les Réglages a une partie projet, comme `WEB` dans `WEB-12` : pointez-la pour voir les nombres et les dépôts de ce projet.

Appuyez sur le **×** à côté de la pastille (**Afficher tous les projets**), ou choisissez **Tous les projets** dans la rangée, pour tout revoir.
Infinitary se souvient de votre focus quand vous le redémarrez.

Sur votre iPhone ou iPad, touchez **Filtre** à droite de la barre du haut pour concentrer le téléphone sur un projet.
Le téléphone garde son propre focus pour chaque ordinateur, à part de celui de votre ordinateur.
Tant qu’il est actif, une ligne sous la barre du haut nomme le projet ; touchez son **×** pour revoir tous les projets.
Comme sur votre ordinateur, les cartes sur d’autres projets attendent hors de **Accueil** jusqu’à ce que vous choisissiez leur projet ou **Tous les projets** ; touchez la notification d’une carte pour la voir quand même.

## Comment les changements arrivent dans votre projet {#how-changes-reach-your-project}

Ouvrez un projet dans **Réglages → Projets** pour choisir comment son travail terminé est fusionné.

**Branche de travail** nomme la branche d'où le nouveau travail part, avec laquelle il est mis à jour, et vers laquelle il est proposé.
Le dossier du projet est mis à jour sur cette branche après une fusion.
Un ordinateur jumelé est invité à se mettre à jour avant que le nouveau travail de ce projet n'y commence.
Laissez-la vide pour utiliser la branche par défaut du projet.
Un nom qui n'est pas une branche là où le projet vit est refusé, et le travail ne part pas d'une autre branche.
Une demande de fusion que vous visez vers une autre branche y reste visée.
Quand vous nommez une branche pour un seul travail, cette tâche part de cette branche et sa modification y va.
Cette modification ouvre sa propre demande de fusion et est fusionnée seule quand vous l'approuvez, même quand le projet fusionne par lots.
Les détails de la tâche et sa carte de fusion nomment cette branche.
**Où vont les modifications** propose :

- **demandes de tirage** : chaque changement est proposé en demande de tirage sur GitHub, GitLab ou Bitbucket.
- **demandes de tirage groupées** : vos changements approuvés sont réunis en une seule demande de tirage groupée, un commit pour chaque changement, et fusionnés une fois ses vérifications réussies.
- **fusion locale** : le changement est fusionné dans le projet sur cet ordinateur, sans demande de tirage.

Un projet qui n’existe que sur cet ordinateur ne propose que **fusion locale**.

Quand un changement est prêt, son équipier vous apporte une carte de fusion.
Le bouton de la carte dit ce qu’il fait, comme **Fusionner la demande de tirage**, **Fusionner la branche** ou **Fusionner dans le prochain lot**.
Si les vérifications sont encore en cours, le bouton indique **Fusionner une fois les vérifications réussies**, et Infinitary fusionne dès qu’elles réussissent.

Sur un projet en demandes de tirage groupées, le panneau **Lots** vous laisse gérer ses lots à la main, et votre second fait de même quand vous le lui demandez.
**Démarrer maintenant** lance le lot en attente avant la fin de l’attente entre les lots.
**Mettre en pause** retient les nouveaux lots, même au-delà de cette attente et après un redémarrage, jusqu’à ce que vous appuyiez sur **Reprendre**.
Ces boutons fonctionnent de la même façon dans la fenêtre d’Infinitary sur un autre ordinateur qui contrôle votre second.
**Arrêter** ferme le lot en cours de vérification après vous l’avoir demandé : ses modifications reviennent en tête de file, gardent leur approbation et attendent en pause jusqu’à ce que vous les lanciez.
Ses vérifications encore en cours là où se trouve le projet sont annulées, sauf sur Bitbucket Data Center, dont les vérifications sont lancées par un autre service.
**Réessayer** apparaît en premier sur un lot retenu lorsqu’un réglage bloque la fusion, qu’aucune réparation n’y travaille ou que rien ne le fait avancer (sa réparation s’est arrêtée, aucune vérification ne tourne et aucune correction n’est en route) ; il recombine le lot et relance toutes les vérifications.
Quand rien ne fait avancer un lot retenu, votre second l’apprend une fois et le relance : il relance la réparation, réessaie le lot ou vous dit ce qui le bloque.
Un lot attend les vérifications que lance sa propre demande de tirage, même quand la branche de chacune de ses modifications n’en a lancé aucune.
Quand un lot attend deux heures sans qu’aucune vérification ne commence, votre second l’apprend une fois et propose une issue, comme désactiver **Exiger les vérifications des demandes de tirage** pour un projet dont les demandes de tirage ne lancent aucune vérification.
Pendant qu’une réparation travaille ou qu’un correctif attend votre approbation, le panneau **Lots** affiche seulement l’état (avec **Examiner le correctif** ou **Ouvrir sa carte** quand une carte vous attend), et les actions manuelles restent dans **Réglages → Projets** sous **Intervenir vous-même**.
Le panneau dit ce qui se passe, comme **en réparation depuis 14 min** ou **vous attend depuis 14 min**, qui a la prochaine étape et la dernière ligne du compte rendu de la réparation, et n’affiche sa barre de vérifications que pendant que des vérifications tournent.
Sous les modifications en attente, une ligne compte combien sont prêtes pour le prochain lot, en reconstruction, en attente d’une réparation, en attente d’une autre modification sur laquelle elles sont construites (nommée par sa clé) ou pas encore vérifiées, et nomme le correctif d’un lot retenu qui y attend, de sorte que les nombres font le total des modifications en attente.
Pendant que les vérifications d’un lot retenu tournent à nouveau avec son correctif, cette ligne compte les modifications en attente sur la version de cette exécution, marquée **sur exécution anticipée**, et ne demande à aucune modification de se reconstruire avant que cette exécution devienne la version du lot ; sans une telle exécution, elle dit combien attendent la réparation du lot.
Sa carte de détails, depuis le bouton d’en-tête du panneau ou la ligne d’un lot, qui l’ouvre sur ce lot, liste chaque vérification échouée, le correctif et les modifications du lot, et comment chaque modification en attente s’accorde avec le prochain lot, y compris lorsqu’elle est vérifiée sur l’instantané d’un lot retenu sans mêler le travail en attente à sa réparation.

Quand les vérifications de votre projet réécrivent ses fichiers générés sur un lot (les fichiers que son `.gitattributes` marque `linguist-generated`), un changement qui n'entre en conflit avec le lot que dans de tels fichiers y entre quand même.
Ces fichiers gardent la copie du lot, le lot les réécrit, et la description de la demande de tirage groupée les nomme.

**Demander avant de fusionner** décide qui fusionne.
Il est activé pour un nouveau projet, si bien que le travail terminé attend votre feu vert.
Désactivez-le, et le travail qui réussit les vérifications peut fusionner sans vous demander.

**Les fusions demandent une revue** s’active d’elle-même quand les règles du projet, ou sa première demande de tirage, montrent qu’une fusion attend la revue d’une personne, et vous pouvez aussi l’activer ou la désactiver vous-même.
Tant qu’elle est activée, chaque demande de tirage s’ouvre en brouillon, et **Envoyer en revue** sur sa carte la marque comme prête pour la revue.
Si l’hébergeur du projet refuse les brouillons, la demande de tirage ne s’ouvre pas tant que vous ne désactivez pas cette option.

**Cartes de décision** décide qui répond aux cartes de décision d’un équipier dans ce dépôt.
**Me demander**, le réglage par défaut, vous attend sur chaque carte.
**Proposer les choix par défaut** vous attend toujours, avec les réponses recommandées de chaque carte déjà cochées : un clic sur son option proposée les accepte.
**Décider automatiquement** prend aussitôt l’option proposée et les réponses recommandées de chaque carte, et une note montre ce qui a été décidé ; répondez dessous pour changer de cap.
La fusion, les secrets, les dépenses, les connexions et les autres consentements vous sont toujours demandés.
Pour le régler sur une seule tâche, demandez à votre second.

**Soin** règle le degré de vérification du travail : **Rapide**, **Par défaut** ou **Minutieux**.
La description d’une demande de tirage contient l’histoire du changement, sans lignes cachées.
Sur GitHub, un changement **Minutieux** la termine par une fiche de revue, masquée sur la page, seulement quand les vérifications du projet en lisent une.

**Signaler l’aide de l’IA** est activé pour un projet dont les changements passent par des demandes de tirage.
Quand un équipier relit la demande de tirage d’une autre personne, le commentaire qu’il publie commence par une ligne qui dit qu’un équipier d’Infinitary l’a écrit.
Modifiez la ligne et appuyez sur **Enregistrer**, ou désactivez l’interrupteur pour ne pas l’ajouter.

## Réglages depuis les fichiers d’un projet {#settings-from-a-projects-files}

Un dépôt peut définir son propre **Périmètre**, son **Soin**, **Exiger les vérifications des demandes de tirage** et sa **Branche de travail** dans `.infinitary/settings.json` sur sa branche par défaut.

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

`rigor` vaut `quick`, `standard` ou `reviewed`, pour **Rapide**, **Par défaut** ou **Minutieux**.
`workingBranch` nomme la branche où va le nouveau travail, comme le fait **Branche de travail**, tandis que le fichier lui-même reste lu sur la branche par défaut.

- Un réglage que le fichier nomme apparaît sur la page du projet dans **Réglages → Projets** avec le fichier et la version dont il vient, et ne change que dans le fichier.
- Un réglage que le fichier omet reste modifiable dans les Réglages, et retirer un réglage du fichier rend la valeur que les Réglages ont gardée.
- Dans un projet de plusieurs dépôts, chaque fichier ne règle que son propre dépôt.
- Une modification que tu as fusionnée toi-même s’applique dès qu’elle est sur la branche par défaut.
  Si elle y arrive depuis la branche de travail en un seul commit écrasé, elle attend **Appliquer** à la place.
  Toute autre modification attend sur la page du dépôt avec **Avant**, **Après** et **Appliquer**.
- Les étiquettes, **Où vont les modifications**, **Demander avant de fusionner**, **Cartes de décision** et la limite de coût restent dans les Réglages.

## Les comptes d’un projet {#the-accounts-a-project-uses}

Dès qu’un compte est limité avec **Utiliser pour**, la page d’un projet dans **Réglages → Projets** affiche une ligne **Comptes** : les comptes sur lesquels son travail peut tourner, sur cet ordinateur et sur vos autres ordinateurs.
Pour la modifier, ouvrez le menu du compte dans **Réglages → Intelligence** et choisissez **Utiliser pour** ; voir [Choisir ce que fait chaque compte](/fr/subscriptions-and-quota/#choose-which-account-does-what).
Si aucun compte ne peut faire tourner le projet, son travail attend qu’un compte le puisse.

## Retirer un projet {#remove-a-project}

1. Ouvrez le projet dans **Réglages → Projets**.
2. Appuyez sur **Retirer** sur sa dernière ligne.
3. Appuyez de nouveau sur **Retirer** pour confirmer.

Retirer un projet l’enlève de la liste.
Son dossier et ses tâches terminées restent.
Si vous l’ajoutez de nouveau, Infinitary utilise le dossier qu’il a laissé dans votre dossier de projets au lieu de cloner une deuxième copie, et le projet repart avec les réglages par défaut.
Si le projet a encore des tâches, Infinitary les nomme, et vous les terminez ou les écartez d’abord.

Dans un projet à plusieurs dépôts, **Retirer** enlève le dépôt dont l’onglet est choisi, et le projet garde les autres.

## Pour la suite {#next}

- [Tâches et équipiers](/fr/tasks-and-crewmates/)
- [Cartes et décisions](/fr/cards-and-decisions/)
