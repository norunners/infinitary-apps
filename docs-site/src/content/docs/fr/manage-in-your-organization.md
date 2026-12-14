---
source:
  start:
    "4fedbfcecd3cbbc3"
  "#what-you-can-turn-off":
    "76b616b8e61f2914"
  "#allow-only-some-kinds-of-remote-connection":
    "7fd06f337df30086"
  "#ask-the-person-before-another-device-drives-a-computer":
    "afd182ab4ca0e4e3"
  "#approval-modes-and-automatic-review":
    "66c1a478bc69b9e8"
  "#the-reviewers-rules":
    "e5a1fb566fedc593"
  "#run-your-organizations-hooks":
    "b8d462f8e5666041"
  "#allow-only-some-mcp-servers":
    "1559cf764ae221be"
  "#limit-what-the-crews-browser-opens":
    "4f28b2714f8f4613"
  "#keep-sign-ins-to-your-organizations-accounts":
    "e0c30b9396bd948f"
  "#download-the-samples":
    "056a924464d3f6ae"
  "#where-the-policy-lives":
    "02e77818291fbab3"
  "#on-a-mac":
    "645ff194b2de3ae1"
  "#on-windows":
    "c23dbab501f94316"
  "#on-linux-or-as-a-file-on-any-computer":
    "eaa7155044bb5e4b"
  "#the-strictest-value-wins":
    "1318ffac50392861"
  "#serve-the-policy-from-your-own-address":
    "ee0604c45b0b09a0"
  "#what-the-address-answers":
    "4d92d93e26ab946a"
  "#how-each-computer-reads-it":
    "191d5d4a4676b70b"
  "#what-people-see-on-a-managed-computer":
    "98a4862b3e42bdd3"
  "#what-the-switches-leave-out":
    "526cad75fc76f61d"
  "#send-usage-errors-and-an-audit-log-to-your-collector":
    "f8a79c67f5187092"
  "#the-managed-settings-file":
    "79c91f2078ffd095"
  "#keep-the-collectors-token-out-of-the-file":
    "3e2e6bce455f7caa"
  "#what-arrives":
    "89c997088b75a360"
  "#the-audit-events":
    "4fdab5b94a3bacad"
  "#forward-audit-events-to-your-siem":
    "abc321695ed3b305"
  "#notice-a-computer-that-stops-reporting":
    "bab1f76afa9a90de"
  "#what-the-audit-log-leaves-out":
    "b8c39dcd133b423f"
  "#infinitary-is-its-own-harness":
    "d9d106eb6360d399"
  "#carry-over-a-claude-code-or-codex-policy":
    "574e2da20251fd52"
  "#what-claude-code-and-antigravity-still-enforce":
    "906c4068edf75cdb"
title: Gérer Infinitary dans votre organisation
description: Pour les administrateurs. Désactivez le navigateur de l’équipage, l’accès à distance, les Diagnostics et les rapports d’utilisation propres à une personne, limitez les sites qu’ouvre le navigateur de l’équipage et les comptes auxquels il se connecte, demandez un accord avant qu’un autre appareil pilote un ordinateur, limitez ce que l’équipage fait de lui-même et exécutez vos propres hooks avant chaque action de l’équipage, sur les ordinateurs que vous gérez, avec un profil Mac, une stratégie de groupe Windows ou un fichier de stratégie, et envoyez l’utilisation, les erreurs et un journal d’audit à votre propre collecteur.
---

Cette page s’adresse à l’administrateur des ordinateurs sur lesquels tourne Infinitary.
Une stratégie que vous fixez désactive des parties d’Infinitary sur un ordinateur que vous gérez, et ni la personne qui l’utilise ni les projets sur lesquels il travaille ne peuvent les réactiver.
Infinitary n’a besoin pour cela d’aucun compte ni d’aucun serveur de notre part : chaque ordinateur lit la stratégie à des endroits où seul un administrateur peut écrire.

## Ce que vous pouvez désactiver {#what-you-can-turn-off}

Chaque réglage est un interrupteur : `true` désactive sa partie, et `false`, ou son absence, ne désactive rien.

| Clé | Ce que `true` désactive |
| --- | --- |
| `disableBrowser` | Le navigateur de l’équipage. Aucune tâche n’ouvre de page web dans un navigateur à elle, et une tâche n’a pas d’onglet **Navigateur**. Un navigateur déjà ouvert se ferme. |
| `disableRemoteAccess` | Toute connexion depuis ou vers un autre appareil. Téléphones, tablettes et autres ordinateurs ne peuvent ni se jumeler ni se connecter, et Tailscale intégré, les connexions par SSH, les copies du second gardées sur un autre ordinateur et les notifications sur le téléphone s’arrêtent. Seules la fenêtre et la ligne de commande de cet ordinateur atteignent son second. |
| `disableDiagnostics` | Les Diagnostics. Infinitary ne garde et n’envoie aucun diagnostic depuis cet ordinateur ni depuis les téléphones jumelés avec lui, et oublie son identifiant d’installation et les événements en attente d’envoi. |
| `disableUsageConnection` | Les rapports d’utilisation propres à la personne. Aucune connexion de rapports ne peut être ajoutée ou modifiée dans les Réglages, et celle déjà enregistrée n’envoie rien, tandis que **Retirer** reste proposé. Une configuration de rapports d’entreprise dans les réglages gérés de Claude Code n’est pas cette connexion et continue d’envoyer ses rapports. |

Chaque ordinateur lit sa propre stratégie.
Quand une tâche tourne sur un autre ordinateur de la personne, elle suit la plus stricte des stratégies des deux ordinateurs, si bien qu’une stratégie sur l’ordinateur où vit le second vaut aussi pour le travail qu’il envoie ailleurs.
Les Diagnostics et la connexion de rapports d’utilisation n’envoient que depuis l’ordinateur où vit le second, donc `disableDiagnostics` et `disableUsageConnection` s’appliquent là.

Une version d’Infinitary qui ne connaît pas une clé la liste dans les Réglages et ne désactive rien pour elle.

## N’autoriser que certains types de connexion à distance {#allow-only-some-kinds-of-remote-connection}

Au lieu de désactiver toute connexion à distance, `allowRemoteAccess` liste les types qui restent autorisés, et chaque type qu’elle laisse de côté est fermé dans les deux sens.

| Type | Ce qu’il autorise |
| --- | --- |
| `phones` | Téléphones et tablettes : leur jumelage, leur connexion, Tailscale intégré pour un téléphone loin de l’ordinateur, et les notifications sur le téléphone. |
| `computer-windows` | La fenêtre d’un autre ordinateur qui contrôle ce second, et la fenêtre de cet ordinateur qui contrôle celui d’un autre. |
| `work-computers` | Les autres ordinateurs qui exécutent du travail : leur jumelage par un lien, une commande ou leur adresse, la recherche d’ordinateurs à proximité, Tailscale intégré, les copies du second gardées là-bas, et le fait de prendre le relais du second ou de le déplacer. |
| `this-computer-users` | Un autre compte de cet ordinateur qui exécute du travail. Il se connecte par la boucle locale de l’ordinateur lui-même, si bien que ce type seul n’ouvre rien sur le réseau. |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

Une liste vide n’autorise aucun type, comme `disableRemoteAccess`.
Quand plusieurs endroits fixent la liste, seuls les types que chacun liste restent autorisés, et `disableRemoteAccess` l’emporte sur toute liste.
Un endroit illisible n’autorise aucun type.
Une connexion d’un type qui sort de la liste se ferme aussitôt.

