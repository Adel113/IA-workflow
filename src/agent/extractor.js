// Retourne la valeur associee au premier label trouve dans une liste de lignes.
function getLabelValue(lines, labels) {
  const normalizedLabels = labels.map((label) => label.toLowerCase());

  for (const line of lines) {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) {
      continue;
    }

    const rawLabel = line.slice(0, separatorIndex).trim().toLowerCase();
    if (normalizedLabels.includes(rawLabel)) {
      return line.slice(separatorIndex + 1).trim();
    }
  }

  return null;
}

// Retourne la premiere occurrence capturee par une expression reguliere.
function firstMatch(text, regex) {
  const match = text.match(regex);
  return match ? match[1] || match[0] : null;
}

// Normalise une chaine en capitalisant chaque mot.
function toSentenceCase(value) {
  if (!value) {
    return value;
  }

  return value
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

// Convertit une date francaise ou ISO vers le format interne YYYY-MM-DD.
function parseDate(rawValue) {
  if (!rawValue) {
    return null;
  }

  const isoMatch = rawValue.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const frMatch = rawValue.match(/\b(\d{2})[\/.-](\d{2})[\/.-](\d{4})\b/);
  if (frMatch) {
    return `${frMatch[3]}-${frMatch[2]}-${frMatch[1]}`;
  }

  return null;
}

// Nettoie un numero de telephone en conservant seulement les caracteres utiles.
function normalizePhone(rawPhone) {
  if (!rawPhone) {
    return null;
  }

  const compact = rawPhone.replace(/[^\d+]/g, "");
  return compact || null;
}

// Deduit l'objet principal du document a partir des lignes les plus explicites.
function inferSubject(lines) {
  return (
    getLabelValue(lines, ["objet", "subject"]) ||
    lines.find((line) => line.length > 12) ||
    "Demande sans objet"
  );
}

// Cherche la premiere adresse email presente dans le texte.
function inferEmail(text) {
  return firstMatch(text, /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i);
}

// Cherche un numero dans un champ explicite ou directement dans le texte.
function inferPhone(text, lines) {
  return normalizePhone(
    getLabelValue(lines, ["telephone", "téléphone", "phone", "mobile"]) ||
      firstMatch(text, /((?:\+?\d[\s().-]*){8,}\d)/)
  );
}

// Deduit le nom du contact a partir d'un champ, d'une intro ou d'une signature.
function inferName(text, lines) {
  const directValue = getLabelValue(lines, ["nom", "name", "contact"]);
  if (directValue) {
    return toSentenceCase(directValue);
  }

  const intro = firstMatch(
    text,
    /\b(?:je suis|moi c'est|mon nom est|my name is)\s+([A-Za-zÀ-ÿ' -]{3,60})/i
  );
  if (intro) {
    return toSentenceCase(intro.trim());
  }

  const signatureCandidate = [...lines]
    .reverse()
    .find((line) => /^[A-Za-zÀ-ÿ' -]{3,40}$/.test(line));

  return signatureCandidate ? toSentenceCase(signatureCandidate) : null;
}

// Deduit l'entreprise a partir d'un champ, du texte ou du domaine email.
function inferCompany(email, lines, text) {
  const directValue = getLabelValue(lines, ["societe", "société", "entreprise", "company"]);
  if (directValue) {
    return directValue;
  }

  const companyInText = firstMatch(
    text,
    /\b(?:chez|pour|from)\s+([A-Z][A-Za-z0-9&' -]{2,40})/i
  );
  if (companyInText) {
    return companyInText.trim();
  }

  if (!email) {
    return null;
  }

  const domain = email.split("@")[1] || "";
  const company = domain.split(".")[0];
  return company ? company.charAt(0).toUpperCase() + company.slice(1) : null;
}

// Compte combien de fois un ensemble de motifs apparait dans le texte.
function countKeywordMatches(text, patterns) {
  return patterns.reduce((total, pattern) => {
    const matches = text.match(pattern);
    return total + (matches ? matches.length : 0);
  }, 0);
}

// Attribue un type metier selon les mots-cles dominants du document.
function classifyRequestType(text) {
  const lower = text.toLowerCase();
  const scoreByType = {
    devis: countKeywordMatches(lower, [/devis/g, /tarif/g, /pricing/g, /quote/g, /proposition/g]),
    facturation: countKeywordMatches(lower, [/facture/g, /paiement/g, /invoice/g, /reglement/g]),
    contrat: countKeywordMatches(lower, [/contrat/g, /renouvellement/g, /abonnement/g]),
    "rendez-vous": countKeywordMatches(lower, [/rdv/g, /rendez-vous/g, /meeting/g, /demo/g, /appel/g, /visioconference/g]),
    recrutement: countKeywordMatches(lower, [/candidature/g, /recrutement/g, /\bcv\b/g, /emploi/g]),
    support: countKeywordMatches(lower, [/incident/g, /erreur/g, /panne/g, /bug/g, /bloqu/g, /ticket/g, /assistance/g]),
  };

  const sortedScores = Object.entries(scoreByType).sort((left, right) => right[1] - left[1]);
  if (sortedScores[0][1] > 0) {
    return sortedScores[0][0];
  }

  return "demande-generale";
}

// Attribue une priorite selon les indices d'urgence presents dans le texte.
function classifyPriority(text) {
  const lower = text.toLowerCase();

  if (/(critique|urgent|urgence|asap|immediat|bloqu|today|aujourd'hui)/.test(lower)) {
    return "haute";
  }
  if (/(important|des que possible|rapidement|cette semaine)/.test(lower)) {
    return "moyenne";
  }

  return "normale";
}

// Recherche une date limite explicite dans les labels ou dans le corps du message.
function inferDueDate(text, lines) {
  return (
    parseDate(getLabelValue(lines, ["date limite", "deadline", "echeance", "échéance"])) ||
    parseDate(
      firstMatch(
        text,
        /\b(?:avant|pour le|d'ici le)\s+(\d{2}[\/.-]\d{2}[\/.-]\d{4}|\d{4}-\d{2}-\d{2})/i
      )
    )
  );
}

// Construit un resume court en retirant les lignes de metadonnees trop evidentes.
function buildSummary(lines, subject) {
  const ignoredPatterns = [
    /^(objet|subject|nom|name|contact|telephone|téléphone|phone|societe|société|entreprise|company|date limite|deadline|bonjour|merci|cordialement|bien a vous|bien à vous)/i,
  ];

  const bodyLines = lines.filter((line) => {
    if (line === subject) {
      return false;
    }
    return !ignoredPatterns.some((pattern) => pattern.test(line));
  });

  const summary = bodyLines.join(" ").replace(/\s+/g, " ").trim();
  return summary.slice(0, 320) || subject;
}

// Transforme les informations detectees en liste d'entites normalisees.
function extractEntities({ name, email, phone, company, type, priority, dueDate }) {
  const entities = [];
  const register = (entityType, value) => {
    if (value) {
      entities.push({ type: entityType, value });
    }
  };

  register("contact_name", name);
  register("contact_email", email);
  register("contact_phone", phone);
  register("company", company);
  register("request_type", type);
  register("priority", priority);
  register("due_date", dueDate);

  return entities;
}

// Propose quelques actions standard selon le type de demande et sa priorite.
function buildRecommendedActions(type, priority) {
  const actions = ["Journaliser le traitement pour audit."];

  if (type === "support") {
    actions.push("Creer un ticket d'incident dans l'outil interne.");
  }
  if (type === "devis") {
    actions.push("Transmettre la demande a l'equipe commerciale.");
  }
  if (type === "facturation") {
    actions.push("Envoyer la demande au service comptable.");
  }
  if (type === "rendez-vous") {
    actions.push("Proposer un creneau de rendez-vous au demandeur.");
  }
  if (priority === "haute") {
    actions.push("Notifier un responsable pour traitement prioritaire.");
  }

  return actions;
}

// Calcule un score de confiance simple selon la richesse des informations trouvees.
function computeConfidence(contact, request) {
  let score = 0.35;

  if (contact.email) {
    score += 0.2;
  }
  if (contact.name) {
    score += 0.15;
  }
  if (contact.company) {
    score += 0.1;
  }
  if (request.summary && request.summary.length > 40) {
    score += 0.1;
  }
  if (request.dueDate) {
    score += 0.1;
  }

  return Number(Math.min(score, 0.98).toFixed(2));
}

// Toute l'extraction locale repose sur des heuristiques simples pour rester deterministe et explicable.
function extractStructuredData(content, options = {}) {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const subject = inferSubject(lines);
  const email = inferEmail(content);
  const phone = inferPhone(content, lines);
  const name = inferName(content, lines);
  const company = inferCompany(email, lines, content);
  const type = classifyRequestType(content);
  const priority = classifyPriority(content);
  const dueDate = inferDueDate(content, lines);
  const summary = buildSummary(lines, subject);

  const contact = { name, email, phone, company };
  const request = { subject, type, priority, summary, dueDate };

  return {
    documentType: "email-simule",
    source: {
      filename: options.filename || "document.txt",
      channel: "inbox-demo",
      receivedAt: new Date().toISOString(),
    },
    contact,
    request,
    extractedEntities: extractEntities({ name, email, phone, company, type, priority, dueDate }),
    recommendedActions: buildRecommendedActions(type, priority),
    confidenceScore: computeConfidence(contact, request),
  };
}

module.exports = {
  extractStructuredData,
};
