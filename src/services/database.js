const fs = require("fs/promises");
const path = require("path");
const { DATABASE_PATH, DOCUMENTS_DIR } = require("../utils/paths");

const EMPTY_DATABASE = {
  updatedAt: null,
  records: [],
};

// Verifie qu'un chemin cible bien le dossier documents avant toute suppression.
function isDocumentPathSafe(candidatePath) {
  if (!candidatePath) {
    return false;
  }

  const normalizedDocumentsDir = path.normalize(DOCUMENTS_DIR);
  const normalizedCandidate = path.normalize(candidatePath);
  return normalizedCandidate.startsWith(normalizedDocumentsDir);
}

// Supprime un fichier si present, sans echouer si le fichier a deja disparu.
async function deleteIfExists(absolutePath) {
  if (!isDocumentPathSafe(absolutePath)) {
    return {
      path: absolutePath,
      deleted: false,
      reason: "unsafe_path",
    };
  }

  try {
    await fs.unlink(absolutePath);
    return {
      path: absolutePath,
      deleted: true,
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        path: absolutePath,
        deleted: false,
        reason: "missing",
      };
    }

    throw error;
  }
}

// Cree le fichier de base JSON vide s'il n'existe pas encore.
async function ensureDatabaseFile() {
  try {
    await fs.access(DATABASE_PATH);
  } catch (error) {
    await fs.writeFile(DATABASE_PATH, JSON.stringify(EMPTY_DATABASE, null, 2), "utf8");
  }
}

// Charge la base JSON locale depuis le disque.
async function loadDatabase() {
  await ensureDatabaseFile();
  const raw = await fs.readFile(DATABASE_PATH, "utf8");
  return JSON.parse(raw);
}

// Reecrit la base JSON complete en mettant a jour la date de modification.
async function saveDatabase(database) {
  const nextDatabase = {
    ...database,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(DATABASE_PATH, JSON.stringify(nextDatabase, null, 2), "utf8");
  return nextDatabase;
}

// Sauvegarde le document source tel qu'il a ete traite par le workflow.
async function saveSourceDocument(processId, content, filename = "document.txt") {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, "-");
  const finalName = `${processId}-${safeName}`;
  const absolutePath = path.join(DOCUMENTS_DIR, finalName);

  await fs.writeFile(absolutePath, content, "utf8");

  return {
    filename: finalName,
    absolutePath,
    relativeUrl: `/documents/${finalName}`,
  };
}

// Ajoute un nouveau traitement en tete de l'historique.
async function insertWorkflowRecord(record) {
  const database = await loadDatabase();
  database.records.unshift(record);
  await saveDatabase(database);
  return record;
}

// Retourne les derniers traitements visibles dans l'interface.
async function listWorkflowRecords(limit = 10) {
  const database = await loadDatabase();
  return database.records.slice(0, limit);
}

// Supprime un traitement et tente de nettoyer aussi ses fichiers associes.
async function deleteWorkflowRecord(recordId) {
  const database = await loadDatabase();
  const recordIndex = database.records.findIndex((record) => record.id === recordId);

  if (recordIndex === -1) {
    return null;
  }

  const [record] = database.records.splice(recordIndex, 1);
  const deletedFiles = [];

  if (record.sourceDocument?.absolutePath) {
    deletedFiles.push(await deleteIfExists(record.sourceDocument.absolutePath));
  }

  if (record.pdf?.absolutePath) {
    deletedFiles.push(await deleteIfExists(record.pdf.absolutePath));
  }

  await saveDatabase(database);

  return {
    record,
    deletedFiles,
  };
}

module.exports = {
  deleteWorkflowRecord,
  ensureDatabaseFile,
  loadDatabase,
  saveDatabase,
  saveSourceDocument,
  insertWorkflowRecord,
  listWorkflowRecords,
};