Chaque exemple contient la liste : dans le profil Mac, supprimez `disableRemoteAccess` et les deux lignes du commentaire qui entoure la liste ; sous Windows, activez **Allow only some kinds of remote access** (n’autoriser que certains types d’accès à distance) et mettez un type par ligne ; avec les fichiers, supprimez `disableRemoteAccess` de `managed-policy.json` et ajoutez `remote-access.json` à `managed-policy.d`.
Sous Windows, régler cette stratégie sur **Désactivé**, ou l’activer sans aucune ligne, ne limite rien, comme **Non configuré** ; pour n’autoriser aucun type, activez **Turn off remote access** (`disableRemoteAccess`).

## Demander à la personne avant qu’un autre appareil pilote un ordinateur {#ask-the-person-before-another-device-drives-a-computer}

Un interrupteur de plus, `requireLocalApproval`, laisse l’accès à distance actif mais demande d’abord.
Sur un ordinateur dont la propre stratégie le met à `true`, aucun autre appareil ne pilote Infinitary sur place tant que la personne devant cet ordinateur n’a pas donné son accord :

- le second d’un autre ordinateur qui y ouvre une conversation de l’équipage, lui envoie des messages, en copie un fichier ou y met à jour Infinitary ;
- une fenêtre sur un autre ordinateur, ou un téléphone ou une tablette, qui pilote le second qui y vit.

La personne répond dans la fenêtre d’Infinitary sur cet ordinateur, dans une notification du système avec **Autoriser** et **Pas maintenant**, ou, sur un ordinateur sans écran, avec `work allow` et `work end` dans un terminal.
Un programme lancé par l’équipage ne peut pas répondre.
Un accord nomme l’appareil qui l’a demandé et dure 8 heures, sauf si la personne y met fin plus tôt dans les Réglages ou avec `work end`.
Une mise à jour demande à chaque fois, en nommant la version présente et celle qu’elle deviendrait.
Dans un terminal, `work allow --update` autorise cette seule mise à jour.
Pendant qu’un ordinateur attend, la tâche de l’autre appareil affiche **En attente d’un accord sur** cet ordinateur.
Après **Pas maintenant**, une tâche qu’Infinitary a placée de lui-même passe sur un autre ordinateur, et une tâche que tu as mise sur cet ordinateur attend dans la Réserve jusqu’à ce que tu la démarres.

## Modes d’approbation et revue automatique {#approval-modes-and-automatic-review}

Chaque personne choisit **Actions de l’équipage** dans Réglages → **Général** : ce que son équipage fait sans son oui.
`allowedApprovalModes` limite les modes qu’elle peut choisir, et `autoReview` donne au relecteur automatique les règles de votre organisation.

| Mode | Dans les Réglages | Une commande, une requête web, ou une modification hors de la copie du projet propre à l’équipier |
| --- | --- | --- |
| `full` | **Accès complet** | S’exécute. |
| `auto` | **Revue automatique** | S’exécute quand le relecteur l’autorise. |
| `ask` | **Demander d’abord** | Ne s’exécute qu’après le oui de la personne sur une carte qui nomme exactement cette action, une seule fois. |

Lire des fichiers, et modifier à l’intérieur de la copie du projet propre à l’équipier, s’exécutent dans tous les modes.
Le mode vaut pour chaque modèle qu’utilise l’équipage, quel que soit le fournisseur qui le fait tourner.

Tant qu’aucun endroit ne fixe `allowedApprovalModes`, chaque mode est autorisé et **Accès complet** est le mode par défaut.
Dès qu’un endroit fixe cette clé, un mode ne reste autorisé que si chaque endroit qui la fixe liste ce mode.
Quand il n’en reste aucun, ou qu’un endroit ne peut pas être lu, seul `ask` est autorisé.
Un mode que la stratégie n’autorise pas est affiché dans les Réglages mais ne peut pas être choisi, et un équipage dont le choix n’est pas autorisé travaille dans le mode autorisé le plus proche qui soit plus strict.

### Les règles du relecteur {#the-reviewers-rules}

En **Revue automatique**, un relecteur vérifie chacune de ces actions avant qu’elle s’exécute.
Il lit l’action, l’objectif de la tâche, les propres mots de la personne, le travail récent de l’équipier et les règles, et il fait confiance aux dépôts distants du projet et à l’hébergeur du projet.
De lui-même, il arrête les données de clients ou les données personnelles, les secrets ou les identifiants qui partent vers un endroit auquel il ne fait pas confiance, ainsi qu’une connexion, un mot de passe, un code ou une étape d’authentification multifacteur que la personne n’a pas demandés.
Une action arrêtée ne s’exécute qu’après le oui de la personne sur une carte.
Une revue qui échoue, ou qui dure plus de 20 secondes, arrête aussi l’action.
Le relecteur est le modèle de décision que la personne a choisi dans les Réglages ; quand aucun ne répond, chaque action relue attend le oui de la personne.

`autoReview` ajoute vos règles, écrites en mots simples, dans les quatre listes qu’utilise le réglage `autoMode` de Claude Code :

| Liste | Ses règles |
| --- | --- |
| `environment` | Parlent au relecteur de votre organisation, comme les dépôts, les domaines et les services auxquels il fait confiance. |
| `allow` | Nomment des actions que le relecteur laisse s’exécuter. |
| `soft_deny` | Nomment des actions qu’il arrête sauf si une règle `allow` ou les propres mots de la personne les couvrent ; le oui de la personne peut quand même en laisser une s’exécuter. |
| `hard_deny` | Nomment des actions qu’il arrête toujours ; aucun oui n’en laisse une s’exécuter. |

Les règles de tous les endroits sont réunies.
Chaque liste contient au plus 64 règles, et toutes les listes ensemble au plus 16 000 caractères ; au-delà, **Revue automatique** n’est pas autorisée, car une règle n’est jamais coupée.

## Exécuter les hooks de votre organisation {#run-your-organizations-hooks}

