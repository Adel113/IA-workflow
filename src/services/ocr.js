const fs = require("fs/promises");
const path = require("path");
const { pathToFileURL } = require("url");
const { createCanvas } = require("@napi-rs/canvas");
const { createWorker, setLogging } = require("tesseract.js");
const { OCR_CACHE_DIR, ROOT_DIR } = require("../utils/paths");

const OCR_LANGUAGES = String(process.env.OCR_LANGUAGES || "fra+eng");
const OCR_PDF_SCALE = normalizePositiveNumber(process.env.OCR_PDF_SCALE, 2);
const OCR_MAX_PDF_PAGES = normalizePositiveInteger(process.env.OCR_MAX_PDF_PAGES, 5);
const STANDARD_FONT_DATA_URL = `${pathToFileURL(
  path.join(ROOT_DIR, "node_modules", "pdfjs-dist", "standard_fonts")
).href}/`;

let pdfjsModulePromise = null;
let ocrWorkerPromise = null;
let ocrQueue = Promise.resolve();

setLogging(false);

// Convertit une variable de configuration en nombre positif simple.
function normalizePositiveNumber(value, fallbackValue) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackValue;
}

// Convertit une variable de configuration en entier positif.
function normalizePositiveInteger(value, fallbackValue) {
  return Math.max(1, Math.round(normalizePositiveNumber(value, fallbackValue)));
}

// Nettoie le texte OCR pour le rendre exploitable par le workflow.
function normalizeOcrText(value) {
  return String(value || "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]{2,}/g, " ")
    .trim();
}

// Construit la factory Canvas attendue par pdf.js pour le rendu cote Node.js.
function buildCanvasFactory() {
  return {
    create(width, height) {
      const canvas = createCanvas(Math.ceil(width), Math.ceil(height));
      return {
        canvas,
        context: canvas.getContext("2d"),
      };
    },
    reset(target, width, height) {
      target.canvas.width = Math.ceil(width);
      target.canvas.height = Math.ceil(height);
    },
    destroy(target) {
      if (!target || !target.canvas) {
        return;
      }

      target.canvas.width = 0;
      target.canvas.height = 0;
      target.canvas = null;
      target.context = null;
    },
  };
}

// Charge pdf.js a la demande pour ne pas penaliser les parcours sans OCR PDF.
async function getPdfJsModule() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("pdfjs-dist/legacy/build/pdf.mjs").catch((error) => {
      pdfjsModulePromise = null;
      throw error;
    });
  }

  return pdfjsModulePromise;
}

// Cree un worker Tesseract unique et reutilisable pour tous les traitements OCR.
async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      await fs.mkdir(OCR_CACHE_DIR, { recursive: true });
      return createWorker(OCR_LANGUAGES, undefined, {
        cachePath: OCR_CACHE_DIR,
      });
    })().catch((error) => {
      ocrWorkerPromise = null;
      throw error;
    });
  }

  return ocrWorkerPromise;
}

// Serialise les reconnaissances OCR pour reutiliser proprement le worker unique.
function enqueueOcrJob(job) {
  const pendingJob = ocrQueue.catch(() => undefined).then(job);
  ocrQueue = pendingJob.catch(() => undefined);
  return pendingJob;
}

// Reformule les erreurs OCR pour donner une piste d'action claire a l'utilisateur.
function normalizeOcrError(error) {
  const rawMessage = error && error.message ? error.message : String(error || "Erreur OCR inconnue.");

  if (/fetch failed/i.test(rawMessage)) {
    return new Error(
      "Le moteur OCR n'a pas pu telecharger ses donnees de langue. Verifiez la connexion internet lors du premier lancement."
    );
  }

  if (/network/i.test(rawMessage) || /failed to fetch/i.test(rawMessage)) {
    return new Error(
      "Le moteur OCR n'a pas pu contacter ses ressources distantes. Verifiez la connexion internet puis relancez le traitement."
    );
  }

  return new Error(`OCR indisponible: ${rawMessage}`);
}

