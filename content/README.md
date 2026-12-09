# Modifier le contenu du jeu

Tout le contenu de BINATNA se trouve dans ce dossier. Vous pouvez le modifier sans toucher au code.

Après chaque modification, lancez :

```bash
npm run validate
```

Le script affiche le nombre de cartes par niveau. Il signale les erreurs (le jeu ne démarrera pas) et les traductions manquantes (le jeu affichera la langue par défaut). Si un fichier est cassé, la page affiche aussi le nom du fichier et le problème.

> Les fichiers sont au format JSON : chaque texte est entre guillemets droits `"..."`, les éléments sont séparés par des virgules, et il n'y a pas de virgule après le dernier élément d'une liste. Pour mettre un guillemet dans un texte, écrivez `\"`.

## Les cartes : `cards/level_1.json` … `level_5.json`

```json
{
  "id": "L1-C01",
  "level": 1,
  "type": "challenge",
  "text": {
    "fr": "Regarde ton/ta partenaire dans les yeux pendant 30 secondes sans rire.",
    "derja": "Ochkhos fi 3inin chrikek 30 seconde bla ma tadh7ek."
  },
  "duration": 30,
  "is_active": true
}
```

| Champ | Rôle |
|---|---|
| `id` | Identifiant unique, jamais réutilisé. Convention : `L<niveau>-Q<n°>` pour une question, `L<niveau>-C<n°>` pour un défi. |
| `level` | Numéro du niveau (doit exister dans `levels.json`). |
| `type` | `"question"` ou `"challenge"`. |
| `text` | Le texte dans chaque langue. |
| `duration` | Facultatif. Durée du chrono en secondes (défis chronométrés). Supprimez la ligne s'il n'y a pas de chrono. |
| `is_active` | `false` pour retirer une carte du jeu sans la supprimer. |

Champs facultatifs, utilisés par les niveaux 6 et 7 :

| Champ | Rôle |
|---|---|
| `title` | Petit titre affiché au-dessus du texte (par exemple « Le préservatif, ensemble »). |
| `details` | Lignes affichées sous le texte : `time` (Durée), `roles` (Rôles), `guidance` (Conseil), `consent` (Consentement). Chacune dans chaque langue. Une fois le défi lancé, seules les lignes Conseil et Consentement restent affichées. |
| `en` dans `text`, `title`, `details` | Texte original en anglais, gardé pour les traducteurs. Il n'est pas affiché tant que l'anglais n'est pas une langue de `config.json`. |

- **Ajouter une carte** : copiez un bloc, changez l'`id` et le texte.
- **Nombre de cartes** : il n'y a pas de limite. Un niveau compte simplement ses cartes actives.
- **Ne changez pas l'`id`** d'une carte existante : les parties en cours s'appuient dessus.

## Les niveaux : `levels.json`

Pour chaque niveau :

