const path = require("path");
const zlib = require("zlib");
const { extractImageTextWithOcr, extractPdfTextWithOcr } = require("./ocr");

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"]);
const SUPPORTED_EXTENSIONS = new Set([".txt", ".eml", ".pdf", ...IMAGE_EXTENSIONS]);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// Les PDF sont analyses sans bibliotheque externe: on tente d'extraire les flux texte standards.

// Cree une erreur HTTP enrichie pour les problemes d'ingestion de texte ou de fichier.
function createHttpError(statusCode, message, details = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

// Nettoie le texte extrait pour supprimer le bruit le plus courant.
function cleanExtractedText(value) {
  return String(value || "")
    .replace(/\u0000/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]{2,}/g, " ")
    .trim();
}

// Estime rapidement si un bloc de texte ressemble a un contenu exploitable.
function looksLikeUsefulText(value) {
  const text = cleanExtractedText(value);
  const letters = (text.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  const spaces = (text.match(/\s/g) || []).length;
  return letters >= 20 && spaces >= 3;
}

// Detecte les faux positifs typiques d'un PDF image dont on ne voit que la syntaxe interne.
function looksLikePdfSyntaxNoise(value) {
  const text = cleanExtractedText(value);
  const markers = [
    /%PDF/i,
    /\bendobj\b/i,
    /\bstream\b/i,
    /\bendstream\b/i,
    /\/Type\b/,
    /\/Length\b/,
    /\/Filter\b/,
  ];

  const matches = markers.reduce(
    (count, pattern) => count + (pattern.test(text) ? 1 : 0),
    0
  );

  return matches >= 2;
}

// Ramene le nom de fichier a une forme sure et simple.
function normalizeFilename(filename) {
  return path.basename(String(filename || "document.txt"));
}

// Indique si l'extension correspond a une image traitee par l'OCR local.
function isImageExtension(extension) {
  return IMAGE_EXTENSIONS.has(extension);
}

// Decode une chaine litterale PDF avec sa gestion d'echappements.
function decodePdfLiteralString(raw) {
  let result = "";

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];

    if (char !== "\\") {
      result += char;
      continue;
    }

    index += 1;
    const next = raw[index];

    if (next === undefined) {
      break;
    }

    if (/[0-7]/.test(next)) {
      let octal = next;
      for (let offset = 0; offset < 2; offset += 1) {
        const candidate = raw[index + 1];
        if (candidate && /[0-7]/.test(candidate)) {
          octal += candidate;
          index += 1;
        } else {
          break;
        }
      }
      result += String.fromCharCode(parseInt(octal, 8));
      continue;
    }

    const escapedChars = {
      n: "\n",
      r: "\r",
      t: "\t",
      b: "\b",
      f: "\f",
      "(": "(",
      ")": ")",
      "\\": "\\",
    };

    result += escapedChars[next] || next;
  }

  return result;
}

// Decode une chaine hexadecimale PDF vers du texte.
function decodePdfHexString(raw) {
  const normalized = raw.replace(/\s+/g, "");
  const padded = normalized.length % 2 === 0 ? normalized : `${normalized}0`;
  const buffer = Buffer.from(padded, "hex");

  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    try {
      const evenLength = Math.floor((buffer.length - 2) / 2) * 2;
      const swapped = Buffer.allocUnsafe(evenLength);
      for (let index = 2; index + 1 < buffer.length; index += 2) {
        swapped[index - 2] = buffer[index + 1];
        swapped[index - 1] = buffer[index];
      }
      const sensibleChars = swapped.toString("utf16le").replace(/[\u0000-\u001f]/g, "").trim();
      if (sensibleChars.length > 0) {
        return sensibleChars;
      }
    } catch (error) {
      // Fall back to latin1 decoding below.
    }
  }

  return buffer.toString("latin1");
}

