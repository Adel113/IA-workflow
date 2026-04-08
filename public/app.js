const form = document.getElementById("workflowForm");
const sampleBtn = document.getElementById("sampleBtn");
const submitBtn = document.getElementById("submitBtn");
const fileInput = document.getElementById("fileInput");
const fileNotice = document.getElementById("fileNotice");
const providerBadge = document.getElementById("providerBadge");
const providerHint = document.getElementById("providerHint");
const contentField = document.getElementById("content");
const filenameField = document.getElementById("filename");
const statusLine = document.getElementById("statusLine");
const jsonOutput = document.getElementById("jsonOutput");
const validationOutput = document.getElementById("validationOutput");
const timelineOutput = document.getElementById("timelineOutput");
const recordsOutput = document.getElementById("recordsOutput");
const gmailConnectBtn = document.getElementById("gmailConnectBtn");
const gmailRefreshBtn = document.getElementById("gmailRefreshBtn");
const gmailDisconnectBtn = document.getElementById("gmailDisconnectBtn");
const gmailStatusLine = document.getElementById("gmailStatusLine");
const gmailList = document.getElementById("gmailList");
const DEFAULT_PROVIDER_HINT =
  "Le badge indiquera si l'extraction a ete faite par Groq ou par le moteur local. L'OCR local intervient en amont pour les images et PDF scannes.";

let isBusy = false;
let gmailState = {
  configured: false,
  connected: false,
  emailAddress: null,
};

// Echappe une chaine pour l'inserer sans risque dans du HTML.
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Formate une date pour l'affichage utilisateur en francais.
function formatDisplayDate(value) {
  if (!value) {
    return "Date inconnue";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString("fr-FR");
}

// Sur mobile, on ramene doucement l'utilisateur vers la zone qui vient d'etre mise a jour.
function scrollElementIntoView(element) {
  if (!element || !window.matchMedia("(max-width: 1120px)").matches) {
    return;
  }

  window.setTimeout(() => {
    element.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 80);
}

// Active ou desactive les boutons Gmail selon l'etat courant de l'interface.
function syncGmailButtons() {
  gmailConnectBtn.disabled = isBusy || !gmailState.configured || gmailState.connected;
  gmailRefreshBtn.disabled = isBusy || !gmailState.connected;
  gmailDisconnectBtn.disabled = isBusy || !gmailState.connected;
}

// Met l'interface en mode charge ou disponible pendant les actions reseau.
function setBusy(nextBusy) {
  isBusy = nextBusy;
  submitBtn.disabled = nextBusy;
  sampleBtn.disabled = nextBusy;
  fileInput.disabled = nextBusy;
  form.setAttribute("aria-busy", String(nextBusy));
  gmailList.setAttribute("aria-busy", String(nextBusy));
  syncGmailButtons();
}

// Met a jour le badge visuel qui indique quel moteur a ete utilise.
function setProviderBadge(kind, label, hint) {
  providerBadge.className = `provider-badge provider-badge--${kind}`;
  providerBadge.textContent = label;
  providerHint.textContent = hint;
}

// Traduit les metadonnees d'extraction en libelles lisibles dans l'interface.
function describeProvider(extractionMeta) {
  const provider = extractionMeta && extractionMeta.provider;

  if (provider === "groq") {
    return {
      badgeKind: "groq",
      badgeLabel: `Extraction par Groq${extractionMeta.model ? ` - ${extractionMeta.model}` : ""}`,
      hint: "Le JSON structure provient du provider Groq.",
      statusLabel: `Groq (${extractionMeta.model || "modele configure"})`,
    };
  }

  const fallbackReason =
    extractionMeta && extractionMeta.fallbackReason
      ? ` Raison: ${extractionMeta.fallbackReason}.`
      : "";

  return {
    badgeKind: "local",
    badgeLabel: "Extraction par moteur local",
    hint: `Le workflow n'a pas utilise de provider distant pour cette execution.${fallbackReason}`,
    statusLabel: "moteur local",
  };
}

// Resume de facon lisible quand l'OCR a ete mobilise pendant l'ingestion du fichier.
function describeOcrUsage(sourceMeta) {
  if (!sourceMeta || !sourceMeta.ocr || !sourceMeta.ocr.used) {
    return "";
  }

  if (sourceMeta.ocr.mode === "image") {
    return " OCR applique sur l'image importee avant extraction.";
  }

  const truncatedNote =
    sourceMeta.ocr.truncated && sourceMeta.ocr.totalPages
      ? ` ${sourceMeta.ocr.pagesProcessed} page(s) analysee(s) sur ${sourceMeta.ocr.totalPages}.`
      : "";

  return ` OCR applique sur un PDF scanne.${truncatedNote}`;
}

// Convertit un fichier selectionne en Base64 pour l'envoyer a l'API.
function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const result = String(reader.result || "");
      const commaIndex = result.indexOf(",");
      resolve(commaIndex === -1 ? result : result.slice(commaIndex + 1));
    };

    reader.onerror = () => {
      reject(reader.error || new Error("Lecture du fichier impossible."));
    };

    reader.readAsDataURL(file);
  });
}

