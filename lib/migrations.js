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
