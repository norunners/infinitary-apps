---
source:
  start:
    "d12644a3b9a4eb38"
  "#add-a-subscription":
    "94df10e72b4de4bf"
  "#name-your-accounts":
    "3efac4dd913976b8"
  "#more-than-one-claude-subscription":
    "4d8701f23ec98b6f"
  "#your-google-ai-plan-through-antigravity":
    "477c93a7179ac950"
  "#read-your-plans-allowance":
    "1ec09ec4907e7315"
  "#claude-code-access-through-a-hub":
    "d07234a332419e52"
  "#amazon-bedrock-through-your-organization":
    "7018e53e6dc805ec"
  "#choose-which-account-does-what":
    "6a1e6a723f6a7bfc"
  "#new-models":
    "b1f2cf4c64080fe7"
  "#when-an-allowance-runs-out":
    "16dffff33b0481de"
  "#saved-codex-resets":
    "3df18a1eafaf612a"
  "#sign-in-again":
    "8db1c0aa66b73938"
  "#custom-api":
    "2e1518e1d11daa32"
  "#your-organizations-certificates":
    "59b035e615342af2"
  "#reasoning-on-your-own-server":
    "84555c2cd7666ab4"
  "#a-custom-apis-allowance":
    "cb66cde74bd78cbc"
  "#a-spending-budget":
    "36b179f2be217c30"
  "#connections-from-a-file":
    "db93c0184ee2b71b"
  "#on-your-other-computers":
    "4687a2d45ad0cb59"
  "#usage":
    "b5ee4ecde9b11381"
  "#web-search":
    "10c7499e6c2c21a0"
  "#image-generation":
    "c71828a1d99f3fb1"
  "#long-conversations":
    "f756a03c1df3f4c5"
title: Abonnements et allocation
description: Comment ajouter vos abonnements d’IA, voir ce qui reste de l’allocation de votre forfait, et ce que fait votre équipage quand elle est épuisée.
---

Votre second et votre équipage travaillent avec les abonnements d’IA que vous avez déjà.
Vous les gérez dans les Réglages, sous **Intelligence**, dans la liste **Abonnements d’IA**.

## Ajouter un abonnement {#add-a-subscription}

1. Ouvrez les Réglages et choisissez **Intelligence**.
2. Au bas de **Abonnements d’IA**, sous **Ajouter un compte**, choisissez votre fournisseur : Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter ou Amazon Bedrock.
3. Connectez-vous de la façon que demande le fournisseur.
   Certains ouvrent votre navigateur, d’autres affichent un code à saisir sur leur site, et d’autres demandent une clé que vous collez.
4. Une fois la connexion terminée, le nouveau compte apparaît dans la liste.

Vous pouvez ajouter plusieurs comptes du même fournisseur.
Son bouton indique alors par exemple **Ajouter un autre compte Codex**.

Lorsque vous ajoutez un autre compte en vous connectant ici, sa nouvelle ligne vous demande une seule fois où l’utiliser. Gardez **Tous les projets** ou choisissez **Projets sélectionnés** et cochez les projets voulus.

## Nommer vos comptes {#name-your-accounts}

Chaque compte a un libellé, pour distinguer un compte personnel d’un compte professionnel.
Quand la connexion ne nomme pas le compte, un champ s’ouvre pour que vous en tapiez un.
Pour le changer plus tard, ouvrez le menu du compte et choisissez **Renommer**.

Un compte Claude est différent.
Chacun se connecte avec la connexion de Claude Code dans votre navigateur, dans un dossier Claude Code à lui dans votre dossier de départ, à côté de celui de Claude Code, vous pouvez donc en ajouter plusieurs.
Sa ligne affiche la personne connectée et son forfait, et il n’a pas de **Renommer**.
Sa ligne indique aussi quelle connexion il utilise : une connexion pour Infinitary uniquement, ou la connexion Claude de votre terminal.
Les limites d’un abonnement supposent un usage ordinaire par une seule personne.
Chacun doit être votre propre abonnement Claude, et le même compte Claude ne peut pas être ajouté deux fois.
Un compte Claude ajouté avant cela continue d’utiliser la connexion Claude de votre Terminal jusqu’à ce qu’il se reconnecte ; une carte vous le demande, et la connexion de votre Terminal reste telle quelle.
Votre propre configuration de Claude Code, comme vos instructions, vos skills et vos plugins, vient toujours de votre dossier Claude Code.

Quand un compte Claude a épuisé son quota, ses tâches passent d’elles-mêmes, entre deux tours, au compte Claude qui a le plus de quota restant et que leur projet peut utiliser, et chaque conversation continue là.
Votre second fait de même, uniquement vers un compte réglé sur **Tous les projets**, et Activité le signale à chaque fois ; rien ne revient en arrière quand le premier compte est réinitialisé.
Lorsque vous déplacez votre second vers un autre fournisseur depuis une carte de pause, une carte propose de revenir dès que le compte d’origine peut à nouveau servir ; choisissez **Rester sur** pour garder le fournisseur actuel afin que les reprises suivantes ne reposent plus la question.
Si aucun compte que le projet peut utiliser n’a de quota, le travail attend la réinitialisation.
Quand votre second propose sur une carte de déplacer le travail Claude en attente vers un autre compte, la carte compte à part les tâches arrêtées jusqu’à la réinitialisation et les tâches inactives, qui partent avec le même clic.