// Affiche le resultat de validation serveur sous forme de blocs lisibles.
function renderValidation(validation) {
  if (!validation) {
    validationOutput.innerHTML = '<p class="empty-state">Aucune validation disponible.</p>';
    return;
  }

  const sections = [];

  sections.push(`
    <article class="callout ${validation.isValid ? "success" : "error"}">
      <strong>${validation.isValid ? "Validation reussie" : "Validation bloquante"}</strong>
      <div>Controle execute a ${formatDisplayDate(validation.checkedAt)}.</div>
    </article>
  `);

  if (validation.errors.length > 0) {
    sections.push(
      validation.errors
        .map(
          (error) => `
            <article class="callout error">
              <strong>${escapeHtml(error.field)}</strong>
              <div>${escapeHtml(error.message)}</div>
            </article>
          `
        )
        .join("")
    );
  }

  if (validation.warnings.length > 0) {
    sections.push(
      validation.warnings
        .map(
          (warning) => `
            <article class="callout warning">
              <strong>${escapeHtml(warning.field)}</strong>
              <div>${escapeHtml(warning.message)}</div>
            </article>
          `
        )
        .join("")
    );
  }

  validationOutput.innerHTML = sections.join("");
}

// Affiche la chronologie des etapes executees pendant le workflow.
function renderTimeline(timeline) {
  if (!timeline || timeline.length === 0) {
    timelineOutput.innerHTML = '<p class="empty-state">Aucune etape journalisee.</p>';
    return;
  }

  timelineOutput.innerHTML = timeline
    .map(
      (item) => `
        <article class="timeline-item">
          <header>
            <strong>${escapeHtml(item.step)}</strong>
            <span class="badge">${escapeHtml(item.status)}</span>
          </header>
          <time>${formatDisplayDate(item.timestamp)}</time>
          <p>${escapeHtml(JSON.stringify(item.details))}</p>
        </article>
      `
    )
    .join("");
}