Un hook est une commande qui vérifie chaque action d’un équipier, avant ou après son exécution, et peut l’arrêter.
`hooks` fixe les hooks de votre organisation, sous la même forme que le réglage `hooks` de Claude Code, pour que vous puissiez reprendre les hooks que votre organisation donne déjà à Claude Code.
Ils s’exécutent avant les hooks propres à chaque personne, à chaque action qu’ils couvrent, sur chaque modèle qu’utilise l’équipage, que la personne ait activé **Hooks** ou non.
`allowManagedHooksOnly` à `true` ne garde que les hooks de votre organisation : les hooks propres à chaque personne et ceux de ses projets cessent de s’exécuter, et **Hooks** dans Réglages affiche **Désactivé** et ne peut pas être modifié tant que la clé reste en place.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "/opt/example-org/bin/command-guard",
            "timeout": 30
          }
        ]
      }
    ]
  },
  "allowManagedHooksOnly": true
}
```

Chaque événement contient des groupes de hooks, et le `matcher` de chaque groupe nomme les actions qu’il couvre sur chaque modèle, comme `Bash` pour les commandes shell ou `Edit|Write` pour les modifications et les nouveaux fichiers.
Infinitary exécute les hooks `command` à `PreToolUse`, avant une action, et à `PostToolUse`, après elle ; Réglages indique qu’un hook de tout autre événement ou type ne s’exécute pas.
Un hook répond comme dans Claude Code : avant une action, le code de sortie 2 ou `deny` l’arrête, et `ask` la retient jusqu’à l’accord de la personne ; après une action, le code de sortie 2 ou `block` fait échouer son résultat.
Un hook qui ne peut pas démarrer, ou qui dépasse son `timeout` en secondes (60 s’il est absent), arrête l’action, ou fait échouer son résultat après elle.

Installez chaque programme qu’exécute un hook à un chemin absolu, dans un dossier où seuls les administrateurs peuvent écrire, car quiconque peut modifier le programme décide de ce que fait le hook.
Un hook qu’Infinitary ne peut pas exécuter tel qu’il est écrit arrête chaque action qu’il couvre, pour qu’une erreur ne laisse jamais passer une action : un programme ou un script nommé sans son chemin absolu, un fichier du dossier du projet, un `matcher` qui n’est pas une expression régulière, ou un `timeout` qui n’est pas entre 1 et 600 secondes.
Infinitary ne lit pas le filtre `if` de Claude Code, donc un hook qui en a un s’exécute à chaque action que couvre son `matcher`.

Les hooks de chaque endroit sont réunis, et chaque hook s’exécute une seule fois, quel que soit le nombre d’endroits qui le nomment.
Un endroit qui ne peut pas être lu n’ajoute aucun hook et active `allowManagedHooksOnly`.
Quand une tâche s’exécute sur un autre ordinateur de la personne, les hooks de la stratégie propre à cet ordinateur s’y exécutent aussi.
Sur Claude, un hook que les réglages gérés de Claude Code contiennent aussi est laissé à Claude Code, qui l’exécute une fois selon ses propres règles, à côté des hooks de la personne plutôt qu’avant eux.

Chaque exemple contient les deux clés : dans le profil Mac, supprimez les deux lignes du commentaire qui les entoure ; sous Windows, activez **Run your organization's hooks** (exécuter les hooks de votre organisation), avec les hooks en texte JSON sur une seule ligne, et **Run only your organization's hooks** (n’exécuter que les hooks de votre organisation) ; avec les fichiers, ajoutez `hooks.json` à `managed-policy.d`.
Remplacez la commande de l’exemple par le chemin du programme que vous avez installé, car tant qu’aucun programme ne s’y trouve, le hook d’exemple arrête chaque commande shell.

## N’autoriser que certains serveurs MCP {#allow-only-some-mcp-servers}

`allowedMcpServers` liste les serveurs MCP qui peuvent tourner, et `deniedMcpTools` liste les outils que l’équipage ne peut pas y appeler, dans les formes d’entrée des réglages gérés de Claude Code.
Une entrée désigne un serveur par `serverUrl`, une adresse où `*` remplace n’importe quelle suite de caractères, ou par `serverCommand`, le programme et ses arguments exactement tels qu’ils s’exécutent.
Un `serverUrl` est comparé par schéma, hôte, port et chemin séparément : un `*` dans l’hôte n’atteint jamais le chemin, et ni la casse de l’hôte ni un port par défaut écrit comme `:443` ne changent rien.
Un motif sans chemin couvre tous les chemins de son serveur, et un motif sans port seulement le port par défaut du schéma, écrivez donc `:*` pour n’importe quel port ; un motif sans `://`, comme `*`, est comparé à l’adresse entière, donc son `*` atteint le chemin.

```json
{
  "allowedMcpServers": [
    { "serverUrl": "https://mcp.notion.com/*" },
    { "serverUrl": "https://*.googleapis.com/*" },
    { "serverCommand": ["npx", "-y", "@modelcontextprotocol/server-memory"] }
  ],
  "deniedMcpTools": [
    { "serverUrl": "https://mcp.example.com/*", "tools": ["delete_page"] }
  ]
}
```

Quand plusieurs emplacements définissent `allowedMcpServers`, un serveur ne tourne que si chaque liste le nomme ; une liste vide n’en autorise aucun, pas plus qu’un emplacement illisible.
Un outil qu’un emplacement refuse est refusé.
Un nom d’outil peut aussi contenir `*` : `delete_*` refuse tout outil dont le nom commence par `delete_`.
Notion, Linear, Atlassian, Slack et les services de Google se connectent aussi par des serveurs MCP, reconnus par des adresses comme `https://mcp.slack.com/mcp` et `https://gmailmcp.googleapis.com/mcp/v1`.
Tant que `allowedMcpServers` est défini, une commande qui définit `PATH` ou une variable qui charge un autre code, comme `NODE_OPTIONS`, `LD_PRELOAD` ou `DYLD_INSERT_LIBRARIES`, est refusée, pour qu’une commande listée n’exécute que son propre programme.
Un serveur que la liste omet ne peut pas être ajouté, et un serveur ajouté plus tôt s’arrête et affiche **Bloqué par votre organisation**, en gardant ses clés et sa connexion, jusqu’à ce que la personne le retire ou que vous l’autorisiez.
La ligne de Google affiche **Bloqué par votre organisation** quand la liste n’autorise aucun des services de Google, et sa connexion est conservée ; tant que la liste en autorise certains, les actions de l’équipage sur les autres sont refusées.
Sous Windows, écrivez chaque entrée sous forme de texte JSON sur une ligne à part, comme `{"serverUrl":"https://mcp.notion.com/*"}`.
Infinitary ne lit que ces clés : `allowedMcpServers` et `deniedMcpServers` dans les réglages gérés de Claude Code limitent Claude Code, pas Infinitary.

## Limiter ce qu’ouvre le navigateur de l’équipage {#limit-what-the-crews-browser-opens}

Cinq clés de plus limitent le navigateur de l’équipage sur l’ordinateur où il tourne, sans le désactiver.
Une tâche sur un autre ordinateur de la personne suit aussi pour ces clés la plus stricte entre la stratégie de cet ordinateur et celle de l’ordinateur où vit le second, comme pour toute autre clé.

| Clé | Ce qu’elle fait |
| --- | --- |
| `browserBlockedUrls` | Une liste d’adresses qu’aucune page ni aucun cadre du navigateur de l’équipage n’ouvre. |
| `browserAllowedUrls` | Une liste des seules adresses qu’une page ou un cadre ouvre. Une adresse que les deux listes nomment reste bloquée. |
| `browserRequestHeaders` | Des en-têtes que le navigateur ajoute à chaque requête vers les adresses que nomme chaque règle. |
| `disableBrowserDownloads` | `true` empêche le navigateur d’enregistrer tout fichier qu’un site web propose. |
| `disableBrowserHttpOverride` | `true` retire **Ouvrir en http**, si bien que le navigateur n’ouvre jamais un site web public en http simple. |

Écrivez chaque adresse comme le fait la stratégie `URLBlocklist` de Chrome, pour qu’une liste que vous tenez pour Chrome puisse être collée telle quelle :

- `example.com` couvre ce site et chaque nom sous lui, avec n’importe quel schéma et chemin ;
- `.example.com`, avec un point au début, ne couvre que `example.com` lui-même ;
- `https://*` couvre chaque adresse https, et `*` chaque adresse ;
- `example.com:8443` ne couvre que ce port, et `example.com/admin` ce chemin et chaque chemin sous lui.

`*.example.com` ne correspond à rien, comme dans Chrome ; écrivez plutôt `example.com`.
Une adresse avec une requête, ou une adresse `file:`, est listée dans les Réglages comme une adresse que cette version ne lit pas, et ne correspond à rien.

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

Les listes jugent les pages et les cadres que le navigateur ouvre, comme le fait la liste de Chrome : une image ou un script qu’une page charge depuis une adresse bloquée se charge quand même.
Quand plusieurs endroits fixent une liste bloquée, chaque adresse que l’un d’eux liste est bloquée.
Quand plusieurs endroits fixent une liste autorisée, seules les adresses que chacun liste restent autorisées, donc écrivez les mêmes entrées dans chacun.
Une liste autorisée tient aussi le navigateur à l’écart des pages propres à cet ordinateur, comme un serveur de développement ou un aperçu qu’une tâche sert ; listez `localhost` et `127.0.0.1` pour les garder.
Chrome est souvent configuré avec une `URLBlocklist` de `*` et des exceptions dans `URLAllowlist` ; ici, une adresse qu’une liste bloquée nomme reste bloquée, donc mettez ces exceptions dans `browserAllowedUrls` seule et laissez `*` hors de `browserBlockedUrls`.
Un endroit illisible désactive le navigateur de l’équipage.

