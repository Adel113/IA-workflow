const { extractStructuredData: extractStructuredDataLocal } = require("./extractor");
const { extractStructuredDataWithGroq } = require("./llm-extractor");
const { getConfiguredGroqApiKey } = require("../services/groq-client");

// Retourne la premiere valeur non vide entre une proposition distante et une valeur de secours.
function pickNonEmpty(preferred, fallback) {
  if (preferred !== null && preferred !== undefined && preferred !== "") {
    return preferred;
  }
  return fallback;
}

// Dedoublonne les entites pour eviter les repetitions entre extraction locale et distante.
function dedupeEntities(entities) {
  const seen = new Set();
  const result = [];

  for (const entity of entities || []) {
    const type = String(entity?.type || "").trim();
    const value = String(entity?.value || "").trim();
    if (!type || !value) {
      continue;
    }

    const key = `${type}::${value}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push({ type, value });
  }

  return result;
}

// On prefere les champs du LLM quand ils sont renseignes, sinon on conserve la base locale.
function mergeExtractions(localExtraction, llmExtraction) {
  return {
    ...localExtraction,
    documentType: llmExtraction.documentType || localExtraction.documentType,
    source: localExtraction.source,
    contact: {
      name: pickNonEmpty(llmExtraction.contact?.name, localExtraction.contact?.name),
      email: pickNonEmpty(llmExtraction.contact?.email, localExtraction.contact?.email),
      phone: pickNonEmpty(llmExtraction.contact?.phone, localExtraction.contact?.phone),
      company: pickNonEmpty(llmExtraction.contact?.company, localExtraction.contact?.company),
    },
    request: {
      subject: pickNonEmpty(llmExtraction.request?.subject, localExtraction.request?.subject),
      type: pickNonEmpty(llmExtraction.request?.type, localExtraction.request?.type),
      priority: pickNonEmpty(llmExtraction.request?.priority, localExtraction.request?.priority),
      summary: pickNonEmpty(llmExtraction.request?.summary, localExtraction.request?.summary),
      dueDate: pickNonEmpty(llmExtraction.request?.dueDate, localExtraction.request?.dueDate),
    },
    extractedEntities: dedupeEntities([
      ...(llmExtraction.extractedEntities || []),
      ...(localExtraction.extractedEntities || []),
    ]),
    recommendedActions:
      Array.isArray(llmExtraction.recommendedActions) && llmExtraction.recommendedActions.length > 0
        ? llmExtraction.recommendedActions
        : localExtraction.recommendedActions,
    confidenceScore:
      typeof llmExtraction.confidenceScore === "number"
        ? llmExtraction.confidenceScore
        : localExtraction.confidenceScore,
  };
}

// Choisit le moteur d'extraction, gere le fallback et renvoie un resultat normalise.
async function extractStructuredData(content, options = {}) {
  // Le moteur local sert de socle robuste, meme si Groq est indisponible ou incomplet.
  const localExtraction = extractStructuredDataLocal(content, options);
  const requestedProvider = String(
    options.provider || process.env.EXTRACTION_PROVIDER || "auto"
  ).toLowerCase();
  const strictExtraction = process.env.EXTRACTION_STRICT === "true";

  const remoteCandidates = [];
  if (requestedProvider === "groq") {
    remoteCandidates.push("groq");
  } else if (requestedProvider === "auto") {
    if (getConfiguredGroqApiKey()) {
      remoteCandidates.push("groq");
    }
  }

  if (remoteCandidates.length === 0) {
    return {
      extraction: localExtraction,
      meta: {
        provider: "local",
        fallbackReason:
          requestedProvider === "groq"
            ? "groq_api_key_missing"
            : "no_remote_provider_configured",
      },
    };
  }

  const errors = [];

  // En mode auto, on tente le provider distant configure puis on revient au local en secours.
  for (const provider of remoteCandidates) {
    try {
      const llmResult = await extractStructuredDataWithGroq(content, options);

      return {
        extraction: mergeExtractions(localExtraction, llmResult.extraction),
        meta: llmResult.meta,
      };
    } catch (error) {
      errors.push({
        provider,
        message: error.message,
        statusCode: error.statusCode || null,
      });

      if (requestedProvider === provider && strictExtraction) {
        throw error;
      }
    }
  }

  return {
    extraction: localExtraction,
    meta: {
      provider: "local",
      fallbackReason: `${remoteCandidates[0]}_error`,
      fallbackErrors: errors,
      attemptedProviders: remoteCandidates,
    },
  };
}

module.exports = {
  extractStructuredData,
};
