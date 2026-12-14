---
source:
  start:
    "363a59988a0fbe60"
  "#where-runbooks-live":
    "aa84e75e33b67321"
  "#turn-a-runbook-on-or-off":
    "4a743c64bda75e82"
  "#the-built-in-runbooks":
    "c2a98d4013104fb3"
  "#read-a-runbook":
    "24bd42779c54ae45"
  "#make-your-own":
    "e8f69a71c316a9d6"
  "#make-a-built-in-runbook-yours":
    "33383ed4e56637b8"
  "#add-a-runbook-someone-shared":
    "6959af2be494a9d1"
  "#from-another-computer":
    "3dcf50c7e7a414fe"
  "#use-the-keyboard":
    "5a468dbc69944e02"
title: Procédures
description: Les consignes écrites que suivent votre second et votre équipage pour certains types de travail, et comment les activer ou les désactiver, les lire, créer les vôtres ou en ajouter.
---

Une procédure est une consigne écrite que suivent votre second et votre équipage pour un type de travail, comme planifier une modification, donner une leçon ou nommer les commits.
Elle contient des mots, des exemples et des images, et n’exécute rien sur votre ordinateur.
Infinitary est fourni avec ses propres procédures, et vous pouvez en créer ou en ajouter d’autres.

<img class="picture-dark" src="/pictures/runbooks-dark.webp" alt="Réglages, section Procédures : la liste Intégrées avec Flux de travail courants, Jugement de livraison, Règles de test, Niveaux de soin, Nommage des commits et des demandes de tirage, Programmes et Projets de loisir, chacune avec une courte description, un bouton Voir et un interrupteur activé." width="1168" height="618" />
<img class="picture-light" src="/pictures/runbooks-light.webp" alt="Réglages, section Procédures : la liste Intégrées avec Flux de travail courants, Jugement de livraison, Règles de test, Niveaux de soin, Nommage des commits et des demandes de tirage, Programmes et Projets de loisir, chacune avec une courte description, un bouton Voir et un interrupteur activé." width="1168" height="618" />

## Où se trouvent les procédures {#where-runbooks-live}

Ouvrez les **Réglages**, puis **Procédures**.
Vous pouvez aussi chercher **Ouvrir Procédures** dans la recherche de commandes.

La section comporte trois groupes :

- **Intégrées** liste les procédures fournies avec Infinitary.
- **Les vôtres** liste les procédures que vous avez ajoutées ou créées avec votre second.
- **Créer les vôtres** contient **Votre dossier de procédures** et des exemples de ce que vous pouvez demander.

Chaque ligne affiche le nom d’une procédure, son rôle et son interrupteur.

## Activer ou désactiver une procédure {#turn-a-runbook-on-or-off}

Utilisez l’interrupteur d’une procédure pour l’activer ou la désactiver.
Vous pouvez aussi le demander à votre second, par exemple « désactive Leçons ».

Votre second suit le changement une fois qu’il a fini ce qu’il fait, tout comme chaque équipier qui démarre ensuite.
Un équipier déjà au travail garde les consignes avec lesquelles il a commencé.

Une procédure désactivée ne guide personne, mais elle reste dans la liste, pour que vous puissiez la réactiver.

## Les procédures intégrées {#the-built-in-runbooks}

La plupart des procédures intégrées sont activées au départ.
Six restent désactivées jusqu’à ce que vous les activiez : **Demandes de tirage groupées**, **Commentaires de demande de tirage**, **Battement de cœur**, **Nettoyage de l’ordinateur**, **Architecture avancée** et **Vérification formelle**.
**Nettoyage de l’ordinateur** n’est désactivée au départ que sur une nouvelle installation : si vous utilisiez déjà Infinitary, elle garde le réglage que vous aviez.