### Limiter les connexions aux comptes de votre organisation {#keep-sign-ins-to-your-organizations-accounts}

Plusieurs services de connexion limitent un navigateur aux propres comptes de votre organisation quand chaque requête qui leur est adressée porte un en-tête qui nomme ces comptes.
Chaque règle de `browserRequestHeaders` est un objet avec les adresses où elle va (`urls`, écrites comme ci-dessus), le `name` de l’en-tête et sa `value` :

```json
{
  "browserRequestHeaders": [
    {
      "urls": ["google.com"],
      "name": "X-GoogApps-Allowed-Domains",
      "value": "example.com,example.org"
    }
  ]
}
```

| Service | En-tête et valeur | Adresses | Page de l’éditeur |
| --- | --- | --- | --- |
| Restrictions de locataire v2 de Microsoft Entra | `sec-Restrict-Tenant-Access-Policy` : `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net`, `.login.live.com` et les autres hôtes de connexion que Microsoft liste | [Configurer les restrictions de locataire v2](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Restrictions de locataire v1 de Microsoft Entra | `Restrict-Access-To-Tenants` : les domaines ou identifiants de vos locataires, séparés par des virgules ; et `Restrict-Access-Context` : l’identifiant de votre annuaire | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net` | [Restreindre l’accès à un locataire](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains` : vos domaines, séparés par des virgules | `google.com` | [Bloquer l’accès aux comptes personnels](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester` : l’identifiant de votre espace de travail ou de votre organisation ; et `X-Slack-Allowed-Workspaces` : les identifiants des espaces de travail ou organisations autorisés, séparés par des virgules | `slack.com` | [Approuver des espaces de travail Slack pour votre réseau](https://slack.com/help/articles/360024821873) |
| Dropbox | L’en-tête et la valeur que Dropbox donne à votre équipe pour le contrôle réseau | Les adresses que Dropbox nomme | [Contrôle réseau](https://help.dropbox.com/security/network-control) |

Le contrôle réseau de Dropbox fait partie de ses offres professionnelles, et Dropbox donne l’en-tête à chaque équipe plutôt que de le nommer sur sa page, donc demandez les deux à Dropbox avant d’écrire la règle.
Un service qui a besoin de deux en-têtes prend deux règles avec les mêmes adresses.

Les règles de tous les endroits s’additionnent.
Quand deux règles donnent à un en-tête des valeurs différentes pour la même adresse, le navigateur n’ouvre rien à cette adresse, puisque envoyer l’une ou l’autre valeur assouplirait l’autre, et les Réglages nomment l’en-tête et ses adresses.
Le navigateur fixe lui-même certains en-têtes, comme `Host` et `Cookie`, et une règle qui en nomme un rend son endroit illisible.

Sur un Mac, écrivez chaque règle comme un `<dict>` dans un `<array>` ; dans un fichier, comme les objets ci-dessus ; sous Windows, comme le texte JSON d’une règle dans chaque valeur numérotée d’une sous-clé `browserRequestHeaders`, comme s’écrivent les stratégies de liste de Chrome, ou comme un seul `REG_SZ` contenant tout le tableau JSON.
Les listes bloquée et autorisée s’écrivent comme toute autre liste : un `<array>` d’éléments `<string>` sur un Mac, et un `REG_MULTI_SZ` ou une sous-clé de valeurs numérotées sous Windows.

## Télécharger les exemples {#download-the-samples}

Chaque exemple met les cinq interrupteurs à `true`, n’autorise que **Revue automatique** et **Demander d’abord**, et donne une règle d’exemple dans chaque liste de revue.
Supprimez une clé, ou mettez un interrupteur à `false`, pour laisser cette partie active, et remplacez les règles d’exemple par les vôtres.
Chacun contient aussi un exemple des hooks de votre organisation, mis à part du reste jusqu’à ce que vous installiez le programme qu’il exécute ([Exécuter les hooks de votre organisation](#run-your-organizations-hooks)).

- [Profil de configuration Mac](/policy/infinitary.mobileconfig) (`infinitary.mobileconfig`)
- [Modèle d’administration Windows](/policy/Infinitary.admx) (`Infinitary.admx`) et [son fichier de langue anglaise](/policy/en-US/Infinitary.adml) (`en-US/Infinitary.adml`)
- [Fichier de stratégie](/policy/managed-policy.json) (`managed-policy.json`), et pour son dossier `managed-policy.d` un [fichier de hooks](/policy/managed-policy.d/hooks.json), un [fichier d’adresse de stratégie](/policy/managed-policy.d/policy-address.json) et un [fichier de liste d’accès à distance](/policy/managed-policy.d/remote-access.json) qui autorise les téléphones et le travail sur d’autres ordinateurs

## Où se trouve la stratégie {#where-the-policy-lives}

Infinitary lit chacun des endroits ci-dessous qui contient une stratégie, à chaque démarrage et de nouveau dans les 30 secondes suivant un changement, sans redémarrage.
Rien dans le dossier personnel de la personne ni dans les données propres à Infinitary n’est jamais lu comme une stratégie.

| Ordinateur | Endroit | Qui l’écrit |
| --- | --- | --- |
| Mac | Un profil de configuration avec une charge utile de réglages pour `com.getinfinitary.infinitary`, que macOS garde dans `/Library/Managed Preferences` | Votre service de gestion des appareils, ou un administrateur qui installe le profil |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` et `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | La stratégie de groupe, ou tout outil de gestion qui importe des modèles d’administration ou fixe des valeurs de registre |
| Mac | `managed-policy.json` dans `/Library/Application Support/Infinitary` | Un administrateur |
| Windows | `managed-policy.json` dans `C:\ProgramData\Infinitary` | Un administrateur |
| Linux | `managed-policy.json` dans `/etc/infinitary` | Un administrateur |

À côté de `managed-policy.json`, chaque fichier `.json` d’un dossier `managed-policy.d` est lu aussi, pour que vous puissiez ajouter une stratégie par morceaux.

### Sur un Mac {#on-a-mac}

Téléversez `infinitary.mobileconfig` dans votre service de gestion des appareils comme profil personnalisé, et attribuez-le aux Mac que vous gérez.
La charge utile de réglages du profil a le type `com.getinfinitary.infinitary`, et ses clés sont celles ci-dessus : chaque interrupteur `<true/>` ou `<false/>`, `allowedApprovalModes` un `<array>` de modes en `<string>`, `autoReview` un `<dict>` dont les clés sont les noms des listes, chacune un `<array>` de règles en `<string>`, et `hooks` un `<dict>` dont les clés sont les événements, chacun un `<array>` de groupes en `<dict>`.
Pour l’essayer sur un seul Mac, ouvrez le fichier, puis approuvez-le dans Réglages Système → **Général** → **Gestion des appareils** avec le mot de passe d’un administrateur.
Un profil installé pour un seul compte ne s’applique qu’à ce compte.

### Sous Windows {#on-windows}

Copiez `Infinitary.admx` dans `C:\Windows\PolicyDefinitions` et `Infinitary.adml` dans `C:\Windows\PolicyDefinitions\en-US`, ou dans le magasin central de votre domaine.
Les stratégies apparaissent alors sous **Modèles d’administration** → **Infinitary**, à la fois sous Configuration ordinateur et sous Configuration utilisateur.
**Activé** écrit la valeur `1`, qui désactive sa partie, et **Désactivé** écrit `0`, qui ne désactive rien.
**Limit the crew's approval modes** (limiter les modes d’approbation de l’équipage) prend les modes autorisés à raison d’un par ligne, **Automatic review rules** (règles de revue automatique) prend les règles de chaque liste à raison d’une par ligne, et **Run your organization's hooks** (exécuter les hooks de votre organisation) prend les hooks en texte JSON sur une seule ligne, comme le montre son explication.
Sans les modèles, fixez vous-même chaque interrupteur comme `REG_DWORD` valant `1` sous l’une ou l’autre clé de stratégie, `allowedApprovalModes` comme `REG_MULTI_SZ` de modes, `autoReview` comme une sous-clé qui contient, pour chaque liste, un `REG_MULTI_SZ` de règles nommé d’après la liste, et `hooks` comme `REG_SZ` qui contient le texte JSON des hooks.

### Sous Linux, ou sous forme de fichier sur n’importe quel ordinateur {#on-linux-or-as-a-file-on-any-computer}

Placez `managed-policy.json` dans le dossier correspondant au système de l’ordinateur, par exemple sous Linux :

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

Le fichier est un objet JSON des clés ci-dessus : chaque interrupteur `true` ou `false`, `allowedApprovalModes` un tableau de modes, `autoReview` un objet des quatre listes, chacune un tableau de règles, et `hooks` un objet d’événements, comme les réglages de Claude Code l’écrivent.
Ne laissez le dossier et ses fichiers modifiables que par les administrateurs, car quiconque peut supprimer un fichier de stratégie peut la lever.
Sous Windows, créez vous-même `C:\ProgramData\Infinitary` et ne donnez aux utilisateurs standard qu’un accès en lecture, car sinon n’importe quel compte peut créer ce dossier et posséder ce qu’il contient.

## La valeur la plus stricte l’emporte {#the-strictest-value-wins}

Quand plusieurs endroits fixent une clé, la valeur la plus stricte l’emporte : une partie est désactivée dès qu’un endroit la désactive.
Un endroit qui met une clé à `false` ne réactive jamais ce qu’un autre endroit a désactivé, si bien que la seule façon de lever un réglage est de le supprimer de chaque endroit qui le fixe.
Pour `allowedApprovalModes`, un mode ne reste autorisé que si chaque endroit qui fixe la clé le liste, `autoReview` réunit les règles de chaque endroit, et `hooks` réunit les hooks de chaque endroit.

Un endroit qui contient une stratégie mais ne peut pas être lu en entier, comme un fichier qui n’est pas du JSON valide ou une valeur du mauvais type, compte comme désactivant chaque partie et n’autorise que **Demander d’abord**.
Les Réglages le nomment, pour que vous voyiez quel endroit corriger.

## Servir la stratégie depuis votre propre adresse {#serve-the-policy-from-your-own-address}

Au lieu d’envoyer un nouveau profil ou fichier à chaque fois, vous pouvez servir la stratégie depuis une adresse HTTPS à vous, signée avec une clé que vous seul détenez.
Un endroit sur l’ordinateur nomme l’adresse avec trois clés :

| Clé | Contient |
| --- | --- |
| `policyAddress` | L’adresse, en `https` uniquement, sans nom d’utilisateur ni mot de passe. |
| `policyKeys` | Une à quatre clés publiques Ed25519, en base64, qui peuvent signer la stratégie. |
| `policyRefreshMinutes` | La fréquence à laquelle l’adresse est relue, de 15 à 1440 minutes ; 60 en son absence. |

Chaque exemple les contient : dans le profil Mac, supprimez les deux lignes du commentaire qui les entoure ; sous Windows, activez **Read the policy from an address** (lire la stratégie depuis une adresse) ; avec les fichiers, ajoutez `policy-address.json` à `managed-policy.d`.
Sous Windows, **Désactivé** ou **Non configuré** ne lit aucune adresse, et chaque autre stratégie que vous définissez s’applique toujours.
Remplacez l’adresse et la clé de l’exemple par les vôtres, car personne ne détient la moitié privée de la clé d’exemple et sa stratégie ne s’applique jamais.

### Ce que l’adresse répond {#what-the-address-answers}

L’adresse répond un objet JSON de deux valeurs en base64 : `policy`, les octets exacts de la stratégie, et `signature`, la signature Ed25519 de ces octets.
La stratégie est un objet JSON qui contient `serial`, un nombre entier qui ne diminue jamais, une heure `expires` facultative, et n’importe quelle clé ci-dessus :

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

Pour créer une clé et signer une stratégie avec OpenSSL 3 :

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

Servez `answer.json` à l’adresse, et gardez la clé de signature hors des ordinateurs que vous gérez.
Fixez une deuxième clé pour passer à une nouvelle sans interruption.

### Comment chaque ordinateur la lit {#how-each-computer-reads-it}

Chaque ordinateur lit l’adresse au démarrage d’Infinitary, puis toutes les `policyRefreshMinutes`, sans rien dans la requête qui nomme l’ordinateur ou la personne.
Il se connecte directement, sans proxy, et ne suit pas de redirection.
Il n’applique une copie que si une clé fixée vérifie sa signature, que son numéro de série n’est pas inférieur au dernier appliqué et qu’elle n’a pas expiré, et il garde la dernière copie valide, qui s’applique encore tant que l’adresse est injoignable, jusqu’à son `expires`.
Avant la première copie valide, et quand une réponse est mal signée, plus ancienne ou expirée, l’adresse compte comme illisible, ce qui désactive chaque partie.

Pour un déploiement par étapes, donnez à chaque groupe d’ordinateurs un profil ou un fichier qui nomme sa propre adresse.

## Ce que voient les personnes sur un ordinateur géré {#what-people-see-on-a-managed-computer}

Réglages → **Général** affiche **Défini par votre organisation**, uniquement sur un ordinateur que vous gérez, avec une ligne pour chaque clé que vous fixez et l’endroit d’où elle vient.
Rien n’y peut être modifié dans l’app.
Un endroit illisible, ainsi que les clés ou valeurs que cette version ne connaît pas, ont chacun leur propre ligne.

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="Réglages, Général, avec Défini par votre organisation entre Réinitialiser Infinitary et Partage : Navigateurs des tâches et Connexions depuis d’autres appareils affichent tous deux Désactivé, depuis le profil de configuration." width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="Réglages, Général, avec Défini par votre organisation entre Réinitialiser Infinitary et Partage : Navigateurs des tâches et Connexions depuis d’autres appareils affichent tous deux Désactivé, depuis le profil de configuration." width="984" height="492" />

- Avec le navigateur de l’équipage désactivé, une tâche n’a pas d’onglet **Navigateur**, et un équipier qui demande un navigateur apprend que votre organisation l’a désactivé.
  Les connexions aux sites web gardées d’avant restent listées dans les Réglages, avec **Retirer** toujours proposé.
- Avec l’accès à distance désactivé, Réglages → **Appareils** indique que votre organisation l’a désactivé, et ne propose aucun moyen de jumeler.
  Les appareils jumelés restent listés, et se reconnectent une fois la stratégie levée, sans nouveau jumelage.
  L’iPhone ou l’iPad de la personne affiche cet ordinateur comme hors de portée.
- Quand seuls certains types de connexion à distance sont autorisés, Réglages → **Appareils** nomme les types que votre organisation autorise et ne propose d’ajouter que ceux-là.
  L’interrupteur **Peut contrôler votre second** ou **Peut prendre du travail** d’un ordinateur jumelé apparaît désactivé quand son type est laissé de côté, avec votre organisation pour raison.
- Avec les Diagnostics désactivés, leur ligne dans Réglages → **Général** affiche **Désactivé**, avec l’endroit qui le fixe, à la place de l’interrupteur.
- Avec les rapports d’utilisation désactivés, leur ligne dans Réglages → **Intelligence** affiche **Désactivé** de la même façon, et ne propose que **Retirer** pour une connexion déjà enregistrée.
- Avec un accord obligatoire, sa ligne nomme la règle, et chaque accord en cours est listé avec **Retirer tous les accords** à côté.
- Avec les modes d’approbation limités, **Actions de l’équipage** dans Réglages → **Général** propose chaque mode mais ne laisse la personne choisir qu’un mode autorisé, et indique dans quel mode l’équipage travaille quand son choix n’est pas autorisé.
  **Défini par votre organisation** liste les modes autorisés et le nombre de règles de chaque liste de revue.
- Avec des hooks fixés, **Hooks** dans Réglages → **Général** liste les hooks de votre organisation sous **Défini par votre organisation**, en lecture seule, chacun avec sa commande, son délai, l’endroit d’où il vient et s’il s’exécute.
  Quand seuls les hooks de votre organisation sont autorisés, **Hooks** affiche **Désactivé** avec l’endroit qui le fixe, et les hooks propres à la personne ne peuvent être ni activés ni modifiés.

Voir [Réglages](/fr/settings/#general) pour le reste de Général, et [Ce qui quitte votre ordinateur](/fr/what-leaves-your-computer/) pour ce que chaque partie envoie.

## Ce que les interrupteurs laissent de côté {#what-the-switches-leave-out}

- Le shell d’un équipier peut toujours lancer une commande qui ouvre le navigateur par défaut de la personne, comme `open` sur un Mac ou `xdg-open` sous Linux.
- Les outils de récupération web et de recherche web de Claude lui-même, et toute commande réseau que lance le shell d’un équipier, continuent de fonctionner avec le navigateur de l’équipage désactivé.
- Les liens et les connexions que la personne ouvre continuent de s’ouvrir dans son navigateur par défaut.
- L’app iPhone et iPad ne lit aucune stratégie qui lui soit propre : elle affiche un ordinateur dont l’accès à distance est désactivé comme hors de portée, sans nommer la stratégie.
- Avec l’accès à distance désactivé, l’ordinateur joint toujours les fournisseurs d’IA que vous utilisez et les hébergeurs des projets, et recherche toujours les mises à jour.

## Envoyer l’utilisation, les erreurs et un journal d’audit à votre collecteur {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary envoie au collecteur OpenTelemetry de votre organisation ce qu’il vous faut pour le faire tourner sur de nombreux ordinateurs : l’utilisation de chaque fournisseur d’IA, les erreurs, un signal de vie, et un journal d’audit de ce que l’équipage a fait en dehors des projets de la personne.
Il n’a pour cela aucun réglage qui lui soit propre : il lit la configuration des rapports dans les réglages gérés de Claude Code, le fichier qu’un administrateur utilise déjà pour recueillir les rapports de Claude Code lui-même.
Il lit ce fichier lui-même, si bien qu’un ordinateur sur lequel personne n’utilise Claude Code ni ne s’y connecte envoie aussi ses rapports.
Rien dans les réglages propres à la personne ne passe outre, et elle ne peut pas le retirer dans l’app.

Chaque ordinateur lit ses propres réglages gérés et envoie ses propres erreurs, son signal de vie et ses événements d’audit.
L’ordinateur où vit le second envoie l’utilisation de chaque tâche, y compris des tâches qu’il fait tourner sur les autres ordinateurs de la personne.
Réglages → **Général** nomme l’hôte de votre collecteur sous **Défini par votre organisation**.

### Le fichier de réglages gérés {#the-managed-settings-file}

Placez le fichier là où Claude Code lit ses réglages gérés sur chaque système :

| Ordinateur | Endroit |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

Infinitary lit les mêmes réglages quand votre service de gestion des appareils les livre d’une autre façon que Claude Code lit, comme un profil Mac pour `com.anthropic.claudecode` ou le registre Windows.
Téléchargez un exemple pour commencer :

- [Réglages gérés pour un Mac ou Linux](/policy/claude-code/managed-settings.json) (`claude-code/managed-settings.json`)
- [Réglages gérés pour Windows](/policy/claude-code/windows/managed-settings.json) (`claude-code/windows/managed-settings.json`)

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com:4318",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_RESOURCE_ATTRIBUTES": "department=engineering"
  },
  "otelHeadersHelper": "/usr/local/bin/otel-headers"
}
```

| Clé | Ce qu’elle fait |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` active les rapports. |
| `OTEL_METRICS_EXPORTER` | `otlp` envoie les compteurs d’utilisation et le signal de vie. |
| `OTEL_LOGS_EXPORTER` | `otlp` envoie l’enregistrement de chaque appel d’IA, les erreurs et le journal d’audit. Sans elle, aucune erreur ni aucun événement d’audit n’est envoyé. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` ou `grpc`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | L’adresse de votre collecteur. La clé propre à chaque signal, comme `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, fonctionne aussi. |
| `OTEL_LOG_TOOL_DETAILS` | `1` ajoute au journal d’audit les adresses complètes, les commandes et les entrées des intégrations, et aux erreurs leurs messages. Omettez-la pour n’envoyer que les sites et les noms. |
| `OTEL_RESOURCE_ATTRIBUTES` | Vos propres étiquettes, comme une équipe, sur chaque enregistrement. |
| `otelHeadersHelper` | Une commande qui affiche les en-têtes que demande votre collecteur, comme un jeton. |

Le client de Claude Code lui-même lit le même fichier et envoie ses propres rapports, si bien que le travail de chaque fournisseur arrive sous les mêmes noms.
Un fichier de réglages gérés qui utilise `policyHelper` n’envoie rien depuis Infinitary, puisque ce que décide cet assistant ne lui est jamais connu.

### Garder le jeton du collecteur hors du fichier {#keep-the-collectors-token-out-of-the-file}

Le fichier de réglages gérés doit être lisible par chaque compte qui utilise l’ordinateur, si bien qu’un jeton qui y est écrit, par exemple dans `OTEL_EXPORTER_OTLP_HEADERS`, peut être lu par chaque compte local.
Utilisez plutôt `otelHeadersHelper` : une commande qui affiche un objet JSON d’en-têtes, comme `{"Authorization": "Bearer …"}`.
Infinitary la lance comme le fait Claude Code, au premier envoi puis toutes les 29 minutes, si bien qu’elle peut fournir un jeton de courte durée.
Faites-lui prendre son jeton à un endroit que seuls les bons comptes peuvent lire, comme votre service de gestion des appareils ou le propre certificat de l’ordinateur, plutôt que dans un fichier que chaque compte peut lire.
Claude Code n’utilise les en-têtes de la commande qu’avec `http/protobuf` et `http/json` ; gardez donc le protocole des exemples si vous en utilisez une.

### Ce qui arrive {#what-arrives}

Chaque enregistrement porte `infinitary.computer` (`home` pour l’ordinateur où vit le second, `work` pour un ordinateur qui fait tourner ses tâches), le nom de l’ordinateur dans `host.name`, le compte sous lequel tourne Infinitary dans `user.name`, et l’adresse e-mail de connexion à Claude Code de la personne dans `user.email` quand il y en a une.

- **Utilisation** : les métriques `claude_code.cost.usage` et `claude_code.token.usage` et un enregistrement de journal `claude_code.api_request` pour chaque appel d’IA, chacun avec son `provider`, comme Claude Code nomme les siens.
- **Erreurs** : un enregistrement de journal `infinitary.error` pour chaque étape échouée du second ou d’un équipier, chaque tâche qui se termine en échec, et chaque plantage des processus propres à Infinitary, avec `error.source`, `error.kind`, le rôle, le fournisseur et le modèle.
  Avec `OTEL_LOG_TOOL_DETAILS` activée, il ajoute le `message` de l’erreur, avec les clés masquées et coupé à 1 000 caractères.
- **Signal de vie** : la métrique `infinitary.heartbeat` toutes les 5 minutes, et `infinitary.report.waiting` (« Repérer un ordinateur qui cesse d’envoyer ses rapports » ci-dessous).
- **Événements d’audit** : des enregistrements de journal nommés ci-dessous.

### Les événements d’audit {#the-audit-events}

Chaque événement d’audit est un enregistrement de journal dont le corps est son nom, comme le sont les événements de Claude Code lui-même, avec `event.name` et `event.timestamp`.
Chacun porte aussi :

| Champ | Contient |
| --- | --- |
| `infinitary.audit.id` | Un identifiant par événement, le même sur chaque collecteur qu’il atteint, pour qu’un doublon puisse être écarté. |
| `infinitary.task.id`, `infinitary.task.key` | La tâche à laquelle il appartient. |
| `infinitary.role` | `firstmate` ou `crewmate`. |
| `infinitary.harness` | `pi`, `claude` ou `antigravity`. |

Les événements et leurs propres champs, et ce que `OTEL_LOG_TOOL_DETAILS` ajoute à chacun :

- `infinitary.browser.page` : chaque page que le navigateur de l’équipage a ouverte ou s’est vu refuser.
  Il porte le site dans `url.domain`, `browser.outcome` (`opened` ou `refused`) et, pour un refus, la raison dans `browser.refusal`.
  Le réglage ajoute l’adresse complète dans `url.full`.
- `infinitary.browser.download` : chaque téléchargement, une fois à son début et une fois à sa fin (`download.phase`).
  Il porte `url.domain`, `file.size`, `download.outcome` (`completed`, `cancelled`, `interrupted` ou `not-saved`) et, à la fin d’un téléchargement terminé, le SHA-256 du fichier dans `file.hash.sha256`.
  Le réglage ajoute `url.full` et le nom du fichier dans `file.name`.
- `infinitary.integration.call` : chaque appel d’intégration.
  Il porte `integration.kind`, `integration.connection`, `integration.action`, `integration.effect` (`reads`, `changes` ou `sends`), `integration.caller`, le oui qui l’a laissé s’exécuter dans `integration.approval`, et `integration.outcome` (`ran`, `refused`, `unknown` ou `asked`).
  Le réglage ajoute l’entrée de l’appel dans `integration.input`, coupée à 2 000 caractères.
- `claude_code.tool_result` avec `tool_name` `Bash` : chaque commande shell que le second ou un équipier a demandée, comme Claude Code envoie les siennes.
  Il porte `tool_use_id`, `success`, `duration_ms`, `tool_parameters` avec le nom du programme dans `bash_command`, et le code de sortie dans `infinitary.shell.exit_code` quand il est connu.
  Le réglage ajoute la commande complète et sa description à `tool_parameters` dans `full_command` et `description`, de même qu’à `tool_input`, et le dossier relatif au projet dans `infinitary.shell.folder` ; la commande est coupée à 2 000 caractères.
- `infinitary.shell.job_end` : une commande qui a continué de tourner en arrière-plan, quand elle se termine.
  Il porte `tool_use_id`, `infinitary.shell.job_id`, `infinitary.shell.exit_code`, `success` et `duration_ms`.

Les clés, jetons et mots de passe qu’Infinitary reconnaît sont masqués avant toute coupe, et le nom d’utilisateur et le mot de passe d’une adresse sont retirés.
Une tâche qui tourne sur Claude n’envoie aucun `claude_code.tool_result` d’Infinitary : le client de Claude Code lui-même en envoie un pour chacune de ses commandes, selon le même `OTEL_LOG_TOOL_DETAILS`.

### Transmettre les événements d’audit à votre SIEM {#forward-audit-events-to-your-siem}

Votre collecteur peut envoyer les événements d’audit à votre SIEM d’après leurs noms, et tout le reste à votre outil d’observabilité.
Cet [exemple d’OpenTelemetry Collector](/policy/otel-collector.yaml) (`otel-collector.yaml`), pour la distribution contrib du collecteur, fait exactement cela :

```yaml
processors:
  filter/audit-events:
    error_mode: ignore
    logs:
      log_record:
        - >-
          not (body == "infinitary.browser.page"
          or body == "infinitary.browser.download"
          or body == "infinitary.integration.call"
          or body == "claude_code.tool_result"
          or body == "infinitary.shell.job_end")

service:
  pipelines:
    logs/siem:
      receivers: [otlp]
      processors: [filter/audit-events, batch]
      exporters: [otlphttp/siem]
```

Le filtre ne garde que les événements d’audit dans le pipeline du SIEM, tandis que les autres pipelines reçoivent toujours chaque enregistrement.
`claude_code.tool_result` porte aussi les autres outils que signale le client de Claude Code lui-même ; pour ne garder que les commandes shell, écrivez cette ligne sous la forme `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`.
Remplacez les adresses de l’exemple par les vôtres, et définissez `SIEM_TOKEN` là où tourne le collecteur.

### Repérer un ordinateur qui cesse d’envoyer ses rapports {#notice-a-computer-that-stops-reporting}

Chaque ordinateur envoie `infinitary.heartbeat` au démarrage d’Infinitary puis toutes les 5 minutes, avec `host.name`, `user.name`, la version dans `infinitary.version`, une empreinte de la stratégie qu’il lit dans `infinitary.policy.digest` et les parties que la stratégie désactive dans `infinitary.policy.on`.
Déclenchez une alerte pour un ordinateur dont le signal de vie s’arrête plus longtemps que vous ne vous attendez à ce qu’un ordinateur soit en veille ou éteint, et pour une empreinte qui diffère du reste de son groupe, signe d’une stratégie que quelqu’un a modifiée ou retirée.

Quand votre collecteur est injoignable, Infinitary garde sur l’ordinateur ce qu’il enverrait, jusqu’à 7 jours ou 100 Mo, l’envoie dès que le collecteur répond, puis envoie un `infinitary.error` avec `error.kind` `report_dropped` qui compte ce qu’il a dû laisser tomber.
`infinitary.report.waiting` compte les lots en attente, si bien qu’un trou suivi d’une rafale signale une panne, et non un ordinateur devenu silencieux.
Après une minute d’envois échoués, Réglages → **Utilisation** indique à la personne que les rapports n’atteignent pas votre collecteur.

### Ce que le journal d’audit laisse de côté {#what-the-audit-log-leaves-out}

- Les processus enfants d’une commande, comme ce que lance un script : le journal consigne chaque commande que le second ou un équipier a demandée.
- Tout ce que fait la personne pendant qu’elle a la main sur le navigateur de l’équipage, comme se connecter à un site.
- Les demandes, les réponses et les titres des tâches. Le client de Claude Code lui-même suit `OTEL_LOG_USER_PROMPTS` comme d’habitude.
- Un ordinateur dont les réglages gérés utilisent `policyHelper`, et un ordinateur dont les réglages gérés n’envoient aucun journal.
- Un cadre à l’intérieur d’une page, et un passage à `about:blank`.
- Un appel d’intégration refusé avant d’avoir été vérifié, comme un appel pour une connexion qui n’existe pas.
- La fin d’une commande en arrière-plan arrêtée quand sa tâche se termine.
- Les utilisations des Secrets et les fusions : Secrets garde son propre historique des utilisations.

## Infinitary est son propre environnement d’exécution {#infinitary-is-its-own-harness}

Infinitary est l’environnement d’exécution dans lequel travaillent son second et son équipage.
Il fait tourner des modèles par d’autres programmes — Pi à l’intérieur d’Infinitary, et les programmes Claude Code et Antigravity que la personne a installés — mais il ne confie pas l’équipage à la stratégie propre de chaque programme.
Vous fixez les règles de l’équipage à un seul endroit, la stratégie de cette page, et les mêmes règles valent quel que soit le modèle ou le fournisseur sur lequel une tâche tourne.

### Reprendre une stratégie Claude Code ou Codex {#carry-over-a-claude-code-or-codex-policy}

Chaque contrôle ci-dessous correspond au réglage Claude Code ou Codex placé à côté, pour qu’une stratégie existante puisse être réécrite ici.

- **Où vous fixez les règles**
  - Infinitary : la stratégie de cette page, sous forme de profil de configuration Mac, de stratégie de groupe Windows, de fichier de stratégie ou d’adresse de stratégie.
  - Claude Code : les réglages gérés, sous forme de `managed-settings.json`, de profil de gestion des appareils, de registre Windows ou de réglages gérés par serveur.
  - Codex : `requirements.toml` et la configuration gérée.
- **Comment les endroits se combinent**
  - Infinitary : la valeur la plus stricte de tous les endroits l’emporte, et un endroit illisible compte comme le plus strict.
  - Claude Code : le niveau géré passe avant tous les autres niveaux de réglages.
  - Codex : les exigences limitent ce que la configuration peut choisir.
- **Quels modes d’approbation sont autorisés**
  - Infinitary : `allowedApprovalModes`.
  - Claude Code : `permissions.disableBypassPermissionsMode` et `permissions.disableAutoMode`.
  - Codex : `allowed_approval_policies` et `allowed_approvals_reviewers`.
- **Quand l’équipage demande à une personne**
  - Infinitary : **Actions de l’équipage**, avec **Accès complet**, **Revue automatique** ou **Demander d’abord**, une carte pour tout ce qui est sensible ou coûteux, et le clic d’une personne pour chaque fusion.
  - Claude Code : les modes de permission (`defaultMode`) et les règles `ask`.
  - Codex : `approval_policy`.
- **Les règles du relecteur automatique**
  - Infinitary : `autoReview`.
  - Claude Code : `autoMode`, avec les mêmes quatre listes.
  - Codex : `guardian_policy_config` d’Auto-review.
- **Chaque action d’un équipier**
  - Infinitary : une vérification avant chaque action sur chaque modèle, où les lectures et les modifications dans la copie du projet propre à l’équipier s’exécutent, et où le mode d’approbation décide du reste.
  - Claude Code : les hooks `PreToolUse` et les règles de permission (`permissions.allow`, `ask` et `deny`).
  - Codex : la politique d’approbation et le bac à sable.
- **Les hooks qui vérifient chaque action**
  - Infinitary : `hooks`, sous la forme de Claude Code, et `allowManagedHooksOnly`, sur chaque modèle.
  - Claude Code : `hooks` et `allowManagedHooksOnly` dans les réglages gérés.
  - Codex : pas d’équivalent.
- **Ce que l’équipage peut toucher**
  - Infinitary : chaque équipier travaille dans sa propre copie du projet, et Infinitary n’a pas de bac à sable à lui.
  - Claude Code : `sandbox` et les règles de permission.
  - Codex : `allowed_permission_profiles` ou `allowed_sandbox_modes`.
- **Quels outils extérieurs sont atteints**
  - Infinitary : les intégrations, chaque action autorisée toujours, pour une tâche, une fois, ou demandée à chaque fois.
  - Claude Code : `allowedMcpServers` et `deniedMcpServers`.
  - Codex : `mcp_servers`.
- **Le navigateur de l’équipage et les connexions depuis d’autres appareils**
  - Infinitary : `disableBrowser` et `disableRemoteAccess`.
  - Claude Code et Codex : pas d’équivalent.
- **Quel modèle tourne**
  - Infinitary : les comptes que la personne connecte, et les modèles qu’Infinitary choisit parmi eux.
  - Claude Code : `model` et `availableModels`.
  - Codex : `model`.
- **Les relevés d’utilisation pour votre entreprise**
  - Infinitary : une configuration de rapports Claude Code dans les réglages gérés continue d’envoyer ses rapports, et `disableUsageConnection` désactive ceux propres à la personne.
  - Claude Code : les clés de rapport de `env` et `otelHeadersHelper`.
  - Codex : `otel`.

Les exigences de Codex ne sont pas lues : un modèle Codex tourne dans Infinitary, par Pi, où la stratégie de cette page est la seule.
Réécrivez ici une stratégie Codex existante ; tant que vous ne l’avez pas fait, un modèle Codex ne suit que la stratégie de cette page.

### Ce que Claude Code et Antigravity appliquent encore {#what-claude-code-and-antigravity-still-enforce}

Deux des programmes par lesquels Infinitary fait tourner des modèles sont des programmes complets avec leur propre stratégie d’entreprise, qu’ils appliquent dans chaque session quoi que demande Infinitary.
Un modèle sur l’un d’eux répond à deux stratégies, celle de cette page et celle de son programme ; un modèle par Pi ne répond qu’à celle de cette page.

- **Claude Code** lit ses réglages gérés dans chaque session : ses règles `deny` et `ask`, ses hooks, son bac à sable, ses listes de serveurs MCP, les règles `autoMode` de son mode auto et les modes de permission qu’il accepte.
  Infinitary ne lui demande qu’un mode que ces réglages autorisent : le contournement des permissions quand il est autorisé, sinon le mode auto, sinon le mode qui demande d’abord, où chaque action autre qu’une lecture ou une modification dans la copie du projet propre à l’équipier attend le oui de la personne sur une carte.
  Les réglages gérés par serveur peuvent n’atteindre Claude Code qu’après son démarrage : quand ils désactivent le contournement des permissions, le Claude Code d’un équipier passe au mode qu’ils autorisent et l’équipier continue de travailler.
  Une action que Claude Code retient pour une personne ne s’exécute qu’après le oui de la personne sur une carte.
  Quand votre stratégie Claude Code impose le mode auto, le propre relecteur de Claude décide de chaque action, avec vos règles `autoReview` qui lui sont passées comme son réglage `autoMode`, et le relecteur d’Infinitary n’est pas sollicité en plus, si bien que deux revues ne s’empilent jamais.
  Réglages → **Général** nomme une stratégie Claude Code qui désactive le contournement des permissions, et indique dans quel mode travaillent les équipiers Claude.
- **Antigravity** fait tourner sa propre boucle d’agent sous le compte Google de la personne et les conditions de Google.
  Il demande à Infinitary avant chaque action, et Infinitary répond à chacune par la même vérification que pour tout autre modèle, avec son propre relecteur en **Revue automatique**.
  Une action qu’Antigravity refuse de lui-même reste refusée.

Infinitary n’assouplit jamais la stratégie de l’un ou l’autre programme : il ne passe aucun réglage qui l’affaiblisse, et n’exécute jamais une action refusée par un autre chemin.
