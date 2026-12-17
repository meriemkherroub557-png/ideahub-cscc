# 💡 IdeaHub – CSCC Tech Department

Plateforme de gestion d'idées communautaires, réalisée d'après le document de conception *IdeaHub: system design*.
Les membres proposent des idées, votent et commentent ; l'administrateur valide, rejette, épingle ou archive les propositions.

## Démarrage rapide

Prérequis : **Node.js 22.5 ou plus récent** (aucune autre dépendance, pas de `npm install`).

```bash
cd ideahub
npm start            # ou : node server.js
```

Ouvrez ensuite **http://localhost:3000**.

| Compte | Identifiant | Mot de passe |
| --- | --- | --- |
| Administrateur | `admin` | `admin123` |
| Membres de démo | `ahmed` / `sara` | `password123` |

> ⚠️ Changez le mot de passe admin avant toute mise en ligne (variable `ADMIN_PASSWORD`, lue au premier démarrage).

### Variables d'environnement (facultatives)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `3000` | Port HTTP |
| `DB_FILE` | `data/ideahub.db` | Fichier de base SQLite |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin` / `admin@ideahub.local` / `admin123` | Compte propriétaire créé au premier lancement |
| `SEED_DEMO` | `true` | `false` pour ne pas créer les données d'exemple |

### Tests

```bash
npm test
```

17 tests automatisés couvrent les 10 critères d'acceptation (section 17) et les règles métier BR01–BR15.

## Architecture

```
Frontend (public/)  ──requêtes JSON──▶  Backend (server.js)  ──▶  Base SQLite (data/ideahub.db)
```

Le frontend n'accède jamais directement à la base : le backend valide chaque donnée et vérifie chaque permission.

```
ideahub/
├── server.js          # API REST + serveur de fichiers statiques
├── db.js              # Schéma (users, ideas, votes, comments), contraintes, données de démo
├── security.js        # Hachage scrypt des mots de passe, jetons de session
├── public/
│   ├── index.html
│   ├── styles.css     # Interface responsive (mobile + desktop)
│   └── app.js         # Application monopage
└── tests/acceptance.test.js
```

## Pages

| Page | Route | Accès |
| --- | --- | --- |
| Fil public (recherche, catégories, tri popularité / récent) | `#/` | Public |
| Détails de l'idée + discussion | `#/idea/:id` | Public |
| Connexion / Inscription | `#/login`, `#/signup` | Public |
| Profil (nom, pseudo, bio, photo) | `#/profile` | Membre |
| Mes idées (statut, dates, compteurs, motif de rejet, modifier / retirer) | `#/my-ideas` | Membre |
| Proposer / modifier une idée | `#/propose`, `#/edit/:id` | Membre |
| Tableau de bord admin | `#/admin` | Admin |

## API

| Méthode | Route | Accès | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | Public | Inscription (toujours rôle membre) |
| POST | `/api/auth/login`, `/api/auth/logout` | Public | Connexion / déconnexion |
| GET | `/api/auth/me` | Public | Utilisateur courant |
| PUT | `/api/profile` | Membre | Mise à jour du profil (+ photo) |
| GET | `/api/ideas?search=&category=&sort=popular\|recent` | Public | Fil (approuvées seulement, épinglées en tête) |
| GET | `/api/ideas/:id` | Public* | Détails + commentaires |
| POST | `/api/ideas` | Membre | Soumettre (statut *pending*) |
| PUT / DELETE | `/api/ideas/:id` | Auteur (DELETE : + admin) | Modifier (→ *pending*) / retirer |
| GET | `/api/my/ideas` | Membre | Mes idées |
| POST / DELETE | `/api/ideas/:id/vote` | Membre | Voter / retirer son vote |
| POST | `/api/ideas/:id/comments` | Membre | Commenter |
| PUT / DELETE | `/api/comments/:id` | Auteur (DELETE : + admin) | Modifier / supprimer |
| GET | `/api/admin/ideas?status=` | Admin | Liste par statut + compteurs |
| POST | `/api/admin/ideas/:id/approve`, `reject`, `feature`, `archive` | Admin | Modération |
| GET | `/api/admin/comments` | Admin | Derniers commentaires |

\* Une idée non approuvée n'est visible que par son auteur et l'administrateur.

## Règles métier appliquées côté serveur

BR01 unicité e-mail/pseudo · BR02 inscription = membre · BR03 nouvelle idée en attente · BR04 seules les idées approuvées sont publiques · BR05 authentification requise · BR06 un vote par idée (`UNIQUE(user_id, idea_id)`) · BR07 retrait du vote · BR08 propriété du contenu, modération admin · BR09 validation réservée à l'admin · BR10 épinglage réservé aux idées approuvées · BR11 épinglées en tête · BR12 motif de rejet obligatoire · BR13 resoumission après rejet · BR14 modification d'une idée publiée → retour en attente · BR15 pas de vote/commentaire sur une idée archivée.

## Sécurité

Mots de passe hachés (scrypt + sel), sessions en cookie `HttpOnly` / `SameSite=Lax` stockées en base (elles survivent aux redémarrages), échappement HTML côté client, contrôle des permissions sur chaque route, limite de taille des requêtes et des images (2 Mo).