// Parcourt un objet texte PDF et recompose le texte lisible qu'il contient.
function decodePdfTextObject(rawObject) {
  const chunks = [];
  let index = 0;

  while (index < rawObject.length) {
    const char = rawObject[index];

    if (char === "(") {
      let depth = 1;
      let value = "";
      index += 1;

      while (index < rawObject.length && depth > 0) {
        const current = rawObject[index];

        if (current === "\\" && index + 1 < rawObject.length) {
          value += current + rawObject[index + 1];
          index += 2;
          continue;
        }

        if (current === "(") {
          depth += 1;
          value += current;
          index += 1;
          continue;
        }

        if (current === ")") {
          depth -= 1;
          if (depth > 0) {
            value += current;
          }
          index += 1;
          continue;
        }

        value += current;
        index += 1;
      }

      chunks.push(decodePdfLiteralString(value));
      continue;
    }

    if (char === "<" && rawObject[index + 1] !== "<") {
      const endIndex = rawObject.indexOf(">", index + 1);
      if (endIndex !== -1) {
        chunks.push(decodePdfHexString(rawObject.slice(index + 1, endIndex)));
        index = endIndex + 1;
        continue;
      }
    }

    index += 1;
  }

  return chunks.join(" ");
}

// Extrait le texte visible a partir des operateurs PDF de type Tj et TJ.
function extractTextFromPdfStream(streamText) {
  const pieces = [];
  const operators = streamText.match(/(\[(?:.|\n|\r)*?\]\s*TJ|\((?:\\.|[^\\)])*\)\s*Tj|<(?:[0-9A-Fa-f\s]+)>\s*Tj)/g);

  if (!operators) {
    return "";
  }

  for (const operator of operators) {
    if (operator.includes("TJ")) {
      const bracketStart = operator.indexOf("[");
      const bracketEnd = operator.lastIndexOf("]");
      if (bracketStart !== -1 && bracketEnd !== -1) {
        pieces.push(decodePdfTextObject(operator.slice(bracketStart + 1, bracketEnd)));
      }
      continue;
    }

    const objectText = operator.replace(/\s*Tj$/, "");
    pieces.push(decodePdfTextObject(objectText));
  }

  return cleanExtractedText(pieces.join("\n"));
}

// Tente plusieurs strategies de decodage pour un flux PDF donne.
function decodePdfStream(buffer) {
  const candidates = [buffer];

  try {
    candidates.push(zlib.inflateSync(buffer));
  } catch (error) {
    // The stream may already be plain text or use another filter.
  }

  try {
    candidates.push(zlib.inflateRawSync(buffer));
  } catch (error) {
    // Ignore non raw-deflate streams.
  }

  for (const candidate of candidates) {
    const text = extractTextFromPdfStream(candidate.toString("latin1"));
    if (looksLikeUsefulText(text)) {
      return text;
    }
  }

  return "";
}

// Reconstitue le texte global d'un PDF en parcourant ses differents flux.
function extractPdfText(buffer) {
  const binary = buffer.toString("latin1");
  const chunks = [];
  let searchIndex = 0;

  while (searchIndex < binary.length) {
    const streamIndex = binary.indexOf("stream", searchIndex);
    if (streamIndex === -1) {
      break;
    }

    let dataStart = streamIndex + 6;
    if (binary[dataStart] === "\r" && binary[dataStart + 1] === "\n") {
      dataStart += 2;
    } else if (binary[dataStart] === "\n") {
      dataStart += 1;
    }

    const endIndex = binary.indexOf("endstream", dataStart);
    if (endIndex === -1) {
      break;
    }

    const streamBuffer = buffer.subarray(dataStart, endIndex);
    const text = decodePdfStream(streamBuffer);
    if (text) {
      chunks.push(text);
    }

    searchIndex = endIndex + 9;
  }

  if (chunks.length > 0) {
    const joined = cleanExtractedText(chunks.join("\n\n"));
    if (looksLikeUsefulText(joined)) {
      return joined;
    }
  }

  // En dernier recours, on recupere les morceaux de texte lisibles presents dans le binaire PDF.
  const fallback = binary.match(/[A-Za-zÀ-ÿ0-9@._:%+/\-(), ]{5,}/g) || [];
  const fallbackText = cleanExtractedText(fallback.join("\n"));

  if (looksLikePdfSyntaxNoise(fallbackText)) {
    return "";
  }

  return looksLikeUsefulText(fallbackText) ? fallbackText : "";
}