// Affiche la liste des traitements deja sauvegardes localement.
function renderRecords(records) {
  if (!records || records.length === 0) {
    recordsOutput.innerHTML = '<p class="empty-state">Aucun document persiste pour le moment.</p>';
    return;
  }

  recordsOutput.innerHTML = records
    .map((record) => {
      const provider = record.extractionMeta && record.extractionMeta.provider
        ? record.extractionMeta.provider
        : "local";
      const providerModel = record.extractionMeta && record.extractionMeta.model
        ? ` - ${record.extractionMeta.model}`
        : "";

      return `
        <article class="record-card">
          <header>
            <strong>${escapeHtml(record.request.subject)}</strong>
            <span class="badge">${escapeHtml(record.request.priority)}</span>
          </header>
          <time>${formatDisplayDate(record.createdAt)}</time>
          <p>${escapeHtml(record.contact.name || "Contact non detecte")} - ${escapeHtml(record.contact.email || "Email manquant")}</p>
          <p>${escapeHtml(record.request.type)} - confiance ${escapeHtml(record.confidenceScore)}</p>
          <p>Extraction ${escapeHtml(provider)}${escapeHtml(providerModel)}</p>
          <div class="record-links">
            <a href="${escapeHtml(record.sourceDocument.relativeUrl)}" target="_blank" rel="noreferrer">Document source</a>
            <a href="${escapeHtml(record.pdf.relativeUrl)}" target="_blank" rel="noreferrer">Synthese PDF</a>
            <button
              class="danger-button"
              type="button"
              data-action="delete-record"
              data-record-id="${escapeHtml(record.id)}"
              data-record-subject="${escapeHtml(record.request.subject)}"
            >
              Supprimer
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

// Reformate un email Gmail detaille en texte unique pour l'editeur.
function formatGmailComposerContent(message) {
  return [
    `Objet: ${message.subject || "Sans objet"}`,
    `De: ${message.from || "Inconnu"}`,
    `A: ${message.to || "Inconnu"}`,
    `Date: ${message.date || "Inconnue"}`,
    "",
    message.body || message.snippet || "",
  ]
    .join("\n")
    .trim();
}

// Remplit l'editeur principal avec le contenu d'un email Gmail.
function populateComposerFromGmailMessage(message) {
  fileInput.value = "";
  fileNotice.textContent = "Aucun fichier selectionne.";
  filenameField.value = message.filename || `gmail-${message.id || "message"}.txt`;
  contentField.value = formatGmailComposerContent(message);
}

// Met a jour l'etat visuel de la connexion Gmail.
function renderGmailStatus(status) {
  gmailState = {
    configured: Boolean(status && status.configured),
    connected: Boolean(status && status.connected),
    emailAddress: status && status.emailAddress ? status.emailAddress : null,
  };

  if (!gmailState.configured) {
    gmailStatusLine.textContent =
      "Gmail n'est pas configure. Ajoutez GMAIL_CLIENT_ID et GMAIL_CLIENT_SECRET dans .env.";
  } else if (!gmailState.connected) {
    gmailStatusLine.textContent =
      "Gmail est configure mais aucune boite n'est connectee. Cliquez sur Connecter Gmail.";
  } else {
    gmailStatusLine.textContent = `Connecte a ${gmailState.emailAddress || "votre compte Gmail"}. Selectionnez un email pour le charger ou lancer l'extraction directement.`;
  }

  syncGmailButtons();
}

// Affiche la liste des emails Gmail dans le panneau dedie.
function renderGmailMessages(messages) {
  if (!gmailState.configured) {
    gmailList.innerHTML =
      '<p class="empty-state">Ajoutez vos identifiants OAuth Google pour activer Gmail.</p>';
    return;
  }

  if (!gmailState.connected) {
    gmailList.innerHTML =
      '<p class="empty-state">Connectez Gmail pour afficher vos derniers emails.</p>';
    return;
  }

  if (!messages || messages.length === 0) {
    gmailList.innerHTML =
      '<p class="empty-state">Aucun email recent trouve dans la boite de reception.</p>';
    return;
  }

  gmailList.innerHTML = messages
    .map(
      (message) => `
        <article class="gmail-item">
          <header>
            <strong>${escapeHtml(message.subject || "(Sans objet)")}</strong>
            <span class="badge">${escapeHtml(formatDisplayDate(message.date || message.internalDate))}</span>
          </header>
          <p class="gmail-meta">${escapeHtml(message.from || "Expediteur inconnu")}</p>
          <p class="gmail-snippet">${escapeHtml(message.snippet || "Aucun apercu disponible.")}</p>
          <div class="record-links">
            <button
              class="ghost-button"
              type="button"
              data-action="gmail-load"
              data-message-id="${escapeHtml(message.id)}"
            >
              Charger
            </button>
            <button
              class="primary-button"
              type="button"
              data-action="gmail-process"
              data-message-id="${escapeHtml(message.id)}"
            >
              Extraire
            </button>
          </div>
        </article>
      `
    )
    .join("");
}

// Recharge l'historique des traitements depuis l'API.
async function loadRecords() {
  const response = await fetch("/api/records");
  const payload = await response.json();
  renderRecords(payload.records || []);
}

// Supprime un traitement apres confirmation utilisateur.
async function deleteRecord(recordId, recordSubject) {
  const confirmed = window.confirm(
    `Supprimer definitivement le document "${recordSubject}" et ses fichiers generes ?`
  );

  if (!confirmed) {
    return;
  }

  setBusy(true);
  statusLine.textContent = "Suppression du document en cours...";

  try {
    const response = await fetch(`/api/records/${encodeURIComponent(recordId)}`, {
      method: "DELETE",
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Suppression impossible.");
    }

    statusLine.textContent = "Document supprime avec succes.";
    await loadRecords();
  } catch (error) {
    statusLine.textContent = `Erreur de suppression: ${error.message}`;
  } finally {
    setBusy(false);
  }
}

// Interroge l'API pour connaitre l'etat de la session Gmail.
async function loadGmailStatus() {
  const response = await fetch("/api/gmail/status");
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Impossible de verifier la connexion Gmail.");
  }

  renderGmailStatus(payload);

  if (payload.connected) {
    await loadGmailMessages();
  } else {
    renderGmailMessages([]);
  }

  return payload;
}

// Charge les derniers emails Gmail et les affiche dans l'interface.
async function loadGmailMessages() {
  if (!gmailState.connected) {
    renderGmailMessages([]);
    return [];
  }

  const response = await fetch("/api/gmail/messages?limit=12");
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Impossible de charger les emails Gmail.");
  }

  renderGmailMessages(payload.messages || []);
  return payload.messages || [];
}

