'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createZip, extractZip } = require('./zip');

const KINDS = new Set(['manual', 'scheduled', 'pre-migration', 'pre-restore']);
const BACKUP_ID_RE = /^agx-backup-\d{8}-\d{6}-(manual|scheduled|pre-migration|pre-restore)-[a-z0-9]{4}$/;

class BackupError extends Error {
  constructor(message, code = 'BACKUP_ERROR') {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/** Remove caminhos absolutos de mensagens exibidas na interface. */
function sanitizeMessage(message) {
  return String(message || 'Erro desconhecido')
    .replace(/(?:[A-Za-z]:)?[\\/][^\s'"]+/g, '[caminho interno]')
    .slice(0, 300);
}

function listFilesRecursive(rootDir) {
  const out = [];
  if (!fs.existsSync(rootDir)) return out;
  const stack = [''];
  while (stack.length) {
    const relative = stack.pop();
    const absolute = path.join(rootDir, relative);
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) stack.push(next);
      else if (entry.isFile()) out.push(next);
    }
  }
  return out.sort();
}

function copyTree(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const relative of listFilesRecursive(sourceDir)) {
    const destination = path.join(targetDir, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(sourceDir, relative), destination);
  }
}

function timestampId(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

function isoWeekKey(isoDate) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return null;
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function createBackupService(options) {
  const {
    backupDir,
    dataDir,
    store,
    log,
    version,
    retention = { daily: 7, weekly: 4, monthly: 6 }
  } = options;

  const uploadsDir = path.join(dataDir, 'uploads');
  const statusPath = path.join(backupDir, 'status.json');
  fs.mkdirSync(backupDir, { recursive: true });

  function readStatus() {
    try {
      return JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    } catch (_) {
      return { lastSuccess: null, lastAttempt: null, lastPrune: null };
    }
  }

  function writeStatus(patch) {
    const next = { ...readStatus(), ...patch };
    const tmp = `${statusPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, statusPath);
    return next;
  }

  function safeWriteStatus(patch) {
    try {
      return writeStatus(patch);
    } catch (error) {
      log.error('Falha ao gravar o status de backup', error.message);
      return null;
    }
  }

  function makeBackupId(date, kind) {
    const random = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
    return `agx-backup-${timestampId(date)}-${kind}-${random}`;
  }

  function resolveBackupDir(id) {
    if (typeof id !== 'string' || !BACKUP_ID_RE.test(id)) {
      throw new BackupError('Identificador de backup inválido.', 'INVALID_ID');
    }
    const resolved = path.resolve(backupDir, id);
    const relative = path.relative(backupDir, resolved);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new BackupError('Identificador de backup inválido.', 'INVALID_ID');
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new BackupError('Backup não encontrado.', 'NOT_FOUND');
    }
    return resolved;
  }

  async function createBackup(kind = 'manual', meta = {}) {
    if (!KINDS.has(kind)) throw new BackupError(`Tipo de backup desconhecido: ${kind}`, 'INVALID_KIND');
    const startedAt = new Date();
    const id = makeBackupId(startedAt, kind);
    const dir = path.join(backupDir, id);
    let created = false;

    try {
      fs.mkdirSync(dir, { recursive: false });
      created = true;
      // sql.js mantém o banco em memória: export() é a serialização consistente
      // do driver. Nunca copiamos o arquivo .db com o servidor em execução.
      const dbBuffer = store.exportBuffer();
      fs.writeFileSync(path.join(dir, 'agx.db'), dbBuffer);
      copyTree(uploadsDir, path.join(dir, 'uploads'));

      const stats = store.getStats();
      const files = listFilesRecursive(dir).map((relative) => {
        const absolute = path.join(dir, relative);
        const data = fs.readFileSync(absolute);
        return { path: relative, size: data.length, sha256: sha256(data) };
      });
      const totalSizeBytes = files.reduce((sum, file) => sum + file.size, 0);

      const manifest = {
        format: 'agx-backup-package',
        formatVersion: 1,
        id,
        kind,
        app: 'AGX',
        appVersion: version.app,
        schemaVersion: store.getSchemaVersion(),
        createdAt: startedAt.toISOString(),
        stats,
        files,
        totalSizeBytes,
        note: meta.reason || ''
      };
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

      safeWriteStatus({
        lastSuccess: {
          id,
          kind,
          createdAt: manifest.createdAt,
          appVersion: manifest.appVersion,
          schemaVersion: manifest.schemaVersion,
          stats,
          totalSizeBytes
        },
        lastAttempt: { at: startedAt.toISOString(), ok: true, kind, id }
      });

      log.info('Backup concluído', { id, kind, entries: stats.entries, projects: stats.projects, photos: stats.photos, totalSizeBytes });

      if (kind === 'scheduled') {
        try {
          pruneRetention();
        } catch (error) {
          log.error('Falha ao aplicar retenção de backups', error.message);
        }
      }

      return {
        id,
        kind,
        createdAt: manifest.createdAt,
        appVersion: manifest.appVersion,
        schemaVersion: manifest.schemaVersion,
        stats,
        totalSizeBytes
      };
    } catch (error) {
      if (created) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      }
      safeWriteStatus({
        lastAttempt: {
          at: new Date().toISOString(),
          ok: false,
          kind,
          error: sanitizeMessage(error.message)
        }
      });
      log.error('Falha ao gerar backup', { kind, error: error.message });
      throw error;
    }
  }

  function readManifest(dir) {
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new BackupError('Manifesto ausente no backup.', 'MISSING_MANIFEST');
    }
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      throw new BackupError('Manifesto do backup ilegível.', 'BAD_MANIFEST');
    }
    return manifest;
  }

  function validateBackupDir(dir) {
    const manifest = readManifest(dir);
    if (manifest.format !== 'agx-backup-package' || manifest.formatVersion !== 1) {
      throw new BackupError('Formato de backup não reconhecido.', 'BAD_FORMAT');
    }
    // Esquema 0 = banco legado (ou vazio) antes da primeira migração.
    if (!Number.isInteger(manifest.schemaVersion) || manifest.schemaVersion < 0) {
      throw new BackupError('Versão de esquema ausente ou inválida no manifesto.', 'BAD_MANIFEST');
    }
    if (manifest.schemaVersion > version.schema) {
      throw new BackupError(
        `Backup do esquema ${manifest.schemaVersion} é mais novo que este AGX (esquema ${version.schema}). Atualize o app antes de restaurar.`,
        'SCHEMA_TOO_NEW'
      );
    }
    if (!manifest.stats || typeof manifest.stats !== 'object') {
      throw new BackupError('Manifesto sem contagens de dados.', 'BAD_MANIFEST');
    }
    if (!Array.isArray(manifest.files) || !manifest.files.length) {
      throw new BackupError('Manifesto sem lista de arquivos.', 'BAD_MANIFEST');
    }
    const dbEntry = manifest.files.find((file) => file.path === 'agx.db');
    if (!dbEntry) throw new BackupError('Pacote não contém o banco agx.db.', 'MISSING_DB');

    for (const file of manifest.files) {
      if (!file || typeof file.path !== 'string' || file.path.startsWith('/') || file.path.split('/').includes('..')) {
        throw new BackupError('Manifesto contém caminho de arquivo inválido.', 'BAD_MANIFEST');
      }
      const absolute = path.join(dir, file.path);
      if (!fs.existsSync(absolute)) {
        throw new BackupError(`Arquivo ausente no pacote: ${file.path}`, 'MISSING_FILE');
      }
      const data = fs.readFileSync(absolute);
      if (data.length !== Number(file.size)) {
        throw new BackupError(`Tamanho divergente em ${file.path}. O pacote pode estar adulterado.`, 'HASH_MISMATCH');
      }
      if (sha256(data) !== file.sha256) {
        throw new BackupError(`Hash divergente em ${file.path}. O pacote pode estar adulterado.`, 'HASH_MISMATCH');
      }
    }

    const dbBuffer = fs.readFileSync(path.join(dir, 'agx.db'));
    const check = store.validateDatabaseBuffer(dbBuffer);
    if (!check.ok) {
      throw new BackupError(`Banco do backup reprovado no integrity_check: ${check.messages.join('; ')}`, 'INTEGRITY_FAILED');
    }
    if (check.schemaVersion !== null && check.schemaVersion > version.schema) {
      throw new BackupError('Banco do backup usa um esquema mais novo que este AGX.', 'SCHEMA_TOO_NEW');
    }
    if (check.schemaVersion !== null && check.schemaVersion !== manifest.schemaVersion) {
      throw new BackupError('Versão de esquema do manifesto não confere com o banco do pacote.', 'SCHEMA_MISMATCH');
    }

    return manifest;
  }

  function summarizeDir(id) {
    const dir = path.join(backupDir, id);
    try {
      const manifest = readManifest(dir);
      return {
        id,
        kind: manifest.kind || 'unknown',
        createdAt: manifest.createdAt || null,
        appVersion: manifest.appVersion || null,
        schemaVersion: Number.isInteger(manifest.schemaVersion) ? manifest.schemaVersion : null,
        stats: manifest.stats || null,
        totalSizeBytes: Number(manifest.totalSizeBytes) || 0,
        valid: true,
        problem: null
      };
    } catch (error) {
      return {
        id,
        kind: 'unknown',
        createdAt: null,
        appVersion: null,
        schemaVersion: null,
        stats: null,
        totalSizeBytes: 0,
        valid: false,
        problem: error.message
      };
    }
  }

  function listBackups() {
    if (!fs.existsSync(backupDir)) return [];
    return fs.readdirSync(backupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && BACKUP_ID_RE.test(entry.name))
      .map((entry) => summarizeDir(entry.name))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  function getStatus() {
    return readStatus();
  }

  function pruneRetention({ now = new Date() } = {}) {
    const scheduled = listBackups()
      .filter((backup) => backup.kind === 'scheduled' && backup.createdAt)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

    const keep = new Set();
    const take = (keyFn, limit) => {
      const seen = new Map();
      for (const backup of scheduled) {
        const key = keyFn(backup.createdAt);
        if (!key || seen.has(key)) continue;
        seen.set(key, backup);
        if (seen.size <= limit) keep.add(backup.id);
      }
    };
    take((iso) => String(iso).slice(0, 10), retention.daily);
    take((iso) => isoWeekKey(iso), retention.weekly);
    take((iso) => String(iso).slice(0, 7), retention.monthly);

    const removed = [];
    for (const backup of scheduled) {
      if (keep.has(backup.id)) continue;
      const dir = path.join(backupDir, backup.id);
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        removed.push(backup.id);
        log.info('Backup removido pela retenção', { id: backup.id, createdAt: backup.createdAt });
      } catch (error) {
        log.warn('Não foi possível remover backup antigo', { id: backup.id, error: error.message });
      }
    }

    safeWriteStatus({ lastPrune: { at: now.toISOString(), removed, kept: keep.size } });
    return { removed, kept: keep.size };
  }

  function rollbackSwap(context) {
    const { dbPath, oldDbPath, uploadsDir: currentUploads, oldUploadsPath } = context;
    try {
      if (fs.existsSync(dbPath)) fs.rmSync(dbPath, { force: true });
      if (oldDbPath && fs.existsSync(oldDbPath)) fs.renameSync(oldDbPath, dbPath);
    } catch (error) {
      log.error('Falha ao reverter o banco durante restauração', error.message);
    }
    try {
      if (oldUploadsPath && fs.existsSync(oldUploadsPath)) {
        if (fs.existsSync(currentUploads)) fs.rmSync(currentUploads, { recursive: true, force: true });
        fs.renameSync(oldUploadsPath, currentUploads);
      }
    } catch (error) {
      log.error('Falha ao reverter as fotos durante restauração', error.message);
    }
  }

  async function restoreFromDir(dir, { id } = {}) {
    const manifest = validateBackupDir(dir);
    log.info('Restauração validada', { id: id || manifest.id, createdAt: manifest.createdAt, schemaVersion: manifest.schemaVersion });

    // 1) Backup do estado atual, antes de tocar em qualquer arquivo.
    const preRestore = await createBackup('pre-restore', {
      reason: `Antes de restaurar ${id || manifest.id} de ${manifest.createdAt}`
    });

    const stamp = Date.now();
    const stagingDir = path.join(dataDir, `.restore-${stamp}`);
    const stagedDb = path.join(stagingDir, 'agx.db');
    const stagedUploads = path.join(stagingDir, 'uploads');
    const dbPath = store.dbPath;
    const oldDbPath = `${dbPath}.swap-${stamp}`;
    const oldUploadsPath = `${uploadsDir}.swap-${stamp}`;

    try {
      fs.mkdirSync(stagedUploads, { recursive: true });
      fs.copyFileSync(path.join(dir, 'agx.db'), stagedDb);
      copyTree(path.join(dir, 'uploads'), stagedUploads);

      const stagedCheck = store.validateDatabaseBuffer(fs.readFileSync(stagedDb));
      if (!stagedCheck.ok) {
        throw new BackupError('Banco preparado para restauração reprovado no integrity_check.', 'INTEGRITY_FAILED');
      }

      // 2) Troca por rename (mesmo volume). Mantém o antigo até concluir.
      if (fs.existsSync(dbPath)) fs.renameSync(dbPath, oldDbPath);
      fs.renameSync(stagedDb, dbPath);
      if (fs.existsSync(uploadsDir)) fs.renameSync(uploadsDir, oldUploadsPath);
      fs.mkdirSync(uploadsDir, { recursive: true });
      copyTree(stagedUploads, uploadsDir);

      // 3) Recarrega o banco em memória.
      store.reloadFromFile();
      const check = store.integrityCheck();
      if (!check.ok) throw new BackupError('Banco restaurado reprovado no integrity_check.', 'INTEGRITY_FAILED');

      // 4) Se o backup for de esquema anterior, aplica migrações pendentes.
      if (store.getSchemaVersion() < version.schema) {
        await store.applyPendingMigrations({
          beforeMigrate: async () => {
            await createBackup('pre-migration', { reason: 'Após restauração de backup antigo' });
          }
        });
      }

      fs.rmSync(oldDbPath, { force: true });
      fs.rmSync(oldUploadsPath, { recursive: true, force: true });

      const stats = store.getStats();
      safeWriteStatus({
        lastRestore: {
          at: new Date().toISOString(),
          fromBackup: id || manifest.id,
          backupCreatedAt: manifest.createdAt,
          appVersion: manifest.appVersion,
          schemaVersion: store.getSchemaVersion()
        }
      });
      log.info('Restauração concluída', { fromBackup: id || manifest.id, stats });

      return {
        restoredFrom: id || manifest.id,
        backupCreatedAt: manifest.createdAt,
        backupAppVersion: manifest.appVersion,
        backupSchemaVersion: manifest.schemaVersion,
        appVersion: version.app,
        schemaVersion: store.getSchemaVersion(),
        stats,
        preRestoreBackupId: preRestore.id
      };
    } catch (error) {
      rollbackSwap({ dbPath, oldDbPath, uploadsDir, oldUploadsPath });
      try { store.reloadFromFile(); } catch (reloadError) {
        log.error('Falha ao recarregar banco após rollback', reloadError.message);
      }
      log.error('Restauração falhou', { error: error.message });
      if (error instanceof BackupError) throw error;
      throw new BackupError(
        'Restauração abortada por um erro interno. Os dados anteriores foram mantidos. Consulte os logs do servidor.',
        'RESTORE_FAILED'
      );
    } finally {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  async function restoreFromUpload(buffer) {
    let files;
    try {
      files = extractZip(buffer);
    } catch (error) {
      throw new BackupError(`Pacote de backup inválido: ${error.message}`, 'INVALID_ARCHIVE');
    }
    const manifestBuffer = files.get('manifest.json');
    if (!manifestBuffer) throw new BackupError('O ZIP não contém manifest.json.', 'MISSING_MANIFEST');
    if (!files.has('agx.db')) throw new BackupError('O ZIP não contém agx.db.', 'MISSING_DB');

    const stagingDir = path.join(backupDir, `.import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    try {
      for (const [name, data] of files) {
        const target = path.join(stagingDir, name);
        const relative = path.relative(stagingDir, target);
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
          throw new BackupError('O ZIP contém caminhos inseguros.', 'UNSAFE_ARCHIVE');
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
      }
      const result = await restoreFromDir(stagingDir, { id: 'upload' });
      return result;
    } finally {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  function createZipBuffer(id) {
    const dir = resolveBackupDir(id);
    validateBackupDir(dir);
    const entries = listFilesRecursive(dir).map((relative) => ({
      name: relative,
      data: fs.readFileSync(path.join(dir, relative))
    }));
    const buffer = createZip(entries);
    return { buffer, filename: `${id}.zip` };
  }

  return {
    backupDir,
    createBackup,
    listBackups,
    validateBackupDir,
    restoreFromDir,
    restoreFromUpload,
    createZipBuffer,
    pruneRetention,
    getStatus,
    resolveBackupDir
  };
}

module.exports = { createBackupService, BackupError, sha256 };