- **Flux de travail courants** : la façon dont votre second aborde la planification, la construction, les corrections et les recherches.
- **Jugement de livraison** : la façon dont les équipiers jugent les vérifications, les réparations et le moment où une modification est prête à fusionner, pour le travail qui passe par une demande de tirage.
- **Règles de test** : ce qu’il faut tester quand un équipier planifie ou modifie un projet.
- **Niveaux de soin** : ce que chaque niveau demande à une modification : **Rapide**, **Par défaut** et **Minutieux**.
  Voir [Soin](/fr/tasks-and-crewmates/#rigor).
- **Nommage des commits et des demandes de tirage** : la façon de nommer les commits, les demandes de tirage et les branches de travail.
  L’équipage suit en priorité les instructions du projet et les consignes permanentes applicables. La procédure fournit des valeurs par défaut ; les motifs des anciennes procédures ne bloquent aucun nom.
- **Programmes** : pour un travail qu’un script peut découper, un équipier écrit un court script qui crée chaque partie comme une tâche à part entière.
- **Projets de loisir** : la façon dont votre second configure de petits projets pour le plaisir ou un usage personnel.
  Voir [Ce que vous pouvez demander](/fr/what-you-can-ask-for/#a-small-project-for-fun).
- **Leçons** : des consignes et des éléments de carte pour apprendre un sujet sur plusieurs jours.
  Voir [Ce que vous pouvez demander](/fr/what-you-can-ask-for/#a-subject-learned-across-days).
- **Demandes de tirage groupées** : fusionne vos modifications approuvées ensemble en une seule demande de tirage groupée, pour que leurs vérifications ne s’exécutent qu’une fois.
  Activez-la pour choisir les demandes de tirage groupées pour un projet dans Réglages → **Projets**.
  Son panneau **Lots** peut démarrer, mettre en pause, reprendre et arrêter les lots d’un projet.
  Voir [Projets](/fr/projects/#how-changes-reach-your-project).
- **Commentaires de demande de tirage** : un équipier répond aux commentaires sur sa demande de tirage jusqu’à sa fusion.
  Il fait seul les corrections claires, et vous soumet les moins claires sous forme de choix.
- **Éléments de travail externes** : quand un travail répond à un ticket, une issue ou une demande gardée hors d’Infinitary, une tâche dédiée répond à cet élément et le ferme une fois le travail livré.
  Chaque réponse ou fermeture attend votre clic, sauf si vous l’avez autorisée.
  Elle fixe aussi ce qu’un équipier qui lit un ticket peut proposer et les choix que vous donne sa carte, comme **Accueillir une demande de tirage** sur une idée : rien n’est classé, et l’équipier demande à répondre, à la manière du projet, qu’une demande de tirage est la bienvenue.
  Voir [Une étape qui attend du travail](/fr/tasks-and-crewmates/#a-step-that-waits-on-work).
- **Battement de cœur** : quand un travail se met à attendre sans que rien ne le signale, ou après un long calme, votre second passe en revue le travail en attente, le fait avancer ou vous pose la question une fois.
  Elle apporte une automatisation que vous pouvez mettre en pause dans Réglages → **Automatisation**, et désactiver la procédure la retire.
- **Nettoyage de l’ordinateur** : un examen qui ne fait que lire, après votre accord, et une carte pour choisir quels restes arrêter.
  Voir [Ce que vous pouvez demander](/fr/what-you-can-ask-for/#a-look-at-a-computer-under-strain).
  Tant qu’il est activé, Infinitary surveille aussi le service de suivi des fichiers de macOS sur chaque Mac et affiche une carte quand il utilise trop de mémoire, qui propose **Redémarrer et garder sous contrôle** ; tant qu’il est désactivé, Infinitary ne vérifie pas du tout ce service.
  Le désactiver affiche une carte qui propose de retirer le redémarrage automatique de chaque Mac où il est activé.
- **Importer des secrets** : la façon dont un équipier déplace des secrets d’un autre outil vers **Secrets** sans qu’aucun agent ne voie une valeur.
  Un équipier ne la lit que pendant un tel déplacement.
  Voir [Secrets](/fr/secrets/).
- **Migrer depuis kunchenguid/firstmate** : comment votre second et un équipier migrent les projets, le travail en attente, les préférences permanentes et les fichiers de secrets depuis un dossier `kunchenguid/firstmate` vers Infinitary sans modifier ce dossier.
  Voir [Migrer depuis kunchenguid/firstmate](/fr/from-firstmate/).
- **Avis** : tapez `/feedback` et quelques mots dans n’importe quelle zone de message, et un équipier rédige un ticket pour le créateur d’Infinitary, que vous lisez et publiez vous-même.
  Il contient des faits sur l’app et votre système, jamais vos noms, chemins ou projets.
- **Architecture avancée** : cartographie les parties d’un projet et leurs liens, et montre ce qu’une modification déplace sur cette carte.
  C’est une expérimentation.
- **Vérification formelle** : quand une modification crée ou change une règle qui doit tenir dans tous les cas, comme qui peut faire quoi ou dans quel ordre les choses peuvent arriver, un membre d’équipage vérifie cette règle sur le vrai code de votre projet, avec la méthode la plus forte qui convient : une preuve, une vérification de chaque ordre d’événements ou de chaque cas jusqu’à une limite, ou sinon à travers de nombreux cas générés, et sa carte de fusion nomme la règle, la manière dont elle a été vérifiée et ce qui reste non vérifié.
  La carte les montre dans un bloc intitulé en anglais Formal verification qui liste chaque règle sur une ligne menée, en anglais, par la façon dont elle a été vérifiée, par exemple Property test · 2,000 cases tried, et n’écrit Proof que pour une vraie preuve ; appuyer sur une ligne montre ce que la vérification a trouvé, chaque point non vérifié a sa propre ligne Not checked, et le pied de la carte compte les règles vérifiées.
  Une modification sans règle de ce genre ne coûte qu’une ligne dans son rapport.
  C’est une expérimentation.

Infinitary ne vous laisse pas désactiver **Demandes de tirage groupées** tant qu’un projet utilise les demandes de tirage groupées, et nomme ce projet.

## Lire une procédure {#read-a-runbook}

Appuyez sur **Voir** à côté d’une procédure intégrée.
Cela ouvre une copie en lecture seule du dossier de la procédure sur votre ordinateur.
Pour changer le fonctionnement d’une procédure intégrée, demandez à votre second d’en faire la vôtre, comme ci-dessous.

## Créer les vôtres {#make-your-own}

Demandez-le à votre second, avec vos propres mots.
**Créer les vôtres**, dans les Réglages, donne des exemples, comme :

- « Donne à chaque équipier une compétence pour rédiger les notes de version avec des mots simples. »
- « Crée une procédure qui dit au second que je préfère les réponses courtes. »

Un équipier écrit la nouvelle procédure dans **Votre dossier de procédures**.
Elle est listée sous **Les vôtres** et activée aussitôt, sauf si vous avez demandé qu’elle démarre désactivée.

**Ouvrir le dossier** ouvre **Votre dossier de procédures** sur votre ordinateur.
Une modification d’une procédure dans ce dossier atteint votre second et votre équipage de la même façon qu’un interrupteur.

Une procédure peut aussi ajouter sa propre section aux cartes de fusion.
Elle garde dans son propre dossier un schéma de ce que donne le membre d’équipage, et un modèle pour la carte et un autre pour la pull request.
Demandez-en une à votre second, par exemple : « Crée une procédure qui ajoute une section Lecteur d’écran aux cartes de fusion, listant chaque page lue à voix haute. »
La carte de fusion suivante affiche la section, sans mise à jour d’Infinitary.
Une procédure peut redessiner de la même façon le tableau Live validation de la carte de fusion, par exemple : « Crée une procédure qui affiche Live validation en une ligne par scénario. »
Infinitary le remplit à partir de son propre relevé de ce qui a été vérifié en direct, si bien que le membre d’équipage ne l’écrit jamais.
Elle peut aussi redessiner la liste des vérifications sous Checked et le volet How it was checked, par exemple : « Crée une procédure qui affiche les vérifications sous forme de tableau. »
L’équipier écrit toujours les vérifications qu’il a faites, et Infinitary les dessine avec les modèles de la procédure.

## Faire d’une procédure intégrée la vôtre {#make-a-built-in-runbook-yours}

Demandez à votre second de copier une procédure intégrée, par exemple « Copie Flux de travail courants et fais-la toujours planifier avant de construire. »

1. Votre second copie toute la procédure dans **Votre dossier de procédures**, sous un nouveau nom.
2. La copie est listée sous **Les vôtres** et démarre désactivée, donc rien ne change encore.
3. Modifiez la copie vous-même, ou demandez à votre second de la modifier.
4. Activez la copie.
   La procédure intégrée se désactive au même moment.

La procédure intégrée reste telle qu’elle était.
Pour revenir en arrière, désactivez votre copie et activez la procédure intégrée.

## Ajouter une procédure que quelqu’un a partagée {#add-a-runbook-someone-shared}

Demandez à votre second d’ajouter une procédure depuis une adresse web ou un dossier, par exemple « Ajoute la procédure à l’adresse web ou dans le dossier que quelqu’un a partagé. »

Rien n’est ajouté tant que vous n’avez pas répondu à sa carte, intitulée du nom de la procédure, comme « Ajouter Notes de version ? ».
La carte indique d’où vient la procédure, qui l’a créée, ce à quoi elle accède et toute procédure intégrée qu’elle désactive.

- **L’ajouter** ajoute la procédure et l’active.
- **Ne pas l’ajouter** la refuse et supprime ce qui a été récupéré.

Une carte que vous mettez de côté garde l’offre en attente.
Une mise à jour d’une procédure ajoutée vous demande de nouveau sur le même type de carte.

Pour retirer une procédure ajoutée, demandez à votre second de la retirer en la nommant.
Une procédure intégrée qu’elle a désactivée reste désactivée jusqu’à ce que vous la réactiviez.

Une procédure de **Les vôtres** qu’Infinitary ne peut pas lire en indique la raison, sans interrupteur, et ne guide personne tant qu’elle n’est pas corrigée.

## Depuis un autre ordinateur {#from-another-computer}

Sur un ordinateur qui pilote votre second depuis ailleurs, les interrupteurs changent les procédures là où vit votre second.
**Voir** et **Ouvrir le dossier** ne fonctionnent que sur cet ordinateur, et la ligne du dossier le nomme.
Voir [Vos autres ordinateurs](/fr/your-other-computers/).

## Utiliser le clavier {#use-the-keyboard}

Tab atteint chaque bouton **Voir** et chaque interrupteur.
La recherche de commandes propose **Ouvrir Procédures** et **Ouvrir votre dossier de procédures**, et vous pouvez attribuer une touche à l’une ou l’autre dans Réglages → **Clavier**.
Voir [Clavier](/fr/keyboard/).