// Demarre le flux de connexion OAuth Gmail.
async function connectGmail() {
  setBusy(true);
  gmailStatusLine.textContent = "Preparation de la connexion Gmail...";

  try {
    const response = await fetch("/api/gmail/auth-url");
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Connexion Gmail indisponible.");
    }

    window.location.href = payload.url;
  } catch (error) {
    gmailStatusLine.textContent = `Connexion Gmail impossible: ${error.message}`;
    setBusy(false);
  }
}

// Deconnecte la session Gmail locale.
async function disconnectGmail() {
  setBusy(true);
  gmailStatusLine.textContent = "Deconnexion Gmail en cours...";

  try {
    const response = await fetch("/api/gmail/session", {
      method: "DELETE",
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Deconnexion Gmail impossible.");
    }

    renderGmailStatus({
      configured: gmailState.configured,
      connected: false,
      emailAddress: null,
    });
    renderGmailMessages([]);
    gmailStatusLine.textContent = "La boite Gmail a ete deconnectee.";
  } catch (error) {
    gmailStatusLine.textContent = `Erreur deconnexion Gmail: ${error.message}`;
  } finally {
    setBusy(false);
  }
}

// Recupere le detail d'un email Gmail et le charge dans l'editeur.
async function loadGmailMessageIntoEditor(messageId) {
  setBusy(true);
  gmailStatusLine.textContent = "Chargement de l'email Gmail...";

  try {
    const response = await fetch(`/api/gmail/messages/${encodeURIComponent(messageId)}`);
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "Lecture Gmail impossible.");
    }

    populateComposerFromGmailMessage(payload.message);
    statusLine.textContent = `Email Gmail charge dans l'editeur: ${payload.message.subject || "Sans objet"}.`;
    gmailStatusLine.textContent = "Email charge dans l'editeur. Vous pouvez corriger le contenu avant traitement.";
    scrollElementIntoView(contentField);
  } catch (error) {
    gmailStatusLine.textContent = `Erreur Gmail: ${error.message}`;
  } finally {
    setBusy(false);
  }
}

// Centralise l'affichage du resultat, quel que soit le point d'entree.
async function applyWorkflowResponse(response, payload, options = {}) {
  jsonOutput.textContent = JSON.stringify(payload.extraction || payload, null, 2);
  renderValidation(payload.validation);
  renderTimeline(payload.timeline);

  if (payload.gmailMessage) {
    populateComposerFromGmailMessage(payload.gmailMessage);
  }

  if (response.ok) {
    const providerDescription = describeProvider(payload.extractionMeta);
    const originLabel =
      options.originLabel ||
      (payload.ingestion && payload.ingestion.sourceKind === "file" ? "fichier" : "texte");
    const ocrNote = describeOcrUsage(payload.ingestion && payload.ingestion.sourceMeta);

    setProviderBadge(
      providerDescription.badgeKind,
      providerDescription.badgeLabel,
      providerDescription.hint
    );

    statusLine.textContent =
      options.successMessage ||
      `Workflow termine depuis le ${originLabel} avec ${providerDescription.statusLabel}. PDF genere: ${payload.pdf.filename}.${ocrNote}`;
  } else {
    setProviderBadge(
      "error",
      options.errorBadgeLabel || "Extraction distante indisponible",
      payload.error || "Le workflow a echoue avant de produire une extraction exploitable."
    );
    statusLine.textContent = `Workflow bloque: ${payload.error || payload.status || "validation echouee"}`;
  }

  scrollElementIntoView(jsonOutput);
  await loadRecords();
}

