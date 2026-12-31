const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync, backup } = require("node:sqlite");

async function main() {
  const source = path.join(process.env.TOCHKA_DATA_DIR || "", "tochka.sqlite");
  const destination = process.argv[2];
  if (!process.env.TOCHKA_DATA_DIR || !destination) {
    throw new Error("Set TOCHKA_DATA_DIR and specify a new file for the backup.");
  }
  fs.closeSync(fs.openSync(destination, "wx", 0o600));
  try {
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      await backup(db, destination);
    } finally {
      db.close();
    }
  } catch (error) {
    fs.rmSync(destination, { force: true });
    throw error;
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
