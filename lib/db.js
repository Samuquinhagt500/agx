'use strict';

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { MIGRATIONS, latestSchemaVersion, pendingMigrations } = require('./migrations');

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT DEFAULT '',
    color TEXT DEFAULT '#4f8cff',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    project_id TEXT NOT NULL,
    shift TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);
  CREATE INDEX IF NOT EXISTS idx_entries_project ON entries(project_id);

  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_photos_entry ON photos(entry_id);

  CREATE TABLE IF NOT EXISTS funcionario (
    id TEXT PRIMARY KEY DEFAULT '1',
    nome TEXT NOT NULL DEFAULT '',
    cargo TEXT NOT NULL DEFAULT '',
    data_admissao TEXT NOT NULL DEFAULT '',
    matricula TEXT NOT NULL DEFAULT '',
    documento TEXT NOT NULL DEFAULT '',
    telefone TEXT NOT NULL DEFAULT '',
    empresa TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`;

/**
 * Abre (ou cria) o banco em dataDir e devolve uma API pequena e previsível.
 * O sql.js mantém o banco em memória; a persistência é feita por export().
 */
async function createStore({ dataDir, log }) {
  const logger = log || { info() {}, warn() {}, error() {} };
  const dbPath = path.join(dataDir, 'agx.db');
  fs.mkdirSync(dataDir, { recursive: true });

  const SQL = await initSqlJs({
    locateFile: (file) => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', file)
  });

  const existedBefore = fs.existsSync(dbPath);
  const existingData = existedBefore ? fs.readFileSync(dbPath) : null;
  let db = new SQL.Database(existingData || undefined);

  function run(sql, params = []) {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
  }

  function get(sql, params = []) {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      if (!stmt.step()) return null;
      return stmt.getAsObject();
    } finally {
      stmt.free();
    }
  }

  function all(sql, params = []) {
    const stmt = db.prepare(sql);
    const rows = [];
    try {
      stmt.bind(params);
      while (stmt.step()) rows.push(stmt.getAsObject());
    } finally {
      stmt.free();
    }
    return rows;
  }

  function exportBuffer() {
    return Buffer.from(db.export());
  }

  function save() {
    const data = exportBuffer();
    const tmpPath = `${dbPath}.tmp`;
    fs.writeFileSync(tmpPath, data);
    try {
      fs.renameSync(tmpPath, dbPath);
    } catch (error) {
      // Em alguns sistemas de arquivos o rename sobre arquivo existente falha.
      fs.copyFileSync(tmpPath, dbPath);
      fs.unlinkSync(tmpPath);
    }
  }

  function integrityCheck() {
    const result = db.exec('PRAGMA integrity_check');
    if (!result.length) return { ok: false, messages: ['PRAGMA integrity_check não retornou resultado.'] };
    const messages = result[0].values.map((row) => String(row[0]));
    return { ok: messages.length === 1 && messages[0].toLowerCase() === 'ok', messages };
  }

  function getAppliedMigrations() {
    return all('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC');
  }

  function getSchemaVersion() {
    try {
      const row = get('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations');
      return row ? Number(row.version) || 0 : 0;
    } catch (_) {
      // Banco legado ainda sem tabela de controle: tratado como versão 0.
      return 0;
    }
  }

  function getStats() {
    const count = (sql) => {
      const row = get(sql);
      return row ? Number(row.total) || 0 : 0;
    };
    const entryColumns = all('PRAGMA table_info(entries)').map((column) => column.name);
    const hasDeletedAt = entryColumns.includes('deleted_at');
    return {
      projects: count('SELECT COUNT(*) AS total FROM projects'),
      entries: count(hasDeletedAt
        ? 'SELECT COUNT(*) AS total FROM entries WHERE deleted_at IS NULL'
        : 'SELECT COUNT(*) AS total FROM entries'),
      photos: count(hasDeletedAt
        ? 'SELECT COUNT(*) AS total FROM photos p JOIN entries e ON e.id = p.entry_id WHERE e.deleted_at IS NULL'
        : 'SELECT COUNT(*) AS total FROM photos'),
      employeeConfigured: Boolean(get("SELECT 1 AS ok FROM funcionario WHERE TRIM(nome) <> '' LIMIT 1"))
    };
  }

  async function applyPendingMigrations({ beforeMigrate } = {}) {
    const current = getSchemaVersion();
    const pending = pendingMigrations(current);
    if (!pending.length) return [];

    if (typeof beforeMigrate === 'function') {
      // Deve concluir antes de qualquer alteração no banco.
      await beforeMigrate({ from: current, to: latestSchemaVersion(), pending: pending.map((m) => m.version) });
    }

    // Garante a tabela de controle mesmo em bancos legados/restaurados sem ela.
    db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )`);

    const applied = [];
    for (const migration of pending) {
      db.run('BEGIN');
      try {
        migration.up({ run, get, all });
        run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
          migration.version,
          migration.name,
          new Date().toISOString()
        ]);
        db.run('COMMIT');
      } catch (error) {
        try { db.run('ROLLBACK'); } catch (_) {}
        throw new Error(`Falha ao aplicar migração ${migration.version} (${migration.name}): ${error.message}`);
      }
      save();
      applied.push({ version: migration.version, name: migration.name });
      logger.info('Migração aplicada', { version: migration.version, name: migration.name });
    }
    return applied;
  }

  function reloadFromBuffer(buffer) {
    const next = new SQL.Database(buffer);
    db.close();
    db = next;
  }

  function reloadFromFile() {
    if (!fs.existsSync(dbPath)) throw new Error('Banco não encontrado após a troca de arquivos.');
    reloadFromBuffer(fs.readFileSync(dbPath));
  }

  function validateDatabaseBuffer(buffer) {
    let probe;
    try {
      probe = new SQL.Database(buffer);
      const integrity = probe.exec('PRAGMA integrity_check');
      const messages = integrity.length ? integrity[0].values.map((row) => String(row[0])) : ['sem resultado'];
      const ok = messages.length === 1 && messages[0].toLowerCase() === 'ok';
      let schemaVersion = null;
      try {
        const row = probe.exec('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations');
        if (row.length && row[0].values.length) schemaVersion = Number(row[0].values[0][0]);
      } catch (_) {
        schemaVersion = null;
      }
      return { ok, messages, schemaVersion };
    } catch (error) {
      return { ok: false, messages: [error.message], schemaVersion: null };
    } finally {
      if (probe) probe.close();
    }
  }

  function getDbSize() {
    try { return fs.statSync(dbPath).size; } catch (_) { return 0; }
  }

  function close() {
    try { db.close(); } catch (_) {}
  }

  // Esquema base + tabela de controle (idempotente).
  db.run(SCHEMA_SQL);
  save();

  return {
    SQL,
    dbPath,
    existedBefore,
    run,
    get,
    all,
    save,
    exportBuffer,
    integrityCheck,
    getAppliedMigrations,
    getSchemaVersion,
    getStats,
    applyPendingMigrations,
    reloadFromBuffer,
    reloadFromFile,
    validateDatabaseBuffer,
    getDbSize,
    close,
    latestSchemaVersion,
    MIGRATIONS
  };
}

/** Erro claro quando o banco está à frente do código. */
function assertSchemaCompatible(currentVersion, targetVersion) {
  if (currentVersion > targetVersion) {
    throw new Error(
      `Banco de dados na versão de esquema ${currentVersion}, mas este código conhece até a versão ${targetVersion}. ` +
      'Atualize o AGX para uma versão mais nova ou restaure um backup compatível. O servidor foi interrompido para proteger os dados.'
    );
  }
}

module.exports = { createStore, assertSchemaCompatible, SCHEMA_SQL };