// Lance le workflow directement a partir d'un email Gmail selectionne.
async function processGmailMessage(messageId) {
  setBusy(true);
  statusLine.textContent = "Traitement de l'email Gmail en cours...";
  gmailStatusLine.textContent = "Extraction du message Gmail en cours...";
  jsonOutput.textContent = "Traitement...";
  validationOutput.innerHTML = "";
  timelineOutput.innerHTML = "";
  setProviderBadge(
    "pending",
    "Analyse en cours",
    "Le moteur d'extraction est en train de traiter l'email Gmail selectionne."
  );

  try {
    const response = await fetch(`/api/gmail/messages/${encodeURIComponent(messageId)}/process`, {
      method: "POST",
    });
    const payload = await response.json();

    await applyWorkflowResponse(response, payload, {
      originLabel: "email Gmail",
      errorBadgeLabel: "Extraction Gmail indisponible",
    });

    if (response.ok && payload.gmailMessage) {
      gmailStatusLine.textContent = `Email traite: ${payload.gmailMessage.subject || "Sans objet"}.`;
    } else if (!response.ok) {
      gmailStatusLine.textContent = payload.error || "Le workflow Gmail a echoue.";
    }
  } catch (error) {
    setProviderBadge(
      "error",
      "Erreur d'extraction",
      error.message || "Le workflow Gmail n'a pas pu aboutir."
    );
    statusLine.textContent = `Erreur de traitement Gmail: ${error.message}`;
    gmailStatusLine.textContent = `Erreur Gmail: ${error.message}`;
    jsonOutput.textContent = error.stack || String(error);
  } finally {
    setBusy(false);
  }
}

// Lit les parametres de retour OAuth Gmail et affiche le message correspondant.
function handleOauthRedirectMessage() {
  const params = new URLSearchParams(window.location.search);
  const gmailStateParam = params.get("gmail");
  const message = params.get("message");
  const email = params.get("email");

  if (!gmailStateParam) {
    return;
  }

  if (gmailStateParam === "connected") {
    gmailStatusLine.textContent = `Connexion Gmail reussie${email ? ` pour ${email}` : ""}.`;
  } else if (gmailStateParam === "error") {
    gmailStatusLine.textContent = `Connexion Gmail echouee: ${message || "erreur inconnue"}.`;
  }

  window.history.replaceState({}, document.title, window.location.pathname);
}

fileInput.addEventListener("change", async () => {
  const selectedFile = fileInput.files && fileInput.files[0];

  if (!selectedFile) {
    fileNotice.textContent = "Aucun fichier selectionne.";
    return;
  }

  filenameField.value = selectedFile.name;
  fileNotice.textContent = `Fichier pret: ${selectedFile.name} (${selectedFile.type || "type inconnu"})`;

  if (/\.(txt|eml)$/i.test(selectedFile.name)) {
    try {
      contentField.value = await selectedFile.text();
      statusLine.textContent =
        "Fichier texte charge dans l'interface. Vous pouvez le corriger avant traitement.";
    } catch (error) {
      statusLine.textContent = `Fichier detecte mais apercu indisponible: ${error.message}`;
    }
    return;
  }

  if (/\.(pdf)$/i.test(selectedFile.name)) {
    statusLine.textContent =
      "Fichier PDF selectionne. Si le document est scanne, un OCR local sera applique cote serveur.";
    return;
  }

  statusLine.textContent =
    "Image selectionnee. Le texte sera reconnu par OCR cote serveur au lancement.";
});

