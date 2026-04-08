require("../utils/load-env");

const DEFAULT_BASE_URL = process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1";
const DEFAULT_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
const STRICT_MODELS = new Set(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);

// Cree une erreur HTTP enrichie pour normaliser les echecs de l'API Groq.
function createHttpError(statusCode, message, details = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

// Retourne la cle API Groq actuellement configuree.
function getConfiguredGroqApiKey() {
  return process.env.GROQ_API_KEY || "";
}

// Construit l'URL finale du endpoint chat completions Groq.
function buildChatCompletionsUrl() {
  return `${(process.env.GROQ_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "")}/chat/completions`;
}

// Determine si Groq doit imposer un schema strict pour le modele demande.
function isStrictModeEnabled(model) {
  if (process.env.GROQ_STRUCTURED_STRICT !== undefined) {
    return process.env.GROQ_STRUCTURED_STRICT === "true";
  }

  return STRICT_MODELS.has(model);
}

// Envoie une demande d'extraction structuree a Groq et parse la reponse JSON.
async function createStructuredChatCompletion({ messages, schemaName, schema, timeoutMs = 60000 }) {
  const apiKey = getConfiguredGroqApiKey();
  if (!apiKey) {
    throw createHttpError(500, "GROQ_API_KEY n'est pas configuree.");
  }

  const model = process.env.GROQ_MODEL || DEFAULT_MODEL;
  const strict = isStrictModeEnabled(model);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(buildChatCompletionsUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: schemaName,
            strict,
            schema,
          },
        },
      }),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      throw createHttpError(
        response.status,
        "La requete Groq a echoue.",
        payload || { statusText: response.statusText }
      );
    }

    const message = payload?.choices?.[0]?.message;
    const content = typeof message?.content === "string" ? message.content : "";

    if (!content) {
      throw createHttpError(502, "Groq n'a pas retourne de contenu JSON exploitable.", {
        payload,
      });
    }

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      throw createHttpError(502, "Groq a retourne un JSON invalide.", {
        rawContent: content,
      });
    }

    return {
      model: payload.model || model,
      usage: payload.usage || null,
      rawContent: content,
      parsed,
      strict,
    };
  } catch (error) {
    if (error.name === "AbortError") {
      throw createHttpError(504, "La requete Groq a expire.");
    }
    if (error.statusCode) {
      throw error;
    }
    throw createHttpError(502, "Impossible de contacter Groq.", {
      cause: error.message,
    });
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  DEFAULT_MODEL,
  buildChatCompletionsUrl,
  createStructuredChatCompletion,
  getConfiguredGroqApiKey,
  isStrictModeEnabled,
};