## Plus d’un abonnement Claude {#more-than-one-claude-subscription}

Sur cet ordinateur, ajoutez un compte Claude pour chaque abonnement Claude que vous avez : chacun se connecte dans un dossier qui lui est propre, comme ci-dessus, pour que votre équipage puisse les utiliser côte à côte.

Un ordinateur qui exécute le travail pour vous garde ses comptes Claude de la même façon.
Sous cet ordinateur dans **Réglages → Intelligence**, appuyez sur **Claude** sous **Ajouter un compte**, ouvrez le lien, connectez-vous à Claude dans votre navigateur et collez dans la case le code que Claude affiche : il part une seule fois vers cet ordinateur.
Chaque compte garde sa connexion dans un dossier qui lui est propre sur cet ordinateur, si bien que la connexion Claude d’un terminal sur cet ordinateur reste telle quelle.
Pour y ajouter un autre abonnement Claude, appuyez sur **Ajouter un autre compte Claude** et connectez-vous de la même façon.
Le travail qui s’exécute sur cet ordinateur utilise ses propres comptes Claude : d’abord le compte réglé sur **Privilégier pour le travail de l’équipage**, puis celui qui a le plus d’allocation à dépenser.
Le travail là-bas n’utilise que les comptes de cet ordinateur dont le réglage **Utiliser pour** inclut son projet.
Quand un compte là-bas épuise son quota en cours de tâche, ses tâches passent d’elles-mêmes, entre deux tours, à un autre compte Claude de cet ordinateur qui a encore du quota et que leur projet peut utiliser, et le travail reste sur cet ordinateur.
**Déconnecter** déconnecte le dossier de ce compte sur cet ordinateur.

