'use strict';

/**
 * Migrações numeradas do banco. Cada item roda uma única vez, em ordem.
 * A versão do esquema é o maior "version" desta lista e DEVE bater com
 * o campo "schema" de version.json (o servidor valida no boot).
 *
 * Regras:
 * - Nunca altere uma migração já publicada; crie uma nova.
 * - A migração 1 apenas registra o esquema existente (não adiciona campos).
 */
const MIGRATIONS = [
  {
    version: 1,
    name: 'initial-schema-control',
    up(store) {
      // A tabela de controle já é criada de forma idempotente por ensureSchema().
      // Esta migração registra o esquema atual como versão inicial.
      store.run('SELECT 1');
    }
  },
  {
    version: 2,
    name: 'offline-field-sync',
    up(store) {
      // Identidade do cliente, revisão para conflito e lápide de exclusão.
      store.run('ALTER TABLE entries ADD COLUMN client_id TEXT');
      store.run('ALTER TABLE entries ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
      store.run('ALTER TABLE entries ADD COLUMN deleted_at TEXT');
      // Lançamentos antigos continuam válidos e passam a ter uma identidade estável.
      store.run("UPDATE entries SET client_id = id WHERE client_id IS NULL OR client_id = ''");
      store.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_entries_client_id
        ON entries(client_id) WHERE client_id IS NOT NULL`);

      // Fotos também precisam de idempotência no reenvio offline.
      store.run('ALTER TABLE photos ADD COLUMN client_id TEXT');
      store.run("UPDATE photos SET client_id = id WHERE client_id IS NULL OR client_id = ''");
      store.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_client_id
        ON photos(client_id) WHERE client_id IS NOT NULL`);

      // Registro dos lotes já processados: reenvio devolve o mesmo resultado.
      store.run(`CREATE TABLE IF NOT EXISTS sync_operations (
        op_id TEXT PRIMARY KEY,
        client_id TEXT,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        processed_at TEXT NOT NULL
      )`);
      store.run('CREATE INDEX IF NOT EXISTS idx_sync_operations_client ON sync_operations(client_id)');
    }
  },
  {
    version: 3,
    name: 'service-templates',
    up(store) {
      store.run(`CREATE TABLE IF NOT EXISTS service_templates (
        id TEXT PRIMARY KEY,
        client_id TEXT,
        name TEXT NOT NULL DEFAULT '',
        project_id TEXT,
        shift TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      store.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_service_templates_client_id
        ON service_templates(client_id) WHERE client_id IS NOT NULL`);
    }
  }
];

function latestSchemaVersion() {
  return MIGRATIONS.reduce((max, migration) => Math.max(max, migration.version), 0);
}

function pendingMigrations(currentVersion) {
  return MIGRATIONS
    .filter((migration) => migration.version > currentVersion)
    .sort((a, b) => a.version - b.version);
}

module.exports = { MIGRATIONS, latestSchemaVersion, pendingMigrations };
