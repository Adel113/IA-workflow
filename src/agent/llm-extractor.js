/**
 * Module d'extraction d'informations structurées à partir de documents métier entrants.
 * Utilise un modèle de langage (Groq) pour analyser les emails et extraire des données
 * conformes à un schéma métier prédéfini.
 */

const { createStructuredChatCompletion: createGroqStructuredChatCompletion } = require("../services/groq-client");

// Types de demandes métier autorisés pour la classification
const ALLOWED_TYPES = [
  "support",
  "devis",
  "facturation",
  "contrat",
  "rendez-vous",
  "recrutement",
  "demande-generale",
];

// Niveaux de priorité métier possibles
const ALLOWED_PRIORITIES = ["haute", "moyenne", "normale"];

// Schéma JSON strict pour valider la sortie du modèle de langage
const EXTRACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    contact: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", description: "Nom complet du contact ou chaine vide si inconnu." },
        email: { type: "string", description: "Adresse email ou chaine vide si absente." },
        phone: { type: "string", description: "Numero de telephone ou chaine vide si absent." },
        company: { type: "string", description: "Nom de societe ou chaine vide si inconnu." },
      },
      required: ["name", "email", "phone", "company"],
    },
    request: {
      type: "object",
      additionalProperties: false,
      properties: {
        subject: { type: "string", description: "Objet principal de la demande." },
        type: {
          type: "string",
          enum: ALLOWED_TYPES,
          description: "Categorie metier de la demande.",
        },
        priority: {
          type: "string",
          enum: ALLOWED_PRIORITIES,
          description: "Priorite metier deduite du document.",
        },
        summary: { type: "string", description: "Resume bref et utile du besoin." },
        dueDate: {
          type: "string",
          description: "Date limite au format YYYY-MM-DD, ou chaine vide si inconnue.",
        },
      },
      required: ["subject", "type", "priority", "summary", "dueDate"],
    },
    extractedEntities: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          type: { type: "string", description: "Type d'entite detecte." },
          value: { type: "string", description: "Valeur associee a cette entite." },
        },
        required: ["type", "value"],
      },
    },
    recommendedActions: {
      type: "array",
      items: {
        type: "string",
        description: "Action metier breve et directement executable.",
      },
    },
    confidenceScore: {
      type: "number",
      description: "Confiance globale entre 0 et 1.",
    },
  },
  required: [
    "contact",
    "request",
    "extractedEntities",
    "recommendedActions",
    "confidenceScore",
  ],
};

// Nettoie une valeur textuelle simple en supprimant les espaces parasites.
function sanitizeString(value) {
  return String(value || "").trim();
}

// Transforme une chaine vide en null pour uniformiser les champs optionnels.
function nullableString(value) {
  const clean = sanitizeString(value);
  return clean || null;
}

// Contraint le score de confiance a une valeur comprise entre 0 et 1.
function clampScore(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0.5;
  }
  return Number(Math.max(0, Math.min(1, numeric)).toFixed(2));
}

// Nettoie et dedoublonne la liste d'entites retournee par le modele.
function normalizeEntities(entities) {
  if (!Array.isArray(entities)) {
    return [];
  }

  const seen = new Set();
  const normalized = [];

  for (const entity of entities) {
    const type = sanitizeString(entity?.type);
    const value = sanitizeString(entity?.value);
    if (!type || !value) {
      continue;
    }

    const key = `${type}::${value}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    normalized.push({ type, value });
  }

  return normalized;
}

// Nettoie la liste d'actions et limite sa taille pour garder une sortie exploitable.
function normalizeActions(actions) {
  if (!Array.isArray(actions)) {
    return [];
  }

  return actions
    .map((action) => sanitizeString(action))
    .filter(Boolean)
    .slice(0, 8);
}

// Ramene le type de demande a une valeur metier autorisee.
function normalizeType(value) {
  return ALLOWED_TYPES.includes(value) ? value : "demande-generale";
}

// Ramene la priorite a une valeur metier autorisee.
function normalizePriority(value) {
  return ALLOWED_PRIORITIES.includes(value) ? value : "normale";
}

// Verifie que la date limite respecte bien le format attendu.
function normalizeDueDate(value) {
  const clean = sanitizeString(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : null;
}

// Normalise la sortie brute du LLM pour la rendre compatible avec le reste du workflow.
function normalizeLlmExtraction(parsed, options = {}) {
  return {
    documentType: "email-simule",
    source: {
      filename: options.filename || "document.txt",
      channel: "inbox-demo",
      receivedAt: options.receivedAt || new Date().toISOString(),
    },
    contact: {
      name: nullableString(parsed?.contact?.name),
      email: nullableString(parsed?.contact?.email),
      phone: nullableString(parsed?.contact?.phone),
      company: nullableString(parsed?.contact?.company),
    },
    request: {
      subject: sanitizeString(parsed?.request?.subject) || "Demande sans objet",
      type: normalizeType(sanitizeString(parsed?.request?.type)),
      priority: normalizePriority(sanitizeString(parsed?.request?.priority)),
      summary: sanitizeString(parsed?.request?.summary),
      dueDate: normalizeDueDate(parsed?.request?.dueDate),
    },
    extractedEntities: normalizeEntities(parsed?.extractedEntities),
    recommendedActions: normalizeActions(parsed?.recommendedActions),
    confidenceScore: clampScore(parsed?.confidenceScore),
  };
}

// Construit les messages envoyes au modele avec les consignes et le document source.
function buildMessages(content, options = {}) {
  const receivedAt = options.receivedAt || new Date().toISOString();

  return [
    {
      role: "system",
      content: [
        "Tu es un moteur d'extraction d'informations pour documents metier entrants.",
        "Retourne une reponse strictement conforme au schema JSON fourni.",
        "N'invente pas d'information: utilise une chaine vide si une valeur est inconnue.",
        `request.type doit etre une des valeurs suivantes: ${ALLOWED_TYPES.join(", ")}.`,
        `request.priority doit etre une des valeurs suivantes: ${ALLOWED_PRIORITIES.join(", ")}.`,
        "request.dueDate doit etre au format YYYY-MM-DD ou une chaine vide.",
        "summary doit etre en francais, bref, utile et factuel.",
        "recommendedActions doit contenir de courtes actions metier en francais.",
        "extractedEntities doit refleter les informations extraites les plus importantes.",
      ].join(" "),
    },
    {
      role: "user",
      content: [
        `Date de reception: ${receivedAt}.`,
        `Nom du fichier: ${options.filename || "document.txt"}.`,
        "Analyse le document ci-dessous et produis uniquement les donnees structurees demandees.",
        "",
        content,
      ].join("\n"),
    },
  ];
}

// Demande a Groq une extraction JSON stricte conforme au schema metier du projet.
async function extractStructuredDataWithGroq(content, options = {}) {
  const completion = await createGroqStructuredChatCompletion({
    messages: buildMessages(content, options),
    schemaName: "business_document_extraction",
    schema: EXTRACTION_SCHEMA,
  });

  return {
    extraction: normalizeLlmExtraction(completion.parsed, options),
    meta: {
      provider: "groq",
      model: completion.model,
      usage: completion.usage,
      strict: completion.strict,
    },
  };
}

module.exports = {
  extractStructuredDataWithGroq,
};
