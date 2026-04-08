require("../utils/load-env");

const crypto = require("crypto");
const fs = require("fs/promises");
const { GMAIL_TOKEN_PATH } = require("../utils/paths");

const DEFAULT_AUTH_BASE_URL =
  process.env.GMAIL_AUTH_BASE_URL || "https://accounts.google.com/o/oauth2/v2/auth";
const DEFAULT_TOKEN_URL =
  process.env.GMAIL_TOKEN_URL || "https://oauth2.googleapis.com/token";
const DEFAULT_API_BASE_URL =
  process.env.GMAIL_API_BASE_URL || "https://gmail.googleapis.com/gmail/v1";
const DEFAULT_SCOPE =
  process.env.GMAIL_SCOPE || "https://www.googleapis.com/auth/gmail.readonly";
const DEFAULT_REDIRECT_URI =
  process.env.GMAIL_REDIRECT_URI ||
  `http://localhost:${process.env.PORT || "3000"}/api/gmail/oauth/callback`;

// Etat OAuth garde en memoire pour verifier que le callback correspond bien a la demande en cours.
let pendingAuthState = null;

// Cree une erreur HTTP enrichie pour normaliser les erreurs Gmail et OAuth.
function createHttpError(statusCode, message, details = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

// Indique si les identifiants OAuth Gmail ont bien ete configures dans l'environnement.
function isGmailConfigured() {
  return Boolean(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET);
}

// Recharge la session Gmail locale depuis le fichier de token.
async function loadStoredToken() {
  try {
    const raw = await fs.readFile(GMAIL_TOKEN_PATH, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

// Persiste les tokens OAuth Gmail sur le disque pour reutiliser la session.
async function saveStoredToken(tokenStore) {
  await fs.writeFile(
    GMAIL_TOKEN_PATH,
    JSON.stringify(
      {
        ...tokenStore,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    "utf8"
  );
}

// Efface la session Gmail locale.
async function clearStoredToken() {
  try {
    await fs.unlink(GMAIL_TOKEN_PATH);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

// Construit l'URL Google OAuth qui sera ouverte dans le navigateur.
function createAuthorizationUrl() {
  if (!isGmailConfigured()) {
    throw createHttpError(500, "Gmail n'est pas configure. Ajoutez les variables OAuth Google.");
  }

  const state = crypto.randomBytes(24).toString("hex");
  pendingAuthState = {
    state,
    createdAt: Date.now(),
  };

  const url = new URL(process.env.GMAIL_AUTH_BASE_URL || DEFAULT_AUTH_BASE_URL);
  url.search = new URLSearchParams({
    client_id: process.env.GMAIL_CLIENT_ID,
    redirect_uri: process.env.GMAIL_REDIRECT_URI || DEFAULT_REDIRECT_URI,
    response_type: "code",
    scope: process.env.GMAIL_SCOPE || DEFAULT_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  }).toString();

  return url.toString();
}

// Echange le code OAuth recu par Google contre des tokens reutilisables.
async function exchangeCodeForTokens({ code, state }) {
  if (!isGmailConfigured()) {
    throw createHttpError(500, "Gmail n'est pas configure. Ajoutez les variables OAuth Google.");
  }

  if (!pendingAuthState || pendingAuthState.state !== state || Date.now() - pendingAuthState.createdAt > 10 * 60 * 1000) {
    throw createHttpError(400, "Etat OAuth Gmail invalide ou expire.");
  }

  pendingAuthState = null;

  const response = await fetch(process.env.GMAIL_TOKEN_URL || DEFAULT_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      code,
      client_id: process.env.GMAIL_CLIENT_ID,
      client_secret: process.env.GMAIL_CLIENT_SECRET,
      redirect_uri: process.env.GMAIL_REDIRECT_URI || DEFAULT_REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw createHttpError(502, "Echec de l'echange OAuth Gmail.", payload || {});
  }

  const tokenStore = {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token || null,
    scope: payload.scope || process.env.GMAIL_SCOPE || DEFAULT_SCOPE,
    tokenType: payload.token_type || "Bearer",
    expiresAt: payload.expires_in ? Date.now() + payload.expires_in * 1000 : null,
  };

  await saveStoredToken(tokenStore);
  const profile = await getGmailProfile();
  await saveStoredToken({
    ...tokenStore,
    emailAddress: profile.emailAddress || null,
  });

  return {
    emailAddress: profile.emailAddress || null,
  };
}

// Recharge ou rafraichit le token avant un appel a l'API Gmail.
async function refreshAccessTokenIfNeeded() {
  const tokenStore = await loadStoredToken();
  if (!tokenStore) {
    throw createHttpError(401, "Aucune session Gmail active.");
  }

  // On rafraichit juste avant expiration pour eviter une deconnexion brutale cote interface.
  const expiresSoon =
    typeof tokenStore.expiresAt === "number" && tokenStore.expiresAt - Date.now() < 60 * 1000;

  if (!expiresSoon || !tokenStore.refreshToken) {
    return tokenStore;
  }

  const response = await fetch(process.env.GMAIL_TOKEN_URL || DEFAULT_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID,
      client_secret: process.env.GMAIL_CLIENT_SECRET,
      refresh_token: tokenStore.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw createHttpError(502, "Impossible de rafraichir le token Gmail.", payload || {});
  }

  const refreshed = {
    ...tokenStore,
    accessToken: payload.access_token,
    expiresAt: payload.expires_in ? Date.now() + payload.expires_in * 1000 : tokenStore.expiresAt,
    scope: payload.scope || tokenStore.scope,
    tokenType: payload.token_type || tokenStore.tokenType || "Bearer",
  };

  await saveStoredToken(refreshed);
  return refreshed;
}

// Execute un appel authentifie vers l'API Gmail et centralise la gestion d'erreur.
async function gmailRequest(apiPath, searchParams = null) {
  const tokenStore = await refreshAccessTokenIfNeeded();
  const url = new URL(
    `${(process.env.GMAIL_API_BASE_URL || DEFAULT_API_BASE_URL).replace(/\/+$/, "")}${apiPath}`
  );

  if (searchParams) {
    for (const [key, value] of searchParams) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.append(key, value);
      }
    }
  }

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${tokenStore.accessToken}`,
    },
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) {
      await clearStoredToken();
    }
    throw createHttpError(response.status, "Requete Gmail en erreur.", payload || {});
  }

  return payload;
}

// Retourne la valeur d'un header Gmail sans se soucier de la casse.
function getHeaderValue(headers, name) {
  const lowerName = String(name).toLowerCase();
  const header = (headers || []).find((item) => String(item.name || "").toLowerCase() === lowerName);
  return header ? String(header.value || "") : "";
}

// Decode une chaine Base64 URL safe utilisee par Gmail.
function decodeBase64Url(value) {
  if (!value) {
    return "";
  }

  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return Buffer.from(padded, "base64").toString("utf8");
}

// Convertit un fragment HTML d'email en texte lisible.
function stripHtml(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Extrait recursivement le corps utile d'un message Gmail multipart.
function extractBodyFromPart(part) {
  if (!part) {
    return { plainText: "", htmlText: "" };
  }

  // Les emails Gmail peuvent etre imbriques, on descend donc recursivement dans les sous-parties.
  const bodyData = decodeBase64Url(part.body && part.body.data);
  if (part.mimeType === "text/plain") {
    return { plainText: bodyData.trim(), htmlText: "" };
  }

  if (part.mimeType === "text/html") {
    return { plainText: "", htmlText: stripHtml(bodyData) };
  }

  let plainText = "";
  let htmlText = "";

  for (const child of part.parts || []) {
    const childBody = extractBodyFromPart(child);
    if (!plainText && childBody.plainText) {
      plainText = childBody.plainText;
    }
    if (!htmlText && childBody.htmlText) {
      htmlText = childBody.htmlText;
    }
  }

  if (!plainText && !htmlText && bodyData) {
    return {
      plainText: stripHtml(bodyData),
      htmlText: "",
    };
  }

  return { plainText, htmlText };
}

// Construit un nom de fichier exploitable a partir de l'identifiant et du sujet du mail.
function sanitizeWorkflowFilename(message) {
  const subject = (message.subject || "gmail-message").replace(/[^a-zA-Z0-9._-]+/g, "-");
  return `${message.id}-${subject.slice(0, 48) || "gmail-message"}.txt`;
}

// On reformate le mail en document texte unique pour reutiliser exactement le meme workflow.
function buildWorkflowContentFromMessage(message) {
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

// Recupere le profil du compte Gmail connecte.
async function getGmailProfile() {
  return gmailRequest("/users/me/profile");
}

// Retourne l'etat courant de la configuration et de la session Gmail.
async function getGmailStatus() {
  const storedToken = await loadStoredToken();
  return {
    configured: isGmailConfigured(),
    connected: Boolean(storedToken),
    emailAddress: storedToken?.emailAddress || null,
    redirectUri: process.env.GMAIL_REDIRECT_URI || DEFAULT_REDIRECT_URI,
  };
}

// Liste les derniers messages de la boite de reception avec quelques metadonnees utiles.
async function listInboxMessages(limit = 12) {
  const payload = await gmailRequest("/users/me/messages", [
    ["labelIds", "INBOX"],
    ["maxResults", String(limit)],
  ]);

  const messages = payload.messages || [];
  const summaries = await Promise.all(
    messages.map(async (message) => {
      const detail = await gmailRequest(`/users/me/messages/${message.id}`, [
        ["format", "metadata"],
        ["metadataHeaders", "Subject"],
        ["metadataHeaders", "From"],
        ["metadataHeaders", "Date"],
      ]);

      return {
        id: detail.id,
        threadId: detail.threadId,
        subject: getHeaderValue(detail.payload?.headers, "Subject") || "(Sans objet)",
        from: getHeaderValue(detail.payload?.headers, "From") || "Expediteur inconnu",
        date: getHeaderValue(detail.payload?.headers, "Date") || null,
        snippet: detail.snippet || "",
        internalDate: detail.internalDate || null,
      };
    })
  );

  return summaries;
}

// Charge le detail complet d'un message Gmail et le convertit en structure simple.
async function getMessageDetail(messageId) {
  const detail = await gmailRequest(`/users/me/messages/${messageId}`, [["format", "full"]]);
  const body = extractBodyFromPart(detail.payload);

  return {
    id: detail.id,
    threadId: detail.threadId,
    snippet: detail.snippet || "",
    subject: getHeaderValue(detail.payload?.headers, "Subject") || "(Sans objet)",
    from: getHeaderValue(detail.payload?.headers, "From") || "Expediteur inconnu",
    to: getHeaderValue(detail.payload?.headers, "To") || "",
    date: getHeaderValue(detail.payload?.headers, "Date") || null,
    body: body.plainText || body.htmlText || "",
    filename: sanitizeWorkflowFilename({
      id: detail.id,
      subject: getHeaderValue(detail.payload?.headers, "Subject") || "gmail-message",
    }),
  };
}

module.exports = {
  buildWorkflowContentFromMessage,
  clearStoredToken,
  createAuthorizationUrl,
  exchangeCodeForTokens,
  getGmailStatus,
  getMessageDetail,
  isGmailConfigured,
  listInboxMessages,
};
