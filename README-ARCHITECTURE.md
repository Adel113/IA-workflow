# README Architecture

Ce document explique comment l'application est construite, quel est le role de chaque fichier important, et comment les differentes parties communiquent entre elles.

Il complete [README.md](README.md), qui est plus oriente presentation fonctionnelle et rapport projet.

## Vue d'ensemble

L'application est un prototype web Node.js qui traite des documents entrants. Elle peut recevoir:

- un texte colle manuellement
- un fichier `.txt`, `.eml`, `.pdf` ou une image
- un email Gmail selectionne depuis l'interface

Une fois le contenu recu, l'application:

1. extrait des informations structurees
2. valide le resultat
3. journalise les etapes
4. enregistre le document source
5. ecrit un enregistrement dans la base locale JSON
6. genere un PDF de synthese
7. affiche le resultat dans l'interface

## Comment toute l'application fonctionne

### Flux principal

```mermaid
flowchart TD
    A["Utilisateur"] --> B["Interface web (public/index.html + public/app.js)"]
    B --> C["API HTTP Node.js (src/server.js)"]
    C --> D["Ingestion du contenu"]
    D --> E["Workflow metier (src/agent/workflow.js)"]
    E --> F["Extraction structuree"]
    F --> G["Validation"]
    G --> H["Sauvegarde document source"]
    G --> I["Ecriture base locale JSON"]
    G --> J["Generation PDF"]
    E --> K["Journalisation"]
    H --> L["data/documents/"]
    I --> M["data/database.json"]
    J --> L
    K --> N["data/logs/workflow.log"]
    L --> O["Retour a l'interface"]
    M --> O
    N --> O
```

### Cas 1: texte manuel

1. L'utilisateur colle un texte dans l'interface.
2. `public/app.js` envoie une requete `POST /api/process`.
3. `src/server.js` lit le JSON.
4. `src/services/file-ingestion.js` normalise l'entree.
5. `src/agent/workflow.js` orchestre tout le traitement.
6. Le resultat revient a `public/app.js`.
7. L'interface met a jour le JSON, la validation, le journal et l'historique.

### Cas 2: fichier TXT / EML / PDF / image

1. L'utilisateur choisit un fichier.
2. `public/app.js` convertit le fichier en Base64.
3. `POST /api/process` envoie le fichier au serveur.
4. `src/services/file-ingestion.js`:
   - controle la taille
   - verifie l'extension
   - extrait le texte directement si possible
   - bascule vers `src/services/ocr.js` pour les images et les PDF scannes
5. le workflow reprend comme pour un texte manuel.

### Cas 3: Gmail

1. L'utilisateur clique sur `Connecter Gmail`.
2. `public/app.js` appelle `GET /api/gmail/auth-url`.
3. `src/server.js` demande a `src/services/gmail-client.js` de construire l'URL OAuth.
4. Google redirige vers `/api/gmail/oauth/callback`.
5. `src/services/gmail-client.js` echange le code OAuth contre des tokens.
6. L'interface charge la liste des emails via `GET /api/gmail/messages`.
7. L'utilisateur choisit un email:
   - `Charger` lit l'email et le place dans l'editeur
   - `Extraire` appelle directement `POST /api/gmail/messages/:id/process`
8. le workflow est execute sur le corps du mail.

## Architecture par dossier

### `public/`

Ce dossier contient toute l'interface web servie au navigateur.

### `src/`

Ce dossier contient toute la logique applicative cote serveur.

### `data/`

Ce dossier contient les donnees generees a l'execution:

- base JSON
- logs
- documents sauvegardes
- session Gmail
- email d'exemple

## Detail fichier par fichier

### Fichiers racine

#### `package.json`

Role:

- declare le nom du projet
- declare le script de lancement

Point important:

- le projet reste volontairement minimal
- le script `start` lance directement `node src/server.js`
- les dependances OCR locales sont declarees ici (`tesseract.js`, `pdfjs-dist`, `@napi-rs/canvas`)

#### `.env`

Role:

- contient les variables d'environnement locales
- configure Groq, Gmail, l'OCR et le port du serveur

Exemples de variables:

