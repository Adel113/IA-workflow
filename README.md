# Agent IA Workflow Automatise

Application web Node.js demonstrant un agent capable d'orchestrer un processus metier complet autour d'un document entrant:

- reception d'un texte, d'un fichier ou d'un email Gmail
- extraction structuree au format JSON
- validation cote serveur
- execution d'actions automatiques
- enregistrement dans une base locale JSON
- generation d'un document PDF de synthese
- journalisation complete du workflow

Ce projet illustre une integration concrete de l'IA dans un processus metier de traitement de demandes entrantes.

Pour une lecture technique fichier par fichier, voir aussi [README-ARCHITECTURE.md](README-ARCHITECTURE.md).

## Sommaire

1. [Presentation du projet](#presentation-du-projet)
2. [Objectifs](#objectifs)
3. [Fonctionnalites principales](#fonctionnalites-principales)
4. [Workflow global](#workflow-global)
5. [Architecture technique](#architecture-technique)
6. [Structure du projet](#structure-du-projet)
7. [Prerequis](#prerequis)
8. [Installation et lancement](#installation-et-lancement)
9. [Configuration `.env`](#configuration-env)
10. [Utilisation de l'application](#utilisation-de-lapplication)
11. [API disponible](#api-disponible)
12. [Modele de donnees extrait](#modele-de-donnees-extrait)
13. [Validation metier](#validation-metier)
14. [Strategie d'extraction IA](#strategie-dextraction-ia)
15. [Fichiers generes](#fichiers-generes)
16. [Tests et verification](#tests-et-verification)
17. [Securite et bonnes pratiques](#securite-et-bonnes-pratiques)
18. [Limites actuelles](#limites-actuelles)
19. [Pistes d'amelioration](#pistes-damelioration)
20. [Points a valoriser dans un rapport](#points-a-valoriser-dans-un-rapport)
21. [Conclusion](#conclusion)

## Presentation du projet

L'application simule un cas d'usage realiste de traitement automatisable de messages entrants:

- demandes de support
- demandes de devis
- demandes de facturation
- contrats
- prises de rendez-vous
- recrutement
- demandes generales

Le systeme recoit un document, en extrait les informations utiles, verifie la qualite minimale des donnees, puis declenche des actions de sortie. L'objectif n'est pas uniquement de "faire de l'IA", mais de montrer comment une IA s'integre dans un vrai workflow exploitable par une organisation.

## Objectifs

Les objectifs du projet sont les suivants:

- automatiser la lecture initiale d'un document entrant
- produire une structure JSON normalisee et exploitable
- fiabiliser les traitements grace a une validation serveur
- conserver une trace des traitements effectues
- generer un livrable de synthese PDF
- proposer une interface simple, responsive et utilisable sur mobile, tablette et PC
- montrer comment brancher des services externes comme Groq ou Gmail

## Fonctionnalites principales

### Entrees supportees

- saisie manuelle d'un texte ou d'un email
- import de fichier `.txt`
- import de fichier `.eml`
- import de fichier `.pdf` texte ou scanne
- import de fichiers image (`.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.gif`)
- connexion Gmail via OAuth 2.0
- lecture des emails de la boite de reception Gmail
- chargement d'un email Gmail dans l'editeur
- lancement direct du workflow depuis un email Gmail

### Traitement intelligent

- extraction locale heuristique sans dependance externe
- extraction LLM via Groq avec sortie JSON structuree
- mode `auto` avec fallback vers l'extraction locale
- fusion intelligente entre extraction locale et extraction distante
- OCR local pour les images et les PDF scannes

### Sorties et actions

- validation metier cote serveur
- ecriture d'un document source dans `data/documents/`
- insertion d'un enregistrement dans `data/database.json`
- generation d'un PDF de synthese
- journalisation detaillee dans `data/logs/workflow.log`
- affichage des traitements recents dans l'interface
- suppression d'un traitement et de ses fichiers generes

### Interface utilisateur

- interface web sans framework frontend
- panneau Gmail integre
- badge visuel indiquant le moteur d'extraction utilise
- affichage du JSON extrait
- affichage du resultat de validation
- affichage du journal du workflow
- historique des documents recents
- design responsive avec zones scrollables pour une utilisation fluide sur tous les appareils

## Workflow global

```mermaid
flowchart TD
    A["Document entrant"] --> B["Saisie manuelle / Upload / Gmail"]
    B --> C["Extraction structuree"]
    C --> D["Validation serveur"]
    D -->|Valide| E["Sauvegarde du document source"]
    D -->|Valide| F["Insertion en base JSON"]
    D -->|Valide| G["Generation du PDF de synthese"]
    D -->|Valide| H["Journalisation"]
    D -->|Invalide| I["Retour d'erreur de validation"]
    E --> J["Affichage dans l'interface"]
    F --> J
    G --> J
    H --> J
```

## Architecture technique

L'application repose sur une architecture simple, legere et lisible:

- backend HTTP en Node.js natif
- frontend statique en HTML / CSS / JavaScript
- stockage local en fichiers JSON et documents physiques
- connecteurs optionnels vers Groq et Gmail

### Vue d'ensemble

- `src/server.js`
  - point d'entree HTTP
  - expose les routes API
  - sert l'interface web et les documents statiques

- `src/agent/`
  - coeur metier de l'agent
  - extraction locale
  - extraction LLM
  - validation
  - orchestration du workflow

- `src/services/`
  - persistance locale
  - generation PDF
  - logs
  - ingestion de fichiers
  - connecteurs vers APIs externes

- `public/`
  - interface utilisateur
  - responsive
  - panneau Gmail
  - affichage du workflow et de l'historique

- `data/`
  - base JSON locale
  - logs
  - documents generes
  - token OAuth Gmail

## Structure du projet

```text
.
|-- public/
|   |-- index.html
|   |-- app.js
|   `-- styles.css
|-- src/
|   |-- server.js
|   |-- agent/
|   |   |-- extractor.js
|   |   |-- llm-extractor.js
|   |   |-- structured-extractor.js
|   |   |-- validator.js
|   |   `-- workflow.js
|   |-- services/
|   |   |-- database.js
|   |   |-- file-ingestion.js
|   |   |-- gmail-client.js
|   |   |-- groq-client.js
|   |   |-- logger.js
|   |   |-- ocr.js
|   |   |-- pdf.js
|   `-- utils/
|       |-- load-env.js
|       `-- paths.js
|-- data/
|   |-- database.json
|   |-- gmail-token.json
|   |-- sample-email.txt
|   |-- documents/
|   `-- logs/
|-- .env
|-- .env.example
|-- .gitignore
`-- README.md
```

## Prerequis

- Node.js 18 ou plus recent
  - `fetch` natif est utilise cote serveur
- un navigateur web moderne
- optionnel:
  - une cle API Groq
  - des identifiants Google OAuth si Gmail doit etre utilise
  - une connexion internet au premier lancement de l'OCR pour telecharger les donnees de langue Tesseract

Le projet ne depend pas d'un framework frontend ou backend externe. Il peut donc etre lance directement avec Node.js.

## Installation et lancement

### 1. Ouvrir le projet

Placez-vous dans le dossier du projet:

```powershell
cd "C:\Users\adels\Documents\New project"
```

### 2. Verifier la configuration

Le projet charge automatiquement les variables definies dans le fichier `.env`.

Vous pouvez vous appuyer sur `.env.example` pour les placeholders.

### 3. Lancer le serveur

```powershell
node src/server.js
```

### 4. Ouvrir l'application

Ouvrez dans le navigateur:

[http://localhost:3000](http://localhost:3000)

### 5. Changer de port si besoin

```powershell
$env:PORT=3001
node src/server.js
```

Puis ouvrir:

[http://localhost:3001](http://localhost:3001)

## Configuration `.env`

Exemple de configuration:

```env
PORT=3000

EXTRACTION_PROVIDER=groq
EXTRACTION_STRICT=true

GROQ_API_KEY=votre_cle_groq
GROQ_MODEL=openai/gpt-oss-20b

OCR_LANGUAGES=fra+eng
OCR_PDF_SCALE=2
OCR_MAX_PDF_PAGES=5

GMAIL_CLIENT_ID=votre_client_id_google
GMAIL_CLIENT_SECRET=votre_client_secret_google
GMAIL_REDIRECT_URI=http://localhost:3000/api/gmail/oauth/callback
```

### Variables principales

| Variable | Description | Exemple |
|---|---|---|
| `PORT` | Port HTTP du serveur | `3000` |
| `EXTRACTION_PROVIDER` | Provider force: `local`, `groq`, `auto` | `groq` |
| `EXTRACTION_STRICT` | Si `true`, pas de fallback local quand le provider distant echoue | `true` |
| `GROQ_API_KEY` | Cle API Groq | `gsk_...` |
| `GROQ_MODEL` | Modele Groq a utiliser | `openai/gpt-oss-20b` |
| `OCR_LANGUAGES` | Langues Tesseract pour l'OCR | `fra+eng` |
| `OCR_PDF_SCALE` | Resolution de rendu des PDF avant OCR | `2` |
| `OCR_MAX_PDF_PAGES` | Nombre max de pages OCR par PDF | `5` |
| `GMAIL_CLIENT_ID` | Identifiant OAuth Google | `...apps.googleusercontent.com` |
| `GMAIL_CLIENT_SECRET` | Secret OAuth Google | `GOCSPX-...` |
| `GMAIL_REDIRECT_URI` | URI de callback OAuth Gmail | `http://localhost:3000/api/gmail/oauth/callback` |
| `GMAIL_SCOPE` | Scope OAuth Gmail | `https://www.googleapis.com/auth/gmail.readonly` |
| `GROQ_BASE_URL` | Surcharge optionnelle pour test/proxy | URL |
| `GMAIL_AUTH_BASE_URL` | Surcharge optionnelle pour tests Gmail mockes | URL |
| `GMAIL_TOKEN_URL` | Surcharge optionnelle pour tests Gmail mockes | URL |
| `GMAIL_API_BASE_URL` | Surcharge optionnelle pour tests Gmail mockes | URL |

## Utilisation de l'application

### Mode 1: texte colle

1. Ouvrir l'application.
2. Coller un email ou un texte metier.
3. Donner un nom au document.
4. Cliquer sur `Lancer le workflow`.

### Mode 2: import de fichier

1. Cliquer sur le champ d'import.
2. Selectionner un fichier `.txt`, `.eml`, `.pdf` ou une image.
3. Cliquer sur `Lancer le workflow`.

Notes:

- les PDF texte sont lus directement
- si le PDF est scanne ou image-only, l'application bascule automatiquement vers l'OCR local
- les images sont traitees directement par OCR avant extraction metier
- lors du premier OCR, Tesseract peut telecharger ses donnees de langue

### Mode 3: Gmail

1. Configurer Google OAuth dans `.env`.
2. Activer la Gmail API dans Google Cloud.
3. Ajouter son compte comme `Test user` si l'application est en mode test.
4. Cliquer sur `Connecter Gmail`.
5. Autoriser l'application cote Google.
6. Selectionner un email dans la liste.
7. Cliquer sur `Charger` pour l'inserer dans l'editeur, ou `Extraire` pour lancer directement le workflow.

### Resultats visibles dans l'interface

Apres un traitement, l'utilisateur visualise:

- le JSON extrait
- la validation
- le journal des etapes
- le moteur utilise (`Groq` ou `moteur local`)
- les documents recents
- les liens vers le document source et le PDF genere

## API disponible

### Routes generales

| Methode | Route | Description |
|---|---|---|
| `GET` | `/api/health` | Etat du serveur et de la configuration |
| `GET` | `/api/sample` | Retourne un email d'exemple |
| `GET` | `/api/records` | Retourne les derniers traitements |
| `DELETE` | `/api/records/:id` | Supprime un traitement et ses fichiers |
| `POST` | `/api/process` | Lance le workflow sur un texte ou un fichier |
| `GET` | `/documents/:filename` | Sert un document source ou un PDF genere |

### Routes Gmail

| Methode | Route | Description |
|---|---|---|
| `GET` | `/api/gmail/status` | Etat de la configuration/session Gmail |
| `GET` | `/api/gmail/auth-url` | Retourne l'URL OAuth Google |
| `GET` | `/api/gmail/oauth/callback` | Callback OAuth Google |
| `DELETE` | `/api/gmail/session` | Deconnecte Gmail localement |
| `GET` | `/api/gmail/messages` | Liste les emails de la boite de reception |
| `GET` | `/api/gmail/messages/:id` | Retourne le detail d'un email |
| `POST` | `/api/gmail/messages/:id/process` | Lance le workflow sur un email Gmail |

### Exemple `POST /api/process` avec texte

```json
{
  "filename": "email-client.txt",
  "content": "Objet: Demande de devis\nNom: Jean Martin\nBonjour, nous souhaitons un devis..."
}
```

### Exemple `POST /api/process` avec fichier

```json
{
  "filename": "document.pdf",
  "mimeType": "application/pdf",
  "fileBase64": "JVBERi0xLjcKJ..."
}
```

## Modele de donnees extrait

L'agent normalise ses resultats dans une structure proche de celle-ci:

```json
{
  "contact": {
    "name": "Jean Martin",
    "email": "jean.martin@alpha-conseil.fr",
    "phone": "+33 6 11 22 33 44",
    "company": "Alpha Conseil"
  },
  "request": {
    "subject": "Demande de devis pour automatisation",
    "type": "devis",
    "priority": "moyenne",
    "summary": "Le client souhaite un devis pour automatiser le traitement de ses emails.",
    "dueDate": "2026-03-25"
  },
  "extractedEntities": [
    { "type": "email", "value": "jean.martin@alpha-conseil.fr" },
    { "type": "telephone", "value": "+33 6 11 22 33 44" }
  ],
  "recommendedActions": [
    "Creer une demande commerciale",
    "Planifier un rappel client"
  ],
  "confidenceScore": 0.91
}
```

### Types metier reconnus

- `support`
- `devis`
- `facturation`
- `contrat`
- `rendez-vous`
- `recrutement`
- `demande-generale`

### Priorites reconnues

- `haute`
- `moyenne`
- `normale`

## Validation metier

La validation serveur verifie notamment:

- presence d'une adresse email
- objet de demande suffisamment explicite
- resume suffisamment riche pour declencher des actions
- type de demande reconnu
- priorite reconnue

Des avertissements non bloquants sont egalement remontes si:

- le nom du contact est absent
- l'entreprise est absente

Le resultat de validation retourne:

- `isValid`
- `errors`
- `warnings`
- `checkedAt`

## Strategie d'extraction IA

L'application combine deux approches:

### 1. Extraction locale

Une extraction heuristique locale est toujours disponible. Elle permet:

- de faire fonctionner l'application sans API externe
- de servir de base de secours
- d'assurer un minimum de robustesse hors ligne

### 2. Extraction LLM structuree

Quand un provider distant est configure, l'application peut demander au modele de produire un JSON conforme a un schema strict. Cette extraction est realisee dans `src/agent/llm-extractor.js`.

Le schema impose notamment:

- `contact`
- `request`
- `extractedEntities`
- `recommendedActions`
- `confidenceScore`

### 3. Fusion des resultats

La logique dans `src/agent/structured-extractor.js` fusionne:

- l'extraction locale
- l'extraction LLM

Cette fusion permet:

- de conserver des informations trouvees localement
- d'enrichir avec le LLM
- de dedoublonner les entites

### 4. Choix du provider

`EXTRACTION_PROVIDER` peut prendre les valeurs suivantes:

- `local`
  - uniquement le moteur local
- `groq`
  - Groq force
- `auto`
  - Groq si configure
  - puis fallback local si echec

Si `EXTRACTION_STRICT=true`, le fallback est desactive quand un provider force echoue.

## Fichiers generes

### Base locale

`data/database.json`

Contient l'historique des traitements avec:

- identifiant du traitement
- date
- contact
- demande
- score de confiance
- source document
- metadata d'extraction
- PDF genere

### Token Gmail

`data/gmail-token.json`

Contient la session OAuth Gmail locale:

- access token
- refresh token
- date d'expiration
- email associe

Ce fichier ne doit pas etre versionne.

### Documents sources et PDF

`data/documents/`

Contient:

- le document source sauvegarde
- le PDF de synthese genere

### Logs

`data/logs/workflow.log`

Fichier JSONL contenant les evenements du workflow:

- `reception`
- `analyse`
- `extraction_json`
- `validation`
- `actions`
- `workflow`

Chaque ligne contient:

- `processId`
- `step`
- `status`
- `details`
- `timestamp`

## Tests et verification

### Verifications techniques deja effectuees

Le projet a deja ete verifie localement sur les points suivants:

- syntaxe JavaScript serveur
- syntaxe JavaScript frontend
- traitement complet d'un texte manuel
- traitement complet d'un fichier texte
- traitement complet d'une image via OCR
- traitement complet d'un PDF scanne via OCR
- traitement complet d'un email Gmail
- creation de la base locale
- creation du PDF
- suppression d'un enregistrement et de ses fichiers
- test du flux Gmail avec mock local pendant le developpement

### Commandes utiles

Verifier la syntaxe:

```powershell
node --check src/server.js
node --check public/app.js
```

Verifier l'etat du serveur:

```powershell
curl http://localhost:3000/api/health
```

### Scenarios de test fonctionnels recommandes

1. Saisir un email manuellement.
2. Importer un fichier `.txt`.
3. Importer un fichier `.pdf` texte.
4. Importer une image contenant du texte.
5. Importer un PDF scanne.
6. Lancer une extraction via Gmail.
7. Verifier le badge du provider.
8. Verifier la presence du PDF.
9. Verifier la ligne correspondante dans `data/database.json`.
10. Verifier les logs dans `data/logs/workflow.log`.
11. Supprimer un document depuis l'interface.

## Securite et bonnes pratiques

- ne jamais committer le fichier `.env`
- ne jamais committer `data/gmail-token.json`
- regenerer les secrets exposes par erreur
- limiter les scopes Gmail au strict necessaire
- utiliser `gmail.readonly` tant que l'application n'a besoin que de lecture
- ne pas coller de secrets dans un rapport public
- eviter d'envoyer des donnees sensibles a un provider externe sans validation metier et politique de confidentialite adaptee

### Cas particulier Google OAuth

Si l'application est encore en mode test Google:

- il faut ajouter son compte Gmail comme `Test user`
- Google peut afficher un avertissement d'application non validee
- ce comportement est normal pendant la phase de test

## Limites actuelles

- base de donnees locale JSON uniquement
- pas d'authentification applicative pour differents utilisateurs
- pas de traitement des pieces jointes Gmail
- pas de file d'attente ni de traitement distribue
- PDF genere de facon simple, sans moteur de mise en page avance
- couverture de tests automatisee encore limitee
- premier lancement OCR dependant du telechargement des donnees de langue Tesseract
- OCR PDF limite par `OCR_MAX_PDF_PAGES` pour garder une application fluide

## Pistes d'amelioration

- remplacer `database.json` par SQLite ou PostgreSQL
- traiter les pieces jointes Gmail
- ajouter un tableau de bord analytique
- ajouter un systeme d'authentification utilisateur
- mettre en place une file de jobs
- enrichir la validation metier selon les regles de l'organisation
- produire un PDF plus riche graphiquement
- ajouter des tests unitaires et end-to-end automatises
- supporter plusieurs boites mail ou plusieurs providers email

## Points a valoriser dans un rapport

Si ce README sert de base a un rapport ou une soutenance, voici les axes les plus interessants a mettre en avant:

### 1. Problematique metier

Les demandes entrantes sont nombreuses, heterogenes et chronophages a qualifier manuellement.

### 2. Valeur ajoutee de l'IA

L'IA ne remplace pas l'application: elle alimente un workflow metier structure, verifiable et exploitable.

### 3. Robustesse

Le projet ne depend pas uniquement d'un LLM:

- validation serveur
- logs
- historique
- fallback local

### 4. Interoperabilite

Le systeme accepte plusieurs canaux d'entree:

- texte libre
- fichier
- Gmail

### 5. Evolutivite

L'architecture modulaire permet d'ajouter facilement:

- un autre provider LLM
- une autre base de donnees
- une autre source documentaire
- un autre type de document de sortie

## Conclusion

`Agent IA Workflow Automatise` est une demonstration concrete d'un agent applicatif oriente processus metier. Le projet montre qu'une extraction IA utile ne se limite pas a une reponse de modele: elle doit etre integree dans une chaine complete comprenant ingestion, structuration, validation, persistance, generation documentaire et supervision.

L'application constitue donc une bonne base de prototype, de POC ou de support de soutenance pour illustrer la mise en oeuvre d'une IA dans un cadre operationnel reel.
