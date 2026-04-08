const crypto = require("crypto");
const { validateExtraction } = require("./validator");
const { createRunLogger } = require("../services/logger");
const { extractStructuredData } = require("./structured-extractor");
const {
  saveSourceDocument,
  insertWorkflowRecord,
  listWorkflowRecords,
} = require("../services/database");
const { generateSummaryPdf } = require("../services/pdf");

// Cree une erreur HTTP enrichie pour remonter un statut et des details coherents.
function createHttpError(statusCode, message, details = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

// Orchestre le traitement complet d'un document, de l'extraction jusqu'aux artefacts finaux.
async function runWorkflow({ content, filename }) {
  if (!content || !content.trim()) {
    throw createHttpError(400, "Le document source est vide.");
  }

  // Chaque execution recoit son propre identifiant et son propre journal d'evenements.
  const processId = crypto.randomUUID();
  const logger = createRunLogger(processId);
  const trimmedContent = content.trim();

  await logger.log("reception", "completed", {
    filename: filename || "document.txt",
    characters: trimmedContent.length,
  });

  await logger.log("analyse", "started", {
    preview: trimmedContent.slice(0, 120),
  });

  const { extraction, meta: extractionMeta } = await extractStructuredData(trimmedContent, {
    filename,
    receivedAt: new Date().toISOString(),
  });

  await logger.log("extraction_json", "completed", {
    requestType: extraction.request.type,
    confidenceScore: extraction.confidenceScore,
    entityCount: extraction.extractedEntities.length,
    provider: extractionMeta.provider,
    model: extractionMeta.model || null,
  });

  const validation = validateExtraction(extraction);

  await logger.log("validation", validation.isValid ? "completed" : "failed", {
    errorCount: validation.errors.length,
    warningCount: validation.warnings.length,
  });

  // On stoppe ici pour eviter d'enregistrer ou de generer un PDF a partir de donnees trop faibles.
  if (!validation.isValid) {
    return {
      processId,
      status: "validation_failed",
      extraction,
      validation,
      timeline: logger.events,
    };
  }

  await logger.log("actions", "started", {
    actions: extraction.recommendedActions.length,
  });

  // A partir d'ici, on materialise le resultat final dans les artefacts locaux du projet.
  const sourceDocument = await saveSourceDocument(processId, trimmedContent, filename);

  const record = {
    id: processId,
    createdAt: new Date().toISOString(),
    status: "completed",
    sourceDocument,
    contact: extraction.contact,
    request: extraction.request,
    extractedEntities: extraction.extractedEntities,
    recommendedActions: extraction.recommendedActions,
    confidenceScore: extraction.confidenceScore,
    extractionMeta,
  };

  const pdf = await generateSummaryPdf(record);
  record.pdf = pdf;

  await insertWorkflowRecord(record);

  await logger.log("actions", "completed", {
    recordId: record.id,
    pdfFile: pdf.filename,
  });

  await logger.log("workflow", "completed", {
    recordsVisible: (await listWorkflowRecords(10)).length,
  });

  return {
    processId,
    status: "completed",
    extraction,
    extractionMeta,
    validation,
    databaseRecord: record,
    pdf,
    timeline: logger.events,
  };
}

module.exports = {
  createHttpError,
  runWorkflow,
};