- `name` et `description` : nom et description, dans chaque langue.
- `icon` : voir la liste ci-dessous.
- `color` : couleur du niveau.
- `accent` : couleur des boutons sur ce niveau.
- `dark` : `true` si la couleur est foncée (le texte devient blanc).
- `order` : `"random"` (par défaut, cartes tirées au hasard) ou `"sequential"` (cartes jouées dans l'ordre du fichier, utile quand elles se suivent : préservatif avant pénétration, etc.). Dans ce mode, « Changer » repousse la carte d'un cran.
- `notice` : facultatif. Avertissement affiché sur l'écran « On y va ensemble ? » avant de commencer le niveau.
- Icônes disponibles : `flame`, `heart`, `lips`, `heart_fire`, `infinity`, `drop`, `hearts`.

## Les cartes spéciales : `specials.json`

Il y a cinq effets, fixés dans le code : `skip` (tour libre), `redraw` (repiocher), `pause`, `joker` (surprise), `reverse` (l'autre joueur commence).

Pour chaque carte, vous pouvez modifier :

- le titre (`title`), le texte (`text`) et le libellé du bouton (`action`) ;
- `weight` : la fréquence relative (2 = deux fois plus souvent que 1) ;
- `is_active` : `false` pour désactiver la carte.

Le Joker a plusieurs textes (`variants`) ; l'un d'eux est tiré au hasard. Dans les textes, `{player}` est remplacé par le joueur dont c'est le tour, et `{other}` par l'autre joueur.

## Les textes de l'interface : `strings.json`

Chaque bouton, titre ou message de l'interface correspond à une clé, par exemple `"action.answer"` pour « Répondre ».

- Modifiez seulement les valeurs, jamais les clés.
- Gardez les `{...}` (par exemple `{level}` ou `{player}`) : l'application les remplit.

## Règles & consentement : `rules.json`

Ce fichier contient les sections de l'écran « Règles & consentement ». Vous pouvez ajouter ou retirer des sections et des points.

L'icône de chaque section peut être `cards`, `tips` ou `consent`.

## La soirée guidée : `planner.json`

L'écran « Votre soirée » propose une durée et un rythme. L'application choisit ensuite les cartes.

| Réglage | Effet |
|---|---|
| `durations` | Durées proposées, en minutes (`[30, 60, 90]`). |
| `minutes` | Temps estimé : `question`, `challenge` (défi sans chrono), `timedChallengeExtra` (ajouté au chrono d'un défi), `dice` (un lancer de dés). Une carte peut avoir sa propre estimation avec `"estimate": 6` (minutes). |
| `extendMinutes` | Durée ajoutée par le bouton « Encore … minutes ». |
| `rebalance` | `true` : si vous prenez du retard, quelques cartes sont retirées pour arriver quand même au dernier niveau. |

Chaque rythme (`paces`) contient :

| Champ | Rôle |
|---|---|
| `levels` | Niveaux parcourus, dans l'ordre. |
| `weights` | Part du temps de chaque niveau (même ordre que `levels`). `[1, 2]` = deux fois plus de temps sur le second. |
| `challengeShare` | Part de défis (0.65 = environ 65 % de défis). |
| `diceRolls` | Lancers de dés, placés à la fin des derniers niveaux. |
| `name`, `description`, `icon` | Ce qui s'affiche sur l'écran de choix. |

Avant chaque nouveau niveau, les deux joueurs doivent confirmer. Ils peuvent aussi choisir de rester au niveau actuel.

## Les dés coquins : `dice.json`

| Champ | Rôle |
|---|---|
| `unlockAtLevel` | Les dés s'ouvrent dès que ce niveau est débloqué (ou atteint lors d'une soirée). `5` = disponibles dès le niveau 5. `null` = toujours ouverts. |
| `rerollsPerPlayerPerNight` | Relances par joueur et par soirée (de midi à midi). |
| `downgradeSeconds` | Durée du chrono « Juste une minute ». |
| `defaultMaxDifficulty` | Difficulté maximale proposée au départ (1 conseillé). |
| `name`, `tagline`, `notice`, `rules` | Nom, accroche, avertissement (affiché avant d'accepter les dés) et règles. |
| `categories` | Catégories (`id`, `name`, `color`). |
| `faces` | Les faces : `face` (numéro), `category`, `difficulty` (1 à 3), `title`, `bestFor`, `setup`, `how`, `tips`, `avoid`, `say`, et `is_active` (facultatif). |

Les textes des dés sont traduits en français depuis l'anglais (gardé dans `en`). La derja reste à faire.

## Réglages du jeu : `config.json`

| Réglage | Effet |
|---|---|
| `languages` | Langues proposées. Ajouter `{"code": "ar", "label": "عربي", "rtl": true}` ajoute une langue écrite de droite à gauche. |
| `defaultLanguage` | Langue au premier lancement, et langue de secours si une traduction manque. |
| `cardFiles` | Fichiers de cartes à charger. |
| `specialCards.enabled` | Active ou désactive les cartes spéciales. |
| `specialCards.chanceAfterEachCard` | Probabilité d'une carte spéciale après chaque carte (0.12 = 12 %). |
| `specialCards.maxPerLevel` | Nombre maximum de cartes spéciales par niveau. |
| `specialCards.minCardsBetween` | Nombre minimum de cartes ordinaires entre deux cartes spéciales. |
| `progression.unlockNextLevelOnlyAfterCompletion` | `false` pour laisser tous les niveaux ouverts. |
| `progression.requireBothPlayersToStartLevel` | `false` pour supprimer la double confirmation. |
| `showTranslationByDefault` / `soundEffectsByDefault` | Valeurs par défaut des réglages. |
| `features` | Fonctions activées : `planner` (soirée guidée) et `dice` (dés). Supprimez une ligne pour désactiver la fonction. |
| `admin.unlockAllToggle` | `true` : affiche l'interrupteur « Débloquer tous les niveaux » dans les Réglages (section Admin), pratique pour tester. Il ouvre aussi les dés et la page « Toutes les cartes », pour relire toutes les cartes de tous les niveaux sans jouer. `false` le cache et le désactive pour tout le monde, à mettre avant la version publique. |
| `access.passwordHash` | Mot de passe demandé à l'ouverture (voir ci-dessous). Supprimez le bloc `access` pour ne plus demander de mot de passe. |

### Changer le mot de passe

Le mot de passe n'est jamais écrit en clair : `config.json` contient seulement son empreinte (hash SHA-256). Pour le changer :

```bash
npm run password -- MonNouveauMotDePasse
```

Copiez la ligne affichée dans `config.json`, à la place de l'ancienne. Les téléphones déjà déverrouillés redemanderont le nouveau mot de passe.

Une fois le bon mot de passe saisi, il est retenu sur le téléphone. « Verrouiller le jeu » dans les Réglages le fait redemander.

> C'est un écran de confidentialité, pas une vraie protection : quelqu'un qui connaît l'adresse des fichiers peut toujours lire le contenu.

## État actuel du contenu

Les cartes des niveaux 1 à 5, les textes en derja et les règles sont des **brouillons** à faire relire.

Les niveaux 6 et 7 sont traduits en français depuis le texte anglais fourni (gardé dans `en`). Leur traduction en derja reste **à faire** : en attendant, le français s'affiche aussi en mode Derja.

À relire :

- le contenu final est à valider par l'équipe ;
- la derja est en arabizi et doit être relue par un locuteur natif.
