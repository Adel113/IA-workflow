const fs = require("fs/promises");
const http = require("http");
const path = require("path");
const {
  PUBLIC_DIR,
  DATA_DIR,
  DOCUMENTS_DIR,
  LOGS_DIR,
  OCR_CACHE_DIR,
  DATABASE_PATH,
  SAMPLE_EMAIL_PATH,
} = require("./utils/paths");
const {
  deleteWorkflowRecord,
  ensureDatabaseFile,
  listWorkflowRecords,
} = require("./services/database");
const { runWorkflow } = require("./agent/workflow");
const { ingestPayload } = require("./services/file-ingestion");
const {
  buildWorkflowContentFromMessage,
  clearStoredToken,
  createAuthorizationUrl,
  exchangeCodeForTokens,
  getGmailStatus,
  getMessageDetail,
  isGmailConfigured,
  listInboxMessages,
} = require("./services/gmail-client");
const {
  DEFAULT_MODEL: DEFAULT_GROQ_MODEL,
  getConfiguredGroqApiKey,
} = require("./services/groq-client");
const { getOcrConfiguration } = require("./services/ocr");

const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
};

// Au demarrage, on s'assure que tous les repertoires et fichiers minimum existent.
async function ensureRuntimeFiles() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(DOCUMENTS_DIR, { recursive: true });
  await fs.mkdir(LOGS_DIR, { recursive: true });
  await fs.mkdir(OCR_CACHE_DIR, { recursive: true });
  await ensureDatabaseFile();

  try {
    await fs.access(SAMPLE_EMAIL_PATH);
  } catch (error) {
    const sample = [
      "Objet: Incident critique sur le portail client",
      "Nom: Sophie Martin",
      "Societe: Nova Conseil",
      "Telephone: +33 6 12 34 56 78",
      "Date limite: 21/03/2026",
      "",
      "Bonjour,",
      "",
      "Je vous contacte car nos utilisateurs n'arrivent plus a telecharger leurs rapports depuis ce matin.",
      "Le message affiche une erreur 500 et la situation bloque notre equipe support.",
      "Pouvez-vous analyser le probleme en priorite et nous proposer un retour aujourd'hui ?",
      "",
      "Merci,",
      "Sophie Martin",
      "sophie.martin@nova-conseil.fr",
    ].join("\n");

    await fs.writeFile(SAMPLE_EMAIL_PATH, sample, "utf8");
  }
}

// Envoie une reponse JSON standardisee au client.
function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload, null, 2));
}

// Envoie une reponse texte simple, par exemple pour l'email d'exemple.
function sendText(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

// Envoie une reponse HTML, utile ici pour les redirections OAuth Gmail.
function sendHtml(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

// Lit et parse le corps JSON d'une requete tout en limitant sa taille maximale.
async function readJsonBody(req) {
  let body = "";
  const maxBodyLength = 8_000_000;

  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBodyLength) {
      throw Object.assign(new Error("Payload trop volumineux."), { statusCode: 413 });
    }
  }

  if (!body) {
    return {};
  }

  try {
    return JSON.parse(body);
  } catch (error) {
    throw Object.assign(new Error("JSON invalide."), { statusCode: 400 });
  }
}

// Verifie qu'un chemin reste bien contenu dans le dossier autorise.
function resolveSafePath(baseDir, pathname) {
  const cleaned = pathname.replace(/^\/+/, "");
  const absolutePath = path.normalize(path.join(baseDir, cleaned));
  if (!absolutePath.startsWith(baseDir)) {
    return null;
  }
  return absolutePath;
}

// Sert un fichier statique avec le bon type MIME et une gestion simple du cache.
async function serveFile(res, absolutePath) {
  const extension = path.extname(absolutePath).toLowerCase();
  const contentType = MIME_TYPES[extension] || "application/octet-stream";
  let file;

  try {
    file = await fs.readFile(absolutePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw Object.assign(new Error("Ressource introuvable."), { statusCode: 404 });
    }
    throw error;
  }

  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": extension === ".pdf" ? "no-store" : "public, max-age=60",
  });
  res.end(file);
}