Un compte Claude connecté sur cet ordinateur avant cela garde la connexion du terminal, avec **connexion Claude de** et le nom de cet ordinateur sous son nom.
Votre second vous demande une fois sur une carte de le connecter à nouveau : appuyez sur **Se connecter**, ouvrez le lien et collez le code, et le compte passe dans un dossier qui lui est propre sur cet ordinateur.
La carte nomme l’organisation sous laquelle le compte s’est connecté la dernière fois, et redemande si une connexion laisse le compte sur la connexion du terminal.
Si vous mettez la carte de côté avant, le compte garde son propre bouton **Se connecter** sur sa ligne.
Voir [Un ordinateur qui exécute le travail](/fr/your-other-computers/#a-computer-that-runs-work).

Chaque compte Claude doit être votre propre abonnement.
Les conditions d’Anthropic n’autorisent pas le partage d’une connexion, et les limites de ses forfaits supposent un usage ordinaire et individuel.

## Votre forfait Google AI via Antigravity {#your-google-ai-plan-through-antigravity}

Antigravity ne fait tourner que vos équipiers, jamais votre second.
Infinitary exécute Antigravity CLI tel que Google le distribue et confie à chaque équipier une tâche entière, l’usage que permettent les conditions de Google et [la réponse de Google dans le suivi des tickets d’Antigravity CLI](https://github.com/google-antigravity/antigravity-cli/issues/2065).
Sa puce figure parmi les abonnements marqués **équipage seulement**, et votre second tourne sur un autre abonnement.
Si votre second était sur un modèle Antigravity, Infinitary le passe à son prochain démarrage au choix automatique parmi vos autres abonnements, et une carte nomme le nouveau modèle ; sans autre abonnement connecté, le premier écran vous demande d’en connecter un.

Si Antigravity CLI (`agy`) de Google est installé sur votre ordinateur, **Ajouter un compte** propose aussi **Antigravity**, pour que vos équipiers travaillent avec les modèles Gemini de votre forfait Google AI.
Infinitary lance Antigravity CLI, que Google installe à part de son app et de son IDE Antigravity.
Sans lui, la puce **Antigravity** est grisée avec **installez d’abord Antigravity CLI**, et le lien **Installer Antigravity CLI** à côté ouvre [la page d’installation de Google](https://antigravity.google/docs/getting-started/?tab=cli).
Sur un Mac doté de l’app ou de l’IDE Antigravity sans Antigravity CLI, la puce le dit quand vous vous y arrêtez.

Un ordinateur de travail jumelé peut aussi utiliser sa propre installation d’Antigravity et sa propre connexion Google.
Mettez les deux ordinateurs à jour, puis choisissez **Antigravity** dans les commandes d’ajout de compte de cet ordinateur.
Avant la connexion, Infinitary affiche ce que disent les conditions de Google : elles permettent à une autre app d’exécuter Antigravity sans modification, seuls vos équipiers tournent dessus, et si Google estime qu’un usage enfreint ses conditions, il peut suspendre votre accès à Antigravity, ce dont vous pouvez faire appel.
Quand le travail d’un équipier revient avec le refus d’un fournisseur, comme cette suspension, votre second déplace la tâche vers un autre fournisseur et retient ce compte, si bien qu’aucun nouveau travail de l’équipage n’y démarre et que celui qui y tourne déjà attend ; une carte cite les mots du fournisseur, et **Reprendre le travail de l’équipage là-bas** sur cette carte lève cette retenue. Le compte sur lequel tourne votre second lui-même n’est jamais retenu ainsi.
Infinitary utilise le compte Google auquel Antigravity CLI est connecté sur chaque ordinateur et n'enregistre aucune connexion à lui, il ne voit donc jamais votre mot de passe ni vos jetons.
Si Antigravity CLI n'est pas encore connecté, **Se connecter avec Google** lance sa propre connexion : ouvrez le lien Google et collez le code dans les Réglages, sur l'ordinateur principal pour un ordinateur de travail.
Chaque ordinateur connecte un seul compte Antigravity, qui doit être votre propre forfait Google AI, et sa ligne affiche le niveau de votre forfait et le nom que vous lui donnez, jamais votre adresse Google.
Pour utiliser un autre compte Google, connectez Antigravity CLI à ce compte sur l'ordinateur ; Infinitary le suit.
Arrêtez d’abord tout travail Antigravity sur cet ordinateur, car un Antigravity CLI en cours peut réécrire le compte précédent.
Si vous aviez connecté plus d'un compte Antigravity sur un ordinateur, Infinitary garde le compte actif, retire les autres, supprime les connexions Antigravity qu'il avait enregistrées, et une carte vous le dit.
Infinitary demande à Antigravity quels modèles Gemini votre forfait propose juste après votre connexion, au démarrage, toutes les quelques heures et quand vous ouvrez **Intelligence** dans les Réglages, sans envoyer de message, donc un modèle que Google ajoute à votre forfait apparaît tout seul.
Les modèles Orchestrator d’Antigravity sont écartés car ils ne fonctionnent que dans Antigravity.
Son quota est lu toutes les cinq minutes pendant que votre équipage travaille dessus, et quand vous ouvrez **Intelligence** ou appuyez sur **Actualiser**.

## Lire l’allocation de votre forfait {#read-your-plans-allowance}

<img class="picture-dark" src="/pictures/subscriptions-dark.webp" alt="Réglages, section Intelligence : deux comptes dans Abonnements d’IA, Codex et Claude, chacun avec une jauge de session et une jauge hebdomadaire, et une réinitialisation enregistrée sur le compte Codex, puis les boutons Ajouter un compte, la ligne Fichier de connexions et Modèle du second." width="1048" height="524" />
<img class="picture-light" src="/pictures/subscriptions-light.webp" alt="Réglages, section Intelligence : deux comptes dans Abonnements d’IA, Codex et Claude, chacun avec une jauge de session et une jauge hebdomadaire, et une réinitialisation enregistrée sur le compte Codex, puis les boutons Ajouter un compte, la ligne Fichier de connexions et Modèle du second." width="1048" height="524" />

Chaque compte affiche une petite jauge pour chaque allocation de son fournisseur, comme une session et une semaine.
Le nombre indique ce qui reste.
Laissez le pointeur sur une jauge pour voir quand elle se réinitialise.

- La barre devient orange quand vous êtes en avance sur l’horloge : vous dépensez plus vite qu’un rythme régulier qui durerait jusqu’à la réinitialisation.
- Le nombre devient orange sous la moitié, et rouge sous un cinquième.
- À côté des jauges, un mot résume le compte : **dans le rythme**, **épuisée dans** suivi d’une durée, ou **épuisée**.
- **il y a 3 h** signifie que la dernière lecture est ancienne, donc ses nombres sont estompés.
  Une lecture de Claude reste ancienne tant que Claude refuse la connexion enregistrée ou demande à Infinitary d’attendre, car Infinitary cesse alors de la lire.
  Elle est relue dès que la connexion change ou qu’un travail s’exécute sur ce compte, après l’attente de Claude, ou quand vous appuyez sur **Actualiser**.
  Tant que Claude refuse la connexion, Infinitary demande aussi à Claude Code de la renouveler toutes les 30 minutes, et relit dès que c’est fait.
- Un tiret signifie que cette allocation n’a pas été lue.
- Un compte Codex qui détient des [réinitialisations enregistrées](#saved-codex-resets) en indique le nombre sous ses jauges.

**Actualiser**, en haut de la liste, relit chaque allocation.
Infinitary ne lit pas d’allocation pour OpenRouter ni pour une API personnalisée sans lecteur d’allocation, et la ligne le dit.
Amazon Bedrock est facturé à l’usage sur votre compte AWS.
OpenRouter, Amazon Bedrock et chaque API personnalisée sans lecteur de quota affichent ce qu’ils ont dépensé ce mois civil, tel qu’Infinitary l’estime d’après le travail enregistré sur chacun de vos ordinateurs.
La ligne compte les réponses sans prix ou sans jetons indiqués, et ne les considère jamais comme gratuites.
Quand un modèle d’une API personnalisée n’a pas de prix, la ligne le nomme, et **Ajouter des prix** ouvre **Nom et prix** de ce modèle dans **Modifier**.
L’estimation est un repère, pas une facture : la facture de votre fournisseur fait foi.

### Accès Claude Code via un hub {#claude-code-access-through-a-hub}

Quand les réglages Claude Code de votre entreprise vous donnent accès via son propre hub, la ligne **Claude Code access** ne peut pas lire cette allocation seule.
Choisissez **Lecteur d’allocation** dans le menu de la ligne, ou cherchez **Définir un lecteur d’allocation**, et tapez une commande qui demande à votre hub ce qu’il reste.
**Vérifier maintenant** l’exécute une fois et affiche ce qu’elle a lu.
**Enregistrer** affiche d’abord la commande entière, et seul **L’exécuter et enregistrer** la définit.
Infinitary l’exécute ensuite toutes les cinq minutes et quand vous appuyez sur **Actualiser**, depuis votre dossier personnel sur l’ordinateur qui garde le compte, et l’arrête au bout d’une minute.
La ligne affiche ce qu’elle a lu, l’âge de cette lecture et une étiquette **Lecteur**.
Quand le hub refuse du travail, Infinitary exécute le lecteur aussitôt, et une allocation qu’il lit à 0 % met le compte en pause jusqu’à ce que cette allocation soit réinitialisée.

La commande affiche une lecture en JSON :

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

Chaque fenêtre a besoin d’un `id` et d’un `left_percent` de 0 à 100 ; `resets_at`, `window_seconds` et `label` sont facultatifs.
Les id `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` et `monthly` gardent leur sens habituel, et tout autre id compte pour le compte entier.
Quand la commande échoue ou affiche autre chose, la ligne garde sa dernière lecture avec son âge, jamais un zéro.

## Amazon Bedrock via votre organisation {#amazon-bedrock-through-your-organization}

Quand vous ajoutez Amazon Bedrock, Infinitary demande où ses requêtes doivent aller : **Directement à AWS** ou **L’adresse de mon organisation**.
Saisissez l’adresse de votre organisation, et Infinitary affiche son hôte et le réseau où elle se trouve : cet ordinateur, le réseau de votre organisation ou l’internet public.
Appuyez sur **Envoyer les requêtes là-bas** pour l’approuver.
Les requêtes vont alors uniquement à cette adresse, seulement tant que son nom pointe vers ce réseau, et seulement si votre ordinateur fait confiance à son certificat.
Les requêtes Amazon Bedrock, y compris celles envoyées directement à AWS, ne passent plus par un proxy défini dans l'environnement de votre ordinateur.
Si l’adresse de votre organisation signe elle-même les requêtes, choisissez **Sans clé : l’adresse de mon organisation signe les requêtes** au lieu d’un profil ou d’une clé.
Quand Claude Code utilise déjà Amazon Bedrock sur votre ordinateur, la connexion commence avec son adresse, sa région et son profil déjà remplis, et indique d’où ils viennent.
La ligne du compte indique alors par quelle adresse ses requêtes sont **envoyées**.

## Choisir quel compte fait quoi {#choose-which-account-does-what}

Ouvrez le menu d’un compte, les trois points sur sa ligne, pour ces choix.
Ses réglages viennent en premier, chacun avec un interrupteur qui montre s’il est activé ; en choisir un l’active ou le désactive, et le menu reste ouvert.

- **Privilégier pour le travail de l’équipage** fait utiliser ce compte en premier par votre équipage.
  Un ✱ le signale.
- **En pause** arrête tout travail sur ce compte tant que son interrupteur est activé.
- **Utiliser pour** fixe les projets qui peuvent utiliser ce compte : **Tous les projets**, par défaut, ou **Projets choisis**, que vous cochez dans une liste qui s’ouvre sous la ligne.
  Un compte limité indique combien, par exemple **2 projets**.
  Cherchez par le nom ou la clé d’un projet, ou utilisez **Choisir tous ceux affichés**.
- **Déconnecter** retire le compte d’Infinitary.

Le travail d’un projet n’utilise que les comptes réglés sur **Tous les projets** ou qui le nomment, sur cet ordinateur et sur vos autres ordinateurs.
Le travail lié à aucun projet, comme la conversation de votre second, n’utilise que les comptes réglés sur **Tous les projets**, et votre second reste sur le compte que vous choisissez pour lui.
Quand aucun compte ne peut faire tourner un projet, son travail attend, et une ligne de votre fil indique quel projet et où autoriser un compte.

Quand vous avez au moins deux comptes du fournisseur qu’utilise votre second, les Réglages vous laissent choisir celui sur lequel votre second répond.
Une étiquette **second** signale ce compte.

## Nouveaux modèles {#new-models}

Quand un fournisseur propose un nouveau modèle à l’un de vos comptes, il apparaît sous **Inutilisés** dans **Modèles**, et une ligne de votre fil vous le signale.
Infinitary vérifie les modèles de chaque compte au démarrage, environ toutes les quatre heures, peu après un changement de votre forfait, et quand vous ouvrez **Intelligence**.
Une vérification n’envoie aucun prompt, elle ne consomme donc rien de votre allocation.
Les connexions Amazon Bedrock et d’API personnalisée ne sont pas vérifiées ainsi.
Pour vérifier un compte tout de suite, ouvrez son menu **⋯** et choisissez **Rechercher de nouveaux modèles**.
Cela n’utilise pas l’allocation, et la ligne indique ensuite **Vérifié à l’instant** ou pourquoi la vérification n’a pas pu se faire.

## Quand une allocation est épuisée {#when-an-allowance-runs-out}

Votre équipage continue de lui-même.
Le nouveau travail va à un modèle qui a encore de l’allocation.
S’il n’en reste plus à ce niveau, le travail de l’équipage passe à un modèle moins puissant ou attend que l’allocation se réinitialise.

Quand le compte de votre second est lui-même épuisé, il passe d’abord à un autre compte du même fournisseur qui en a encore.
S’il n’y en a aucun, une carte indique **Votre second a épuisé son allocation**.
Vos mots attendent, et rien n’est perdu.
Sur la carte, vous pouvez choisir **Revérifier l’allocation**, faire passer votre second à un autre fournisseur, ou **Ouvrir les Réglages**.
Si la revérification ne trouve aucun changement, la carte propose aussi de réessayer votre fournisseur, par exemple **Try Claude again**, pour le cas où votre second l’atteint avec une autre connexion ; si l’allocation est toujours épuisée, il se met de nouveau en pause.

Certains fournisseurs peuvent continuer à répondre avec des crédits que vous avez configurés chez eux.
Pour un compte Claude ou Codex, le menu propose **Continuer avec les crédits**.
Votre équipage ne dépense alors des crédits qu’après toutes les allocations incluses.
Infinitary n’achète jamais de crédits et ne fixe pas leur limite ; c’est le site du fournisseur qui le fait.

### Réinitialisations enregistrées de Codex {#saved-codex-resets}

ChatGPT peut donner à un compte Codex des réinitialisations enregistrées.
Chacune renouvelle une allocation avant qu’elle ne se réinitialise d’elle-même.
La ligne du compte indique combien il en détient et où en utiliser une, comme « 1 réinitialisation enregistrée · à utiliser sur chatgpt.com ».

Tant que l’une d’elles peut être utilisée maintenant, le menu du compte propose **Utiliser une réinitialisation enregistrée**.
La carte qui indique qu’une allocation est épuisée le dit aussi, avec le même bouton et un lien vers la page d’utilisation sur chatgpt.com.
Infinitary fait alors utiliser par Codex, sur votre ordinateur, la réinitialisation qui expire en premier.
Il faut pour cela Codex 0.143 ou plus récent, et la première fois, Codex vous demande de vous connecter à ce compte ChatGPT.
Une réinitialisation utilisée ne peut pas être rendue.
Activité indique ce qui s’est passé, et combien il en reste.

Infinitary peut aussi les utiliser sans que vous cliquiez.
Activez **Utiliser les réinitialisations enregistrées d’office** dans le menu du compte, ou sur cette carte ; ce réglage est désactivé jusqu’à ce que vous l’activiez.
Infinitary en utilise alors une seulement quand du travail attend et qu’aucun compte n’a d’allocation, et seulement si attendre le renouvellement de l’allocation prendrait longtemps.
Les comptes qui ont encore de l’allocation passent toujours en premier.
Activité le signale chaque fois qu’il en utilise une.

## Se reconnecter {#sign-in-again}

Une connexion peut expirer.
Dans ce cas, la ligne du compte indique **à reconnecter** et affiche un bouton **Se connecter**.
Choisissez-le et connectez-vous comme la première fois.
Cela renouvelle le même compte, en gardant son libellé et ses choix.
Votre second vous le demande aussi sur une carte, qui nomme l’ordinateur quand le compte est sur un autre ordinateur qui exécute le travail.

## API personnalisée {#custom-api}

Si votre organisation fait tourner son propre serveur d’IA, choisissez **API personnalisée** sous **Ajouter un compte**.
Donnez-lui un nom, l’adresse du serveur, une clé si elle en demande une, et les modèles à utiliser.
**Récupérer depuis le serveur** liste les modèles du serveur : tapez dans **Filtrer les modèles** pour réduire la liste, appuyez sur un modèle pour l’ajouter ou appuyez de nouveau pour le retirer, ou appuyez sur **Ajouter les N affichés** pour ajouter chaque modèle de chat que la liste affiche.
Chaque modèle ajouté depuis la liste reprend les tailles de contexte et de sortie que le serveur indique. Quand sa liste de modèles n’en indique aucune, comme celle d’un serveur LiteLLM, Infinitary lit aussi une fois les informations de modèles de LiteLLM pour obtenir les tailles ; une taille que vous tapez l’emporte toujours.
Quand le serveur n’indique aucune taille, un modèle dont le profil de raisonnement en indique dans le catalogue propose **Utiliser ces tailles**, qui remplit les deux pour que vous les modifiiez ; les limites de votre serveur peuvent être plus basses que celles du catalogue.
**Enregistrer** vérifie chaque modèle avant que votre équipage puisse l’utiliser.
Vous choisissez ensuite sur le tableau **Modèles** si votre équipage utilise ces modèles.

### Les certificats de votre organisation {#your-organizations-certificates}

Si le serveur de votre organisation utilise un certificat de sa propre autorité de certification, **Enregistrer** indique que le certificat du serveur n’a pas pu être vérifié et affiche **Certificats de l’organisation**.
Choisissez-y le fichier du certificat CA de votre organisation : un fichier `.pem`, `.crt` ou `.cer`, y compris sous la forme binaire qu’exporte Windows.
Infinitary liste chaque certificat CA du fichier et nomme chaque certificat qu’il écarte : le certificat propre d’un serveur, un certificat expiré ou une seconde copie.
Cochez **J’approuve ces certificats uniquement pour cette connexion privée** et appuyez sur **Enregistrer** : seuls les certificats CA listés sont enregistrés, et seule cette connexion leur fait confiance.
Si le fichier est refusé, la ligne sous le champ dit pourquoi, par exemple une clé privée dans le fichier ou un lot PKCS #7.

### Le raisonnement sur votre propre serveur {#reasoning-on-your-own-server}

Si aucun **Profil de raisonnement** ne convient, laissez **Détecter lors de la vérification** sélectionné pour rechercher un réglage que le serveur respecte.
L’enregistrement garde un réglage après avoir observé un changement dans le raisonnement et vérifié les niveaux proposés, ou, pour les niveaux que votre serveur liste, une fois que le serveur les accepte, comme décrit ci-dessous. Il peut envoyer jusqu’à quatre courtes requêtes de détection par modèle, que le serveur peut facturer.
S’il trouve un réglage, la ligne indique **Suit votre niveau de raisonnement** ou **Raisonnement actif à tous les niveaux** si le serveur n’a qu’un interrupteur.
Si la liste des modèles de votre serveur indique les niveaux de raisonnement d’un modèle, sa ligne affiche **Le serveur liste** et ces niveaux, et l’enregistrement essaie exactement ceux-là, **Très élevé** et **Max.** compris, avec deux courtes requêtes chacun. Le modèle ne propose ensuite que les niveaux listés que le serveur a acceptés ; un niveau refusé est nommé sur la ligne après **Non proposé : le serveur a refusé**.
Si aucune réponse ne montre que le réglage change le raisonnement du modèle, comme sur un serveur qui le masque, le modèle propose quand même les niveaux listés que le serveur a acceptés, et sa ligne affiche **Niveau envoyé · raisonnement non visible**.
Choisissez **Celui du modèle · rien n’est envoyé** pour ignorer la détection. Avec ce choix ou si rien n’est trouvé, Infinitary n’envoie aucun réglage.
Le tableau **Modèles** affiche alors son raisonnement comme **Celui du modèle** : le modèle raisonne, ou non, selon son serveur.
Si **Enregistrer** voit le modèle raisonner malgré tout, sa ligne affiche **Raisonne de lui-même**.
Si votre serveur refuse les réglages qu’envoie le **Profil de raisonnement** d’un modèle mais répond sans eux, **Enregistrer** l’indique sous le raisonnement de ce modèle et garde le profil choisi.
Appuyez alors sur **Détecter lors de la vérification** pour rechercher plutôt un réglage que le serveur respecte ; la **Conservation du cache** passe alors à **Aucune**, car la requête qui a reçu une réponse n’envoyait aucun réglage de cache.

**Conservation du cache** ne propose que les options que permettent le protocole du modèle et son **Profil de raisonnement**, et une ligne en dessous dit pourquoi les autres sont désactivées.
Sur Chat Completions ou Responses, **Courte** et **Longue** demandent un profil qui y met en cache, même si le serveur peut mettre en cache de lui-même ; sur Anthropic Messages, **Longue** demande un profil avec un cache d’une heure ; un profil choisi auquel manque une option le dit.

### L’allocation d’une API personnalisée {#a-custom-apis-allowance}

Quand une API personnalisée se connecte avec **Se connecter avec → Commande de jeton**, elle peut aussi avoir un **Lecteur d’allocation** : une commande qui demande au serveur combien d’allocation il reste et l’affiche dans le même JSON qu’[un lecteur pour l’accès Claude Code](#claude-code-access-through-a-hub).
Le champ se trouve sous la commande de jeton, et **Voir le format JSON** ouvre ce JSON.
**Enregistrer** affiche le lecteur entier à côté de la commande de jeton et approuve les deux ; modifier seulement le lecteur ne revérifie aucun modèle.
Infinitary l’exécute ensuite toutes les cinq minutes, et la connexion affiche ce qu’il a lu, l’âge de cette lecture et une étiquette **Lecteur**.
Votre équipage pèse alors les modèles de cette connexion selon l’allocation restante, comme pour un abonnement.
Quand le serveur refuse du travail pour cause de trop de requêtes, Infinitary exécute le lecteur aussitôt, et une allocation qu’il lit à 0 % met la connexion en pause jusqu’à ce que cette allocation se renouvelle.
Sans lecteur, l’allocation de la connexion reste inconnue.

### Un budget de dépenses {#a-spending-budget}

OpenRouter, Amazon Bedrock et une API personnalisée sans lecteur d’allocation peuvent avoir à la place un budget de dépenses : un montant en dollars américains par jour, par semaine ou par mois.
Définissez-le depuis le menu du compte avec **Budget de dépenses**, depuis le bouton **Budget** ou **Modifier** d’une API personnalisée, ou avec **Définir un budget de dépenses** dans la recherche de commandes.
Un jour commence à minuit, une semaine le lundi et un mois le 1er, à l’heure de cet ordinateur.
Infinitary compte ce que le compte a dépensé sur cette période à partir du prix de chaque modèle, sur n’importe lequel de vos ordinateurs, et votre équipage pèse le compte comme il pèse l’allocation d’un abonnement.
Tant que les dépenses sont en retard sur un rythme régulier jusqu’à la fin de la période, l’équipage utilise davantage le compte ; dès qu’elles sont en avance, l’équipage utilise d’abord d’autres comptes.
Quand le budget est dépensé, le compte est mis en pause jusqu’au début du jour, de la semaine ou du mois suivant.
Avec deux comptes OpenRouter ou Amazon Bedrock ou plus, donnez un budget à chacun : tant qu’ils n’en ont pas tous un, tous sont pondérés comme sans budget.
Une API personnalisée a d’abord besoin d’un prix ou de **Gratuit** sur chaque modèle, et une API personnalisée dont tous les modèles sont **Gratuit** n’a rien à compter.
Quand des réponses n’avaient pas de prix ou pas de nombre de jetons, la ligne indique que son montant est au moins celui affiché ; sans aucune réponse avec un prix pour l’instant, le compte est pesé comme sans budget.
Un lecteur d’allocation, s’il est défini, l’emporte sur un budget.
**Why this model** et la carte d’une allocation épuisée nomment le budget.

### Connexions depuis un fichier {#connections-from-a-file}

Si vous gardez déjà vos connexions dans un fichier au format `models.json` de Pi, Infinitary peut les lire depuis ce fichier.
Sur la ligne **Fichier de connexions** sous **Abonnements d’IA**, appuyez sur **Choisir un fichier** et sélectionnez le fichier.
Infinitary ne fait que lire le fichier : il ne le modifie jamais, et il n’utilise jamais une clé qui y est écrite.

Chaque connexion que définit le fichier apparaît avec les mentions **Depuis votre fichier** et **Pas encore approuvée**.
Appuyez sur **Approuver**, saisissez la clé propre à cet ordinateur et toute taille de modèle que le fichier omet, puis appuyez sur **Enregistrer**, qui vérifie chaque modèle.

Infinitary suit ensuite le fichier.
Un nouveau nom ou un nouveau prix s’applique aussitôt, et un changement de limite fait revérifier ce modèle.
Un changement d’adresse, de protocole ou d’en-tête met la connexion en pause jusqu’à ce que vous appuyiez sur **Approuver à nouveau**.
Une connexion qui disparaît du fichier est mise en pause, jamais supprimée.
**Arrêter la lecture** cesse de suivre le fichier, et les connexions que vous avez approuvées restent.

### Sur vos autres ordinateurs {#on-your-other-computers}

Quand un autre ordinateur exécute du travail pour vous, la ligne d’une connexion personnalisée propose **Utiliser**, qui nomme cet ordinateur.
Vous saisissez la clé propre à cet autre ordinateur, et il garde lui-même la clé ; cet ordinateur-ci n’en garde aucune copie.
Avec cette clé, il vérifie le premier modèle que cet ordinateur-ci a déjà vérifié, puis reprend les vérifications de cet ordinateur-ci pour les autres modèles que nomme sa propre liste de modèles ; il vérifie lui-même tout autre modèle.
Les changements apportés ensuite à la connexion la suivent là-bas.
Voir [Vos autres ordinateurs](/fr/your-other-computers/).

## Utilisation {#usage}

Réglages → **Utilisation** montre ce qu’ont utilisé votre second et votre équipage, dans tous les projets.
Elle s’ouvre en **$ estimés** ; sous **Afficher l’utilisation en**, vous pouvez passer à **Jetons**.
Choisissez une **Période** et le type de **Travail** à compter.
Les dollars estimés donnent une idée de la valeur, ce n’est pas une facture.

**Coût par tâche** montre sur un graphique ce que coûte une tâche terminée, revues comprises.
Chaque point est la médiane des tâches terminées dans les sept jours qui le précèdent, et la bande contient leur moitié centrale.
Une ligne qui monte signifie que les tâches demandent plus de travail qu’avant.
**Projets** et **Types** le restreignent au travail que vous voulez comparer.

**Tâches récentes** liste ce qu’a utilisé chaque tâche.
Avec **Trier**, affichez d’abord les plus récentes ou le coût estimé le plus élevé ; **Voir plus** ajoute dix tâches à la fois.

**Wrapped**, en haut à droite d’Utilisation, dessine une image de ce qu’a fait votre équipage, à publier vous-même.
En décembre, un bouton **Wrapped** dans la barre du haut l’ouvre aussi, et votre second peut vous le proposer quand vous demandez à le voir.
Choisissez un **Style**, des **Couleurs** et une **Période**, et ajoutez votre nom si vous le souhaitez.
Appuyez sur un chiffre de l’image pour en mettre un autre à sa place ; **Rétablir les chiffres** les remet en ordre.
**Enregistrer l’image…** vous demande où la garder, en partant de Téléchargements, et **Copier l’image** la place dans le presse-papiers.
Wrapped retient vos choix pour la prochaine fois.
Elle est dessinée sur votre ordinateur, et rien n’est envoyé.

Sous **Intelligence**, **Demander avant qu’une tâche dépense plus de** fixe un montant.
Une tâche qui le dépasse s’arrête à un point sûr et vous demande sur une carte avant de dépenser davantage.

## Recherche web {#web-search}

Sous **Intelligence**, après **Modèles**, **Recherche web** liste ce avec quoi votre équipage peut chercher sur le web, chacun avec un interrupteur.

- **Codex** cherche avec votre forfait Codex et compte sur son allocation ; les requêtes de votre équipage vont à OpenAI. Il s’affiche tant qu’un abonnement Codex est connecté.
- **Claude** cherche avec votre forfait Claude et compte sur son allocation ; les requêtes vont à Anthropic. Il s’affiche tant qu’un abonnement Claude est connecté.
- **Brave Search** et **Exa** apparaissent une fois ajoutés avec votre propre clé d’API, après vos forfaits ; leurs requêtes vont à ce service, facturées sur votre clé.
- **Exa Free** est la recherche publique gratuite d’Exa, sans compte ; Exa peut conserver les requêtes qu’il reçoit. Il est toujours là, en dernier.

Chaque source est autorisée au départ.
Un équipier cherche avec la recherche de son propre forfait quand cette source est autorisée, et sinon avec la première source autorisée de la liste.
Un équipier qui travaille sur un autre de vos ordinateurs cherche depuis cet ordinateur, avec les abonnements qui y sont connectés, et passe un forfait dont cet ordinateur n’a aucun abonnement.
Seuls les mots qu’il cherche sont envoyés, jamais votre projet.
Quand Exa Free est saturé, l’équipier apprend qu’il est limité pour l’instant et réessaie plus tard ou utilise des adresses qu’il connaît.
Désactivez toutes les sources et votre équipage n’a plus d’outil de recherche.
Tab atteint chaque interrupteur, et Espace l’active ou le désactive.

Sous la liste, **Ajouter un service de recherche** propose **Brave Search** et **Exa avec votre clé**, pour un service de recherche que vous payez avec votre propre clé d’API.
Choisissez-en un, collez sa clé d’API et choisissez **Ajouter** ; le champ n’affiche jamais la clé, et Échap annule.
Infinitary garde la clé dans [Secrets](/fr/secrets/) et ne l’envoie qu’à ce service, avec chaque recherche.
Le service apparaît alors dans la liste après vos forfaits et avant Exa Free, avec son propre interrupteur.
Si le service refuse votre clé, sa ligne le dit : retirez le service, puis ajoutez-le de nouveau avec une clé qui fonctionne.
Pour retirer un service, choisissez **Retirer** sur sa ligne, puis **Retirer le service** ; Infinitary oublie sa clé.

## Génération d’images {#image-generation}

Sous **Intelligence**, après **Recherche web**, **Génération d’images** liste ce avec quoi votre équipage peut créer des images, chacun avec un interrupteur.

- **Codex** crée des images avec le modèle d’images d’OpenAI grâce à votre forfait Codex et compte sur son allocation ; la consigne de l’équipier et les images qu’il nomme vont à OpenAI. Il s’affiche tant qu’un abonnement Codex à un forfait payant est connecté, sur cet ordinateur ou sur un ordinateur qui exécute votre travail.
- **Grok** crée des images avec Grok Imagine de xAI grâce à votre abonnement Grok et compte sur son allocation ; la consigne de l’équipier et les images qu’il nomme vont à xAI. Il s’affiche tant qu’un abonnement Grok est connecté, sur cet ordinateur ou sur un ordinateur qui exécute votre travail ; une clé d’API Grok ne crée jamais d’images.

Chacun est activé au départ.
Un équipier crée une image quand son travail en demande une, comme une icône, un sprite ou une illustration, et l’enregistre comme un nouveau PNG ou JPEG dans sa copie de travail ou le dossier de sa tâche, jamais par-dessus un fichier.
Il regarde chaque image avant de l’utiliser.
Votre équipage essaie d’abord Codex, puis Grok. Grok ne crée que des images JPEG sans fond transparent, donc un PNG ou une image transparente vient de Codex seul.
Un équipier qui travaille sur un autre de vos ordinateurs y crée ses images, avec les abonnements connectés sur cet ordinateur.
Les forfaits Free de Codex ne créent pas d’images, et une fois l’allocation d’un forfait épuisée, votre équipage n’en crée plus avec lui, sauf si **Continuer avec les crédits** est activé pour ce compte.
Votre équipage ne crée des images Grok que tant que la jauge Grok affiche des crédits partagés restants.
Désactivez un interrupteur et votre équipage ne crée plus d’images avec lui.
Tab atteint chaque interrupteur, et Espace l’active ou le désactive.

## Longues conversations {#long-conversations}

Quand une conversation s’allonge, votre second et votre équipage la résument et continuent à partir du résumé, pour que chaque message coûte moins et tienne encore dans le modèle.
Sous **Intelligence**, **Résumer les longues conversations à** fixe le moment où cela se produit.

- **Automatique** résume à 300 000 jetons, ou plus tôt quand un modèle facture davantage au-delà d’un seuil plus bas.
- **150 000 jetons**, **200 000 jetons**, **300 000 jetons** ou **500 000 jetons** résume à ce nombre, ou à la limite propre du modèle si elle est plus petite.
- **La limite de chaque modèle** ne résume que près de la limite propre de chaque modèle, qui peut atteindre un million de jetons.

Près de la limite propre d’un modèle, une conversation résume un peu avant son seuil, tant que le résumé a encore la place d’être écrit.
Un nombre plus bas coûte moins ; un nombre plus haut garde une plus grande part de la conversation en entier.
Quand le nombre choisi laisse un modèle dépasser un seuil où ses requêtes coûtent plus cher, la ligne nomme ce modèle et ce seuil.
Une conversation déjà ouverte suit un changement à son message suivant, sur vos autres ordinateurs aussi ; une conversation avec Claude le suit à son prochain démarrage.