// Choisit la bonne strategie de conversion selon l'extension du fichier.
async function bufferToText(buffer, extension) {
  if (extension === ".pdf") {
    const pdfText = extractPdfText(buffer);
    if (pdfText) {
      return {
        content: pdfText,
        textStrategy: "pdf_text",
        ocr: {
          used: false,
          attempted: false,
        },
      };
    }

    const ocrResult = await extractPdfTextWithOcr(buffer);
    return {
      content: ocrResult.text,
      textStrategy: "pdf_ocr",
      ocr: {
        attempted: true,
        ...ocrResult.meta,
      },
    };
  }

  if (isImageExtension(extension)) {
    const ocrResult = await extractImageTextWithOcr(buffer);
    return {
      content: ocrResult.text,
      textStrategy: "image_ocr",
      ocr: {
        attempted: true,
        ...ocrResult.meta,
      },
    };
  }

  return {
    content: cleanExtractedText(buffer.toString("utf8")),
    textStrategy: "plain_text",
    ocr: {
      used: false,
      attempted: false,
    },
  };
}

// L'API accepte soit un texte brut, soit un fichier encode en Base64 depuis le navigateur.
async function ingestPayload(payload) {
  if (payload && payload.fileBase64) {
    const filename = normalizeFilename(payload.filename || payload.fileName || "document.txt");
    const extension = path.extname(filename).toLowerCase();

    if (!SUPPORTED_EXTENSIONS.has(extension)) {
      throw createHttpError(415, "Format de fichier non supporte.", {
        supportedFormats: [...SUPPORTED_EXTENSIONS],
      });
    }

    const buffer = Buffer.from(payload.fileBase64, "base64");
    if (buffer.length === 0) {
      throw createHttpError(400, "Le fichier envoye est vide.");
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      throw createHttpError(413, "Le fichier depasse la taille maximale autorisee.", {
        maxBytes: MAX_UPLOAD_BYTES,
      });
    }

    let extractionResult;
    try {
      extractionResult = await bufferToText(buffer, extension);
    } catch (error) {
      throw createHttpError(503, "L'OCR n'a pas pu etre initialise pour ce fichier.", {
        filename,
        reason: error.message,
        note: "Lors du premier lancement, le moteur OCR peut telecharger ses donnees de langue.",
      });
    }

    const content = extractionResult.content;
    if (!content) {
      throw createHttpError(
        422,
        "Impossible d'extraire du texte exploitable depuis ce fichier.",
        {
          filename,
          note:
            extension === ".pdf"
              ? "Le PDF ne contient pas de texte natif et l'OCR n'a pas detecte de contenu lisible."
              : isImageExtension(extension)
                ? "L'image a ete analysee par OCR, mais aucun texte lisible n'a ete detecte."
                : null,
          ocr: extractionResult.ocr || null,
          textStrategy: extractionResult.textStrategy,
        }
      );
    }

    return {
      filename,
      content,
      sourceKind: "file",
      sourceMeta: {
        bytes: buffer.length,
        extension,
        mimeType: payload.mimeType || payload.fileMimeType || null,
        textStrategy: extractionResult.textStrategy,
        ocr: extractionResult.ocr,
      },
    };
  }

  if (payload && payload.content) {
    return {
      filename: normalizeFilename(payload.filename || "email-simule.txt"),
      content: String(payload.content),
      sourceKind: "text",
      sourceMeta: {
        extension: path.extname(payload.filename || "email-simule.txt").toLowerCase() || ".txt",
        textStrategy: "manual_text",
        ocr: {
          used: false,
          attempted: false,
        },
      },
    };
  }

  throw createHttpError(400, "Aucun contenu texte ni fichier n'a ete fourni.");
}

module.exports = {
  ingestPayload,
  extractPdfText,
  MAX_UPLOAD_BYTES,
  SUPPORTED_EXTENSIONS,
};