// Ce routeur HTTP reste volontairement simple: une suite de routes explicites et faciles a suivre.
async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "GET" && url.pathname === "/api/health") {
    const groqConfigured = Boolean(getConfiguredGroqApiKey());
    const gmailStatus = await getGmailStatus();
    const ocrConfiguration = getOcrConfiguration();
    return sendJson(res, 200, {
      status: "ok",
      timestamp: new Date().toISOString(),
      extractionProvider: process.env.EXTRACTION_PROVIDER || (groqConfigured ? "auto" : "local"),
      groqConfigured,
      groqModel: groqConfigured ? process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL : null,
      ocrEnabled: true,
      ocrLanguages: ocrConfiguration.languages,
      ocrMaxPdfPages: ocrConfiguration.maxPdfPages,
      ocrPdfScale: ocrConfiguration.pdfScale,
      gmailConfigured: gmailStatus.configured,
      gmailConnected: gmailStatus.connected,
      gmailEmail: gmailStatus.emailAddress,
    });
  }

  if (req.method === "GET" && url.pathname === "/api/gmail/status") {
    return sendJson(res, 200, await getGmailStatus());
  }

  if (req.method === "GET" && url.pathname === "/api/gmail/auth-url") {
    if (!isGmailConfigured()) {
      return sendJson(res, 400, {
        error: "Gmail n'est pas configure. Renseignez GMAIL_CLIENT_ID et GMAIL_CLIENT_SECRET.",
      });
    }

    return sendJson(res, 200, {
      url: createAuthorizationUrl(),
    });
  }

  if (req.method === "GET" && url.pathname === "/api/gmail/oauth/callback") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const oauthError = url.searchParams.get("error");

    if (oauthError) {
      return sendHtml(
        res,
        200,
        `<script>window.location.href='/?gmail=error&message=${encodeURIComponent(oauthError)}';</script>`
      );
    }

    if (!code || !state) {
      return sendHtml(
        res,
        200,
        "<script>window.location.href='/?gmail=error&message=missing_oauth_code';</script>"
      );
    }

    try {
      const session = await exchangeCodeForTokens({ code, state });
      return sendHtml(
        res,
        200,
        `<script>window.location.href='/?gmail=connected&email=${encodeURIComponent(
          session.emailAddress || ""
        )}';</script>`
      );
    } catch (error) {
      return sendHtml(
        res,
        200,
        `<script>window.location.href='/?gmail=error&message=${encodeURIComponent(
          error.message
        )}';</script>`
      );
    }
  }

  if (req.method === "DELETE" && url.pathname === "/api/gmail/session") {
    await clearStoredToken();
    return sendJson(res, 200, {
      status: "disconnected",
    });
  }

  if (req.method === "GET" && url.pathname === "/api/gmail/messages") {
    const limit = Math.min(Number(url.searchParams.get("limit") || "12"), 25);
    const messages = await listInboxMessages(limit);
    return sendJson(res, 200, {
      messages,
    });
  }

  if (req.method === "POST" && url.pathname.startsWith("/api/gmail/messages/") && url.pathname.endsWith("/process")) {
    const messageId = decodeURIComponent(
      url.pathname.replace("/api/gmail/messages/", "").replace("/process", "")
    ).trim();

    if (!messageId) {
      return sendJson(res, 400, { error: "Identifiant Gmail manquant." });
    }

    const message = await getMessageDetail(messageId);
    const result = await runWorkflow({
      content: buildWorkflowContentFromMessage(message),
      filename: message.filename,
    });

    return sendJson(res, result.status === "completed" ? 200 : 422, {
      ...result,
      gmailMessage: message,
    });
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/gmail/messages/")) {
    const messageId = decodeURIComponent(url.pathname.replace("/api/gmail/messages/", "")).trim();

    if (!messageId) {
      return sendJson(res, 400, { error: "Identifiant Gmail manquant." });
    }

    return sendJson(res, 200, {
      message: await getMessageDetail(messageId),
    });
  }

  if (req.method === "GET" && url.pathname === "/api/sample") {
    const sample = await fs.readFile(SAMPLE_EMAIL_PATH, "utf8");
    return sendText(res, 200, sample);
  }

  if (req.method === "GET" && url.pathname === "/api/records") {
    const records = await listWorkflowRecords(8);
    return sendJson(res, 200, { records });
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/api/records/")) {
    const recordId = decodeURIComponent(url.pathname.replace("/api/records/", "")).trim();

    if (!recordId) {
      return sendJson(res, 400, { error: "Identifiant de document manquant." });
    }

    const deletedRecord = await deleteWorkflowRecord(recordId);
    if (!deletedRecord) {
      return sendJson(res, 404, { error: "Document introuvable." });
    }

    return sendJson(res, 200, {
      status: "deleted",
      recordId,
      deletedFiles: deletedRecord.deletedFiles,
      remainingRecords: await listWorkflowRecords(8),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/process") {
    const payload = await readJsonBody(req);
    const ingestion = await ingestPayload(payload);
    const result = await runWorkflow({
      content: ingestion.content,
      filename: ingestion.filename,
    });

    return sendJson(res, result.status === "completed" ? 200 : 422, {
      ...result,
      ingestion,
    });
  }

  if (req.method === "GET" && url.pathname.startsWith("/documents/")) {
    const absolutePath = resolveSafePath(
      DOCUMENTS_DIR,
      url.pathname.replace("/documents/", "")
    );
    if (!absolutePath) {
      return sendJson(res, 403, { error: "Acces refuse." });
    }
    return serveFile(res, absolutePath);
  }

  if (req.method === "GET") {
    const requestedPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const absolutePath = resolveSafePath(PUBLIC_DIR, requestedPath);
    if (!absolutePath) {
      return sendJson(res, 403, { error: "Acces refuse." });
    }
    return serveFile(res, absolutePath);
  }

  return sendJson(res, 405, { error: "Methode non autorisee." });
}

// Initialise l'environnement runtime puis demarre le serveur HTTP.
async function startServer() {
  await ensureRuntimeFiles();

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      sendJson(res, error.statusCode || 500, {
        error: error.message || "Erreur interne.",
        details: error.details || null,
      });
    });
  });

  server.listen(PORT, () => {
    console.log(`Serveur disponible sur http://localhost:${PORT}`);
    console.log(`Base locale: ${DATABASE_PATH}`);
  });
}

startServer().catch((error) => {
  console.error("Echec au demarrage du serveur:", error);
  process.exitCode = 1;
});