sampleBtn.addEventListener("click", async () => {
  setBusy(true);
  statusLine.textContent = "Chargement d'un document exemple...";
  setProviderBadge(
    "pending",
    "En attente d'un traitement",
    DEFAULT_PROVIDER_HINT
  );

  try {
    fileInput.value = "";
    fileNotice.textContent = "Aucun fichier selectionne.";
    const response = await fetch("/api/sample");
    contentField.value = await response.text();
    filenameField.value = "email-simule.txt";
    statusLine.textContent = "Exemple pret a etre traite.";
    scrollElementIntoView(contentField);
  } catch (error) {
    statusLine.textContent = `Impossible de charger l'exemple: ${error.message}`;
  } finally {
    setBusy(false);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setBusy(true);
  statusLine.textContent = "Workflow en cours...";
  jsonOutput.textContent = "Traitement...";
  validationOutput.innerHTML = "";
  timelineOutput.innerHTML = "";
  setProviderBadge(
    "pending",
    "Analyse en cours",
    "Le moteur d'extraction est en train de traiter le document. L'OCR local peut etre active automatiquement si le fichier est une image ou un PDF scanne."
  );

  try {
    const selectedFile = fileInput.files && fileInput.files[0];
    const requestBody = selectedFile
      ? {
          filename: selectedFile.name,
          mimeType: selectedFile.type || null,
          fileBase64: await readFileAsBase64(selectedFile),
        }
      : {
          filename: filenameField.value,
          content: contentField.value,
        };

    const response = await fetch("/api/process", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
    });

    const payload = await response.json();
    await applyWorkflowResponse(response, payload);
  } catch (error) {
    setProviderBadge(
      "error",
      "Erreur d'extraction",
      error.message || "Le workflow n'a pas pu joindre le moteur configure."
    );
    statusLine.textContent = `Erreur de traitement: ${error.message}`;
    jsonOutput.textContent = error.stack || String(error);
  } finally {
    setBusy(false);
  }
});

recordsOutput.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }

  if (target.dataset.action !== "delete-record") {
    return;
  }

  const recordId = target.dataset.recordId;
  const recordSubject = target.dataset.recordSubject || "document";

  if (!recordId) {
    statusLine.textContent = "Suppression impossible: identifiant manquant.";
    return;
  }

  await deleteRecord(recordId, recordSubject);
});

gmailConnectBtn.addEventListener("click", () => {
  connectGmail().catch((error) => {
    gmailStatusLine.textContent = `Connexion Gmail impossible: ${error.message}`;
    setBusy(false);
  });
});

gmailRefreshBtn.addEventListener("click", async () => {
  setBusy(true);
  gmailStatusLine.textContent = "Actualisation des emails Gmail...";

  try {
    await loadGmailStatus();
    gmailStatusLine.textContent = gmailState.connected
      ? `Boite Gmail actualisee pour ${gmailState.emailAddress || "votre compte"}.`
      : gmailStatusLine.textContent;
  } catch (error) {
    gmailStatusLine.textContent = `Actualisation Gmail impossible: ${error.message}`;
  } finally {
    setBusy(false);
  }
});

gmailDisconnectBtn.addEventListener("click", () => {
  disconnectGmail().catch((error) => {
    gmailStatusLine.textContent = `Erreur deconnexion Gmail: ${error.message}`;
    setBusy(false);
  });
});

gmailList.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) {
    return;
  }

  const action = target.dataset.action;
  const messageId = target.dataset.messageId;

  if (!action || !messageId) {
    return;
  }

  if (action === "gmail-load") {
    await loadGmailMessageIntoEditor(messageId);
    return;
  }

  if (action === "gmail-process") {
    await processGmailMessage(messageId);
  }
});

// Au chargement, on restaure a la fois l'historique local et l'etat de la session Gmail.
async function initialize() {
  handleOauthRedirectMessage();
  setProviderBadge(
    "pending",
    "En attente d'un traitement",
    DEFAULT_PROVIDER_HINT
  );

  try {
    await Promise.all([loadRecords(), loadGmailStatus()]);
  } catch (error) {
    statusLine.textContent = `Initialisation incomplete: ${error.message}`;
  } finally {
    setBusy(false);
  }
}

initialize();
