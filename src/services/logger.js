const fs = require("fs/promises");
const { WORKFLOW_LOG_PATH } = require("../utils/paths");

// Ajoute une ligne JSON au fichier de log global du workflow.
async function appendWorkflowLog(entry) {
  await fs.appendFile(WORKFLOW_LOG_PATH, `${JSON.stringify(entry)}\n`, "utf8");
}

// Cree un logger dedie a une execution pour garder une trace en memoire et sur disque.
function createRunLogger(processId) {
  const events = [];

  return {
    events,
    // Enregistre un evenement a la fois dans le tableau en memoire et dans le fichier JSONL.
    async log(step, status, details = {}) {
      const event = {
        processId,
        step,
        status,
        details,
        timestamp: new Date().toISOString(),
      };

      events.push(event);
      await appendWorkflowLog(event);
      return event;
    },
  };
}

module.exports = {
  appendWorkflowLog,
  createRunLogger,
};
