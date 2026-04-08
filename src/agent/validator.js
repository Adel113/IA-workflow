const ALLOWED_TYPES = new Set([
  "support",
  "devis",
  "facturation",
  "contrat",
  "rendez-vous",
  "recrutement",
  "demande-generale",
]);

const ALLOWED_PRIORITIES = new Set(["haute", "moyenne", "normale"]);

// Verifie que l'extraction contient le minimum metier necessaire avant de lancer les actions.
function validateExtraction(extraction) {
  const errors = [];
  const warnings = [];

  if (!extraction?.contact?.email) {
    errors.push({
      field: "contact.email",
      message: "Adresse email manquante.",
    });
  }

  if (!extraction?.request?.subject || extraction.request.subject.length < 5) {
    errors.push({
      field: "request.subject",
      message: "Objet de demande insuffisant.",
    });
  }

  if (!extraction?.request?.summary || extraction.request.summary.length < 15) {
    errors.push({
      field: "request.summary",
      message: "Resume trop court pour lancer les actions automatiques.",
    });
  }

  if (!ALLOWED_TYPES.has(extraction?.request?.type)) {
    errors.push({
      field: "request.type",
      message: "Type de demande non reconnu.",
    });
  }

  if (!ALLOWED_PRIORITIES.has(extraction?.request?.priority)) {
    errors.push({
      field: "request.priority",
      message: "Priorite non reconnue.",
    });
  }

  if (!extraction?.contact?.name) {
    warnings.push({
      field: "contact.name",
      message: "Nom du contact non detecte.",
    });
  }

  if (!extraction?.contact?.company) {
    warnings.push({
      field: "contact.company",
      message: "Entreprise non detectee.",
    });
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

module.exports = {
  validateExtraction,
};
