const fs = require("fs/promises");
const path = require("path");
const { DOCUMENTS_DIR } = require("../utils/paths");

// Nettoie une ligne pour qu'elle puisse etre inseree sans casser la syntaxe PDF.
function sanitizePdfText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

// Coupe une ligne trop longue en morceaux compatibles avec la largeur du document.
function wrapLine(line, maxLength = 86) {
  const words = String(line).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [""];
  }

  const wrapped = [];
  let currentLine = "";

  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (candidate.length <= maxLength) {
      currentLine = candidate;
    } else {
      if (currentLine) {
        wrapped.push(currentLine);
      }
      currentLine = word;
    }
  }

  if (currentLine) {
    wrapped.push(currentLine);
  }

  return wrapped;
}

// Repartit les lignes sur plusieurs pages PDF.
function chunkLines(lines, maxPerPage = 44) {
  const pages = [];
  for (let index = 0; index < lines.length; index += maxPerPage) {
    pages.push(lines.slice(index, index + maxPerPage));
  }
  return pages.length > 0 ? pages : [["Document vide"]];
}

// Le PDF est construit "a la main" pour garder un prototype autonome sans dependance externe.
function buildPdfBuffer(pages) {
  const objects = [];

  // Ajoute un objet PDF dans l'ordre de construction et retourne son identifiant.
  function addObject(content) {
    objects.push(content);
    return objects.length;
  }

  const catalogId = addObject(null);
  const pagesId = addObject(null);
  const fontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds = [];

  for (const pageLines of pages) {
    const streamLines = ["BT", "/F1 11 Tf", "50 790 Td", "14 TL"];

    pageLines.forEach((line, index) => {
      const prefix = index === 0 ? "" : "T* ";
      streamLines.push(`${prefix}(${sanitizePdfText(line)}) Tj`);
    });

    streamLines.push("ET");
    const stream = streamLines.join("\n");
    const contentId = addObject(
      `<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream`
    );
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );

    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];

  objects.forEach((content, index) => {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${content}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(pdf, "utf8");
}

// Assemble les differentes sections du record dans l'ordre de lecture du PDF.
function buildSummaryLines(record) {
  return [
    "Synthese du traitement automatise",
    "",
    `Processus: ${record.id}`,
    `Date: ${record.createdAt}`,
    `Document source: ${record.sourceDocument.filename}`,
    "",
    "Contact",
    `Nom: ${record.contact.name || "Non renseigne"}`,
    `Email: ${record.contact.email || "Non renseigne"}`,
    `Telephone: ${record.contact.phone || "Non renseigne"}`,
    `Entreprise: ${record.contact.company || "Non renseignee"}`,
    "",
    "Demande",
    `Objet: ${record.request.subject}`,
    `Type: ${record.request.type}`,
    `Priorite: ${record.request.priority}`,
    `Date limite: ${record.request.dueDate || "Non detectee"}`,
    "",
    "Resume",
    ...wrapLine(record.request.summary || "Aucun resume disponible"),
    "",
    "Actions recommandees",
    ...(record.recommendedActions.length > 0
      ? record.recommendedActions.flatMap((action) => wrapLine(`- ${action}`))
      : ["- Aucune action recommandee"]),
    "",
    "Entites extraites",
    ...(record.extractedEntities.length > 0
      ? record.extractedEntities.flatMap((entity) =>
          wrapLine(`- ${entity.type}: ${entity.value}`)
        )
      : ["- Aucune entite detectee"]),
  ];
}

// Genere physiquement le PDF final et le sauvegarde dans le dossier documents.
async function generateSummaryPdf(record) {
  const buffer = buildPdfBuffer(chunkLines(buildSummaryLines(record)));
  const filename = `${record.id}-synthese.pdf`;
  const absolutePath = path.join(DOCUMENTS_DIR, filename);

  await fs.writeFile(absolutePath, buffer);

  return {
    filename,
    absolutePath,
    relativeUrl: `/documents/${filename}`,
  };
}

module.exports = {
  generateSummaryPdf,
};