- `PORT`
- `EXTRACTION_PROVIDER`
- `GROQ_API_KEY`
- `OCR_LANGUAGES`
- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`

#### `.env.example`

Role:

- fournit un modele de configuration sans exposer de secrets

Utilite:

- permet a une autre personne de savoir quelles variables remplir

#### `.gitignore`

Role:

- evite de versionner les fichiers sensibles ou generes

Exemples:

- `.env`
- `data/gmail-token.json`

#### `README.md`

Role:

- documentation generale du projet
- vue fonctionnelle
- guide de lancement
- base pour un rapport ou une soutenance

#### `README-ARCHITECTURE.md`

Role:

- documentation technique de lecture du code
- explication du role de chaque fichier
- description detaillee du fonctionnement interne

## Dossier `src/`

### `src/server.js`

C'est le point d'entree principal du serveur.

Responsabilites:

- demarrer le serveur HTTP
- creer les dossiers/fichiers runtime si necessaire
- servir les fichiers statiques du frontend
- exposer toutes les routes API
- attraper les erreurs et renvoyer une reponse JSON standardisee

Routes importantes:

- `/api/health`
- `/api/sample`
- `/api/records`
- `/api/process`
- `/api/gmail/*`
- `/documents/*`

En pratique, `src/server.js` est le "chef d'orchestre HTTP".

### Dossier `src/agent/`

Ce dossier contient la logique metier du traitement intelligent.

#### `src/agent/workflow.js`

C'est le coeur du workflow.

Responsabilites:

- verifier qu'un contenu existe
- creer un identifiant unique de traitement
- journaliser les etapes du processus
- appeler l'extraction structuree
- lancer la validation
- arreter si la validation est bloquante
- sauvegarder le document source
- generer le PDF
- inserer l'enregistrement dans la base
- retourner la reponse finale au serveur

Ordre d'execution:

1. `reception`
2. `analyse`
3. `extraction_json`
4. `validation`
5. `actions`
6. `workflow`

#### `src/agent/extractor.js`

Ce fichier contient l'extraction locale heuristique.

Responsabilites:

- lire un texte brut
- detecter des labels comme `Objet:`, `Nom:`, `Telephone:`
- inferer email, telephone, nom, entreprise
- determiner un type de demande
- determiner une priorite
- detecter une date limite
- construire un resume
- produire une liste d'entites
- produire des actions recommandees
- calculer un score de confiance

Ce fichier permet a l'application de fonctionner meme sans provider distant.

#### `src/agent/llm-extractor.js`

Ce fichier contient la couche d'extraction structuree par LLM.

Responsabilites:

- definir le schema JSON attendu
- construire les messages envoyes au modele
- normaliser la sortie du modele
- appeler le client Groq

Le role de ce fichier n'est pas de contacter l'API directement, mais de definir:

- quoi demander au modele
- sous quelle forme
- comment transformer la reponse en objet metier stable

#### `src/agent/structured-extractor.js`

Ce fichier decide quel moteur d'extraction utiliser.

Responsabilites:

- lancer l'extraction locale
- verifier la configuration du provider
- appeler Groq si demande
- gerer le mode `auto`
- gerer le fallback local
- fusionner les donnees locales et distantes

Logique actuelle:

- `groq` -> force Groq
- `auto` -> essaie Groq si configure
- sinon -> moteur local

Ce fichier fait le lien entre robustesse locale et extraction IA distante.

#### `src/agent/validator.js`

Ce fichier verifie que l'extraction est utilisable metierement.

Responsabilites:

- refuser une extraction sans email
- refuser un objet trop faible
- refuser un resume trop court
- refuser un type non reconnu
- refuser une priorite non reconnue
- ajouter des warnings si nom ou entreprise manquent

La validation protege l'application contre une extraction trop pauvre ou incoherente.

### Dossier `src/services/`

Ce dossier contient les services techniques utilises par le workflow.

#### `src/services/database.js`

Ce fichier gere la base locale JSON.

Responsabilites:

- creer `data/database.json` si absent
- charger la base
- sauvegarder la base
- ajouter un nouvel enregistrement
- retourner les derniers traitements
- supprimer un enregistrement
- supprimer les fichiers associes
- securiser les suppressions de chemins

Important:

- il ne s'agit pas d'une vraie base SQL
- c'est une base fichier simple, suffisante pour un prototype

#### `src/services/file-ingestion.js`

Ce fichier transforme une entree utilisateur en texte exploitable.

Responsabilites:

- accepter texte ou fichier
- controler la taille maximale
- verifier les extensions autorisees
- convertir les uploads Base64 en buffer
- extraire le texte des `.txt`, `.eml` et `.pdf`
- lancer l'OCR sur les images
- lancer l'OCR sur les PDF scannes quand aucun texte natif n'est trouve
- normaliser le contenu
- renvoyer un objet uniforme pour le workflow

Cas particulier PDF:

- le projet tente d'abord une extraction de texte PDF simple en local
- si aucun texte exploitable n'est trouve, il rend les pages en image et lance l'OCR
- ce fallback OCR est limite a un nombre de pages configurable pour garder de bonnes performances

#### `src/services/ocr.js`

Ce fichier gere tout le traitement OCR local.

Responsabilites:

- initialiser un worker `tesseract.js`
- reutiliser ce worker pour eviter les surcouts de demarrage
- rendre les pages PDF en image avec `pdfjs-dist`
- utiliser `@napi-rs/canvas` pour le rendu graphique cote Node.js
- reconnaitre le texte dans les images importees
- reconnaitre le texte dans les PDF scannes
- nettoyer la sortie OCR et remonter des erreurs utilisateur claires

Important:

- l'OCR est local a l'application
- il ne depend pas de Groq
- le premier lancement peut telecharger les donnees de langue Tesseract

#### `src/services/gmail-client.js`

Ce fichier gere l'integration Gmail.

Responsabilites:

- verifier si Gmail est configure
- construire l'URL OAuth
- echanger le code OAuth contre des tokens
- sauvegarder et recharger la session Gmail
- rafraichir le token si necessaire
- appeler l'API Gmail
- lister les emails de la boite de reception
- lire le detail d'un message
- decoder le corps d'un email
- convertir un email Gmail en document source pour le workflow

C'est le connecteur entre Google et le reste de l'application.

#### `src/services/groq-client.js`

Ce fichier gere la communication HTTP avec Groq.

Responsabilites:

- verifier la presence de `GROQ_API_KEY`
- construire l'URL de chat completions
- envoyer les messages au modele
- demander une sortie JSON schema
- gerer le timeout
- parser la reponse JSON
- remonter une erreur propre si l'API echoue

Ce fichier est purement un client API.

#### `src/services/logger.js`

Ce fichier gere la journalisation du workflow.

Responsabilites:

- enregistrer chaque evenement du traitement
- ecrire une ligne JSON dans `data/logs/workflow.log`
- conserver aussi les evenements en memoire pour la reponse API

Chaque evenement contient:

- `processId`
- `step`
- `status`
- `details`
- `timestamp`

#### `src/services/pdf.js`

Ce fichier genere le PDF de synthese.

Responsabilites:

- transformer le record metier en lignes lisibles
- decouper les lignes si elles sont trop longues
- paginer le document
- construire un vrai fichier PDF en local
- ecrire le buffer PDF dans `data/documents/`

Important:

- le PDF n'est pas genere par Groq
- le PDF n'est pas genere par Gmail
- le PDF n'est pas genere par une IA
- il est construit localement par le code Node.js

#### `src/utils/load-env.js`

Ce fichier charge automatiquement le fichier `.env`.

Responsabilites:

- lire `.env`
- ignorer les commentaires
- parser les lignes `CLE=VALEUR`
- injecter les variables dans `process.env`

Cela evite d'installer une dependance comme `dotenv` pour un projet simple.

#### `src/utils/paths.js`

Ce fichier centralise tous les chemins du projet.

Responsabilites:

- definir le dossier racine
- definir `public/`
- definir `data/`
- definir `documents/`
- definir `logs/`
- definir `database.json`
- definir `gmail-token.json`
- definir `sample-email.txt`

L'avantage est de ne pas dupliquer les chemins dans plusieurs fichiers.

## Dossier `public/`

### `public/index.html`

Ce fichier decrit la structure de la page.

Responsabilites:

- afficher la zone de saisie
- afficher l'import de fichier
- afficher les actions principales
- afficher le panneau Gmail
- afficher les panneaux de resultat:
  - extraction JSON
  - validation
  - journal
  - documents recents

Il ne contient pas la logique, seulement la structure HTML.

### `public/app.js`

Ce fichier contient toute la logique frontend.

Responsabilites:

- lire les champs de formulaire
- gerer l'etat de chargement
- envoyer les requetes `fetch` au serveur
- gerer l'upload de fichiers
- lire les messages Gmail
- lancer le traitement depuis Gmail
- afficher le JSON extrait
- afficher la validation
- afficher le journal
- afficher l'historique
- supprimer un document
- mettre a jour le badge du provider
- gerer une partie du confort mobile

En pratique, `public/app.js` est le "controleur" de l'interface.

### `public/styles.css`

Ce fichier contient tout le design de l'interface.

Responsabilites:

- definir les couleurs et variables CSS
- mettre en page le hero et l'espace de travail
- styliser les boutons, badges et panneaux
- rendre les zones scrollables
- gerer le responsive mobile / tablette / desktop
- ameliorer l'accessibilite visuelle

## Dossier `data/`

### `data/database.json`

Ce fichier stocke l'historique des traitements.

Chaque record contient notamment:

- l'identifiant du processus
- la date de creation
- le contact
- la demande
- les entites extraites
- les actions recommandees
- le score de confiance
- les metadonnees d'extraction
- le document source
- le PDF genere

### `data/gmail-token.json`

Ce fichier stocke la session Gmail locale.

Il contient typiquement:

- `accessToken`
- `refreshToken`
- `expiresAt`
- `emailAddress`

Ce fichier est sensible et ne doit pas etre partage publiquement.

### `data/sample-email.txt`

Ce fichier contient l'email d'exemple charge par le bouton `Charger un exemple`.

### `data/documents/`

Ce dossier contient les fichiers generes a l'execution:

- document source sauvegarde
- PDF de synthese associe

Les noms de fichiers incluent generalement l'identifiant du traitement.

### `data/logs/workflow.log`

Ce fichier contient les logs JSONL du workflow.

Chaque ligne represente un evenement unique du traitement.

## Qui appelle quoi

### Chaine backend

- `src/server.js`
  - appelle `ingestPayload()` si l'entree vient d'un texte ou d'un fichier
  - appelle `runWorkflow()`
  - appelle `getGmailStatus()`, `listInboxMessages()`, `getMessageDetail()` pour Gmail

- `src/agent/workflow.js`
  - appelle `createRunLogger()`
  - appelle `extractStructuredData()`
  - appelle `validateExtraction()`
  - appelle `saveSourceDocument()`
  - appelle `generateSummaryPdf()`
  - appelle `insertWorkflowRecord()`

- `src/agent/structured-extractor.js`
  - appelle `extractStructuredData()` local
  - appelle `extractStructuredDataWithGroq()` si Groq est actif

- `src/agent/llm-extractor.js`
  - appelle `createStructuredChatCompletion()` de Groq

### Chaine frontend

- `public/index.html`
  - charge `public/app.js`

- `public/app.js`
  - appelle `/api/sample`
  - appelle `/api/process`
  - appelle `/api/records`
  - appelle `/api/records/:id`
  - appelle `/api/gmail/status`
  - appelle `/api/gmail/auth-url`
  - appelle `/api/gmail/messages`
  - appelle `/api/gmail/messages/:id`
  - appelle `/api/gmail/messages/:id/process`

## Cycle de vie d'un traitement

Voici le cycle complet d'un traitement standard:

1. Entree recue
   - texte, fichier ou email Gmail
2. Normalisation
   - transformation en contenu texte unique
3. Analyse / extraction
   - Groq ou moteur local
4. Validation
   - controle des champs obligatoires
5. Actions
   - sauvegarde du document source
   - generation du PDF
   - insertion en base
6. Journalisation
   - chaque etape est tracee
7. Retour interface
   - affichage des resultats et mise a jour de l'historique

## Pourquoi cette architecture est logique

Cette architecture a ete construite pour separer clairement les responsabilites:

- le serveur HTTP ne fait pas la logique metier
- le workflow ne gere pas la presentation HTML
- le frontend n'accede pas directement aux fichiers
- les integrations externes sont isolees dans `src/services/`
- les chemins sont centralises dans `src/utils/paths.js`

Cela rend le projet:

- plus facile a lire
- plus facile a maintenir
- plus facile a presenter
- plus facile a faire evoluer

## Si vous voulez modifier l'application

### Modifier l'interface

Travaillez surtout dans:

- `public/index.html`
- `public/app.js`
- `public/styles.css`

### Modifier l'extraction metier locale

Travaillez surtout dans:

- `src/agent/extractor.js`

### Modifier la validation

Travaillez dans:

- `src/agent/validator.js`

### Modifier le workflow global

Travaillez dans:

- `src/agent/workflow.js`

### Modifier le provider d'extraction

Travaillez dans:

- `src/agent/structured-extractor.js`
- `src/agent/llm-extractor.js`
- `src/services/groq-client.js`

### Modifier Gmail

Travaillez dans:

- `src/services/gmail-client.js`
- `src/server.js`
- `public/app.js`

### Modifier le PDF

Travaillez dans:

- `src/services/pdf.js`

### Modifier la persistance

Travaillez dans:

- `src/services/database.js`

## Resume tres simple

Si on devait resumer l'application en une phrase par couche:

- `public/` affiche et pilote l'interface
- `src/server.js` recoit les requetes HTTP
- `src/agent/` contient la logique intelligente du traitement
- `src/services/` fournit les briques techniques reutilisables
- `data/` stocke tous les artefacts generes

Et si on devait resumer le parcours complet en une seule phrase:

`l'utilisateur envoie un document -> le serveur le normalise -> le workflow extrait et valide les donnees -> l'application sauvegarde, journalise et genere un PDF -> l'interface affiche le resultat`
