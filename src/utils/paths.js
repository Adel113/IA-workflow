const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..", "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const DATA_DIR = path.join(ROOT_DIR, "data");
const DOCUMENTS_DIR = path.join(DATA_DIR, "documents");
const LOGS_DIR = path.join(DATA_DIR, "logs");
const OCR_CACHE_DIR = path.join(DATA_DIR, "ocr-cache");
const DATABASE_PATH = path.join(DATA_DIR, "database.json");
const GMAIL_TOKEN_PATH = path.join(DATA_DIR, "gmail-token.json");
const SAMPLE_EMAIL_PATH = path.join(DATA_DIR, "sample-email.txt");
const WORKFLOW_LOG_PATH = path.join(LOGS_DIR, "workflow.log");

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  DATA_DIR,
  DOCUMENTS_DIR,
  LOGS_DIR,
  OCR_CACHE_DIR,
  DATABASE_PATH,
  GMAIL_TOKEN_PATH,
  SAMPLE_EMAIL_PATH,
  WORKFLOW_LOG_PATH,
};