// Lance la reconnaissance OCR sur un buffer image et renvoie le texte detecte.
async function recognizeImageBuffer(imageBuffer) {
  try {
    return await enqueueOcrJob(async () => {
      const worker = await getOcrWorker();
      const result = await worker.recognize(imageBuffer);

      return {
        text: normalizeOcrText(result.data && result.data.text),
        confidence:
          result.data && Number.isFinite(result.data.confidence)
            ? Number(result.data.confidence)
            : null,
      };
    });
  } catch (error) {
    throw normalizeOcrError(error);
  }
}

// Rend une page PDF en image PNG pour la soumettre ensuite au moteur OCR.
async function renderPdfPageToImageBuffer(page, scale) {
  const viewport = page.getViewport({ scale });
  const canvasFactory = buildCanvasFactory();
  const target = canvasFactory.create(viewport.width, viewport.height);

  try {
    await page.render({
      canvasContext: target.context,
      viewport,
      canvasFactory,
    }).promise;

    return target.canvas.toBuffer("image/png");
  } finally {
    canvasFactory.destroy(target);
  }
}

// Applique l'OCR a une image fournie par l'utilisateur.
async function extractImageTextWithOcr(imageBuffer) {
  const recognition = await recognizeImageBuffer(imageBuffer);

  return {
    text: recognition.text,
    meta: {
      used: true,
      mode: "image",
      engine: "tesseract.js",
      languages: OCR_LANGUAGES,
      pagesProcessed: 1,
      totalPages: 1,
      truncated: false,
      confidence: recognition.confidence,
    },
  };
}

// Applique l'OCR aux premieres pages d'un PDF quand l'extraction texte classique ne suffit pas.
async function extractPdfTextWithOcr(pdfBuffer) {
  const pdfjs = await getPdfJsModule();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    disableWorker: true,
    useSystemFonts: true,
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
  });

  let pdfDocument = null;

  try {
    pdfDocument = await loadingTask.promise;

    const totalPages = pdfDocument.numPages || 0;
    const pagesProcessed = Math.min(totalPages, OCR_MAX_PDF_PAGES);
    const pageTexts = [];
    const confidences = [];

    for (let pageNumber = 1; pageNumber <= pagesProcessed; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);

      try {
        const imageBuffer = await renderPdfPageToImageBuffer(page, OCR_PDF_SCALE);
        const recognition = await recognizeImageBuffer(imageBuffer);

        if (recognition.text) {
          pageTexts.push(recognition.text);
        }

        if (recognition.confidence !== null) {
          confidences.push(recognition.confidence);
        }
      } finally {
        page.cleanup();
      }
    }

    const averageConfidence =
      confidences.length > 0
        ? Number((confidences.reduce((sum, value) => sum + value, 0) / confidences.length).toFixed(2))
        : null;

    return {
      text: normalizeOcrText(pageTexts.join("\n\n")),
      meta: {
        used: true,
        mode: "pdf_scan",
        engine: "tesseract.js",
        languages: OCR_LANGUAGES,
        pagesProcessed,
        totalPages,
        truncated: totalPages > pagesProcessed,
        scale: OCR_PDF_SCALE,
        confidence: averageConfidence,
      },
    };
  } catch (error) {
    throw normalizeOcrError(error);
  } finally {
    if (pdfDocument && typeof pdfDocument.destroy === "function") {
      await Promise.resolve(pdfDocument.destroy()).catch(() => undefined);
    } else if (loadingTask && typeof loadingTask.destroy === "function") {
      await Promise.resolve(loadingTask.destroy()).catch(() => undefined);
    }
  }
}

// Expose la configuration OCR utile pour la documentation et l'API de sante.
function getOcrConfiguration() {
  return {
    languages: OCR_LANGUAGES,
    pdfScale: OCR_PDF_SCALE,
    maxPdfPages: OCR_MAX_PDF_PAGES,
  };
}

module.exports = {
  OCR_LANGUAGES,
  extractImageTextWithOcr,
  extractPdfTextWithOcr,
  getOcrConfiguration,
};
