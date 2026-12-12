'use strict';

/**
 * AGX - Backend API (Node.js + Express + SQLite via sql.js)
 * Roda na porta 3000 (mapeada para 8088 no docker-compose).
 * Dados persistidos em DATA_DIR (volume Docker). Backups em BACKUP_DIR.
 */
const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const { loadVersion } = require('./lib/version');
const { createLogger } = require('./lib/logger');
const { createStore, assertSchemaCompatible } = require('./lib/db');
const { latestSchemaVersion } = require('./lib/migrations');
const { createBackupService, BackupError } = require('./lib/backups');
const { startDailyBackupScheduler } = require('./lib/scheduler');

const PUBLIC_FILES = [
  'app.js',
  'api.js',
  'offline.js',
  'export.js',
  'db.js',
  'glass.css',
  'manifest.json',
  'version.json'
];

function parsePositiveInt(value, fallback) {
  const parsed = parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const CLIENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,80}$/;
const SYNC_OP_TYPES = new Set(['create', 'update', 'delete']);
const MAX_SYNC_OPERATIONS = 200;

function cleanText(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function isValidDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
}

function newServerId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

async function createServer(options = {}) {
  const log = options.log || createLogger('AGX');
  const version = loadVersion();

  if (latestSchemaVersion() !== version.schema) {
    throw new Error(
      `version.json declara esquema ${version.schema}, mas as migrações conhecem ${latestSchemaVersion()}. ` +
      'Alinhe os dois antes de iniciar.'
    );
  }

  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || '/data');
  const backupDir = path.resolve(options.backupDir || process.env.BACKUP_DIR || path.join(dataDir, 'backups'));
  const backupTime = options.backupTime || process.env.BACKUP_TIME || '03:30';
  const retention = {
    daily: parsePositiveInt(options.retentionDaily || process.env.BACKUP_RETENTION_DAILY, 7),
    weekly: parsePositiveInt(options.retentionWeekly || process.env.BACKUP_RETENTION_WEEKLY, 4),
    monthly: parsePositiveInt(options.retentionMonthly || process.env.BACKUP_RETENTION_MONTHLY, 6)
  };
  const port = parseInt(options.port || process.env.PORT || '3000', 10);
  const uploadsDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  log.info(`Iniciando AGX ${version.app}`, { schema: version.schema, dataDir, backupDir, backupTime, retention });

  const store = await createStore({ dataDir, log });
  const backupService = createBackupService({ backupDir, dataDir, store, log, version, retention });
  let restoreInProgress = false;

  // ---------- Sincronização offline (Fase 2A) ----------
  function findEntryForSync(op) {
    if (op.client_id) {
      const row = store.get('SELECT * FROM entries WHERE client_id = ?', [String(op.client_id)]);
      if (row) return row;
    }
    if (op.entry_id) {
      return store.get('SELECT * FROM entries WHERE id = ?', [String(op.entry_id)]) || null;
    }
    return null;
  }

  function validateSyncEntryData(data, existing) {
    const source = data && typeof data === 'object' ? data : {};
    const date = source.date !== undefined ? String(source.date) : (existing ? existing.date : '');
    if (!isValidDate(date)) {
      return { error: 'Data inválida (use YYYY-MM-DD).', code: 'INVALID_DATE' };
    }

    const projectId = source.project_id !== undefined
      ? String(source.project_id)
      : source.projectId !== undefined
        ? String(source.projectId)
        : (existing ? existing.project_id : '');
    if (!projectId) {
      return { error: 'Obra é obrigatória.', code: 'INVALID_PROJECT' };
    }
    if (!store.get('SELECT id FROM projects WHERE id = ?', [projectId])) {
      return { error: 'Obra inválida ou removida.', code: 'INVALID_PROJECT' };
    }

    return {
      date,
      projectId,
      shift: cleanText(source.shift !== undefined ? source.shift : (existing ? existing.shift : ''), 60),
      notes: cleanText(source.notes !== undefined ? source.notes : (existing ? existing.notes : ''), 600)
    };
  }

  function computeSyncOperation(op, filesToDelete) {
    const opId = cleanText(op && op.op_id, 100);
    const base = { op_id: opId || null, type: op && op.type ? String(op.type) : null };
    if (!CLIENT_ID_RE.test(opId)) {
      return { ...base, status: 'error', code: 'INVALID_OPERATION', message: 'Identificador de operação inválido. A operação não foi aplicada.' };
    }
    if (!op || !SYNC_OP_TYPES.has(String(op.type))) {
      return { ...base, status: 'error', code: 'INVALID_OPERATION', message: 'Tipo de operação inválido. Use create, update ou delete.' };
    }

    const type = String(op.type);
    if (type === 'delete') {
      const existing = findEntryForSync(op);
      if (!existing) {
        return { ...base, client_id: op.client_id || null, status: 'accepted', deleted: true, entry: null };
      }
      if (existing.deleted_at) {
        return { ...base, client_id: existing.client_id, status: 'duplicated', deleted: true, entry: existing };
      }
      const now = new Date().toISOString();
      const photos = store.all('SELECT filename FROM photos WHERE entry_id = ?', [existing.id]);
      store.run('DELETE FROM photos WHERE entry_id = ?', [existing.id]);
      store.run('UPDATE entries SET deleted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?', [
        now, now, existing.id
      ]);
      photos.forEach((photo) => { if (photo.filename) filesToDelete.push(photo.filename); });
      return {
        ...base,
        client_id: existing.client_id,
        status: 'accepted',
        deleted: true,
        entry: { ...existing, deleted_at: now, revision: Number(existing.revision || 1) + 1, updated_at: now }
      };
    }

    const clientId = cleanText(op.client_id, 100);
    if (!CLIENT_ID_RE.test(clientId)) {
      return { ...base, status: 'error', code: 'INVALID_CLIENT_ID', message: 'client_id ausente ou inválido. A operação não foi aplicada.' };
    }
    base.client_id = clientId;
    const existing = findEntryForSync({ ...op, client_id: clientId });

    if (type === 'create') {
      if (existing) {
        if (existing.deleted_at) {
          return {
            ...base,
            status: 'conflict',
            code: 'DELETED',
            message: 'Este lançamento foi excluído no servidor. Ele não será recriado.',
            entry: existing
          };
        }
        return { ...base, status: 'duplicated', entry: existing };
      }
      const data = validateSyncEntryData(op.data, null);
      if (data.error) return { ...base, status: 'error', code: data.code, message: data.error };

      const id = newServerId('ent');
      const now = new Date().toISOString();
      store.run(
        `INSERT INTO entries (id, date, project_id, shift, notes, created_at, updated_at, client_id, revision, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
        [id, data.date, data.projectId, data.shift, data.notes, now, now, clientId]
      );
      const entry = store.get('SELECT * FROM entries WHERE id = ?', [id]);
      return { ...base, status: 'accepted', entry };
    }

    // update
    if (!existing) {
      return { ...base, status: 'error', code: 'NOT_FOUND', message: 'Lançamento não encontrado no servidor.' };
    }
    if (existing.deleted_at) {
      return {
        ...base,
        status: 'error',
        code: 'ENTRY_DELETED',
        message: 'Este lançamento foi excluído no servidor e não pode ser editado.',
        entry: existing
      };
    }
    const baseRevision = Number(op.base_revision);
    if (!Number.isInteger(baseRevision) || baseRevision < 1) {
      return { ...base, status: 'error', code: 'INVALID_BASE_REVISION', message: 'Revisão base ausente ou inválida.' };
    }
    const currentRevision = Number(existing.revision) || 1;
    if (baseRevision !== currentRevision) {
      return {
        ...base,
        status: 'conflict',
        code: 'REVISION_MISMATCH',
        message: 'O lançamento foi alterado no servidor depois da sua edição offline.',
        entry: existing
      };
    }
    const data = validateSyncEntryData(op.data, existing);
    if (data.error) return { ...base, status: 'error', code: data.code, message: data.error };

    const now = new Date().toISOString();
    store.run(
      `UPDATE entries SET date = ?, project_id = ?, shift = ?, notes = ?, updated_at = ?, revision = revision + 1
       WHERE id = ?`,
      [data.date, data.projectId, data.shift, data.notes, now, existing.id]
    );
    const entry = store.get('SELECT * FROM entries WHERE id = ?', [existing.id]);
    return { ...base, status: 'accepted', entry };
  }

  function processSyncOperation(op) {
    const opId = cleanText(op && op.op_id, 100);
    if (opId) {
      const seen = store.get('SELECT status, result_json FROM sync_operations WHERE op_id = ?', [opId]);
      if (seen) {
        let stored;
        try {
          stored = JSON.parse(seen.result_json);
        } catch (_) {
          stored = { op_id: opId, status: 'error', code: 'BAD_STORED_RESULT', message: 'Resultado anterior ilegível.' };
        }
        return {
          ...stored,
          status: stored.status === 'accepted' ? 'duplicated' : stored.status,
          replayed: true
        };
      }
    }

    const filesToDelete = [];
    store.run('BEGIN');
    try {
      const result = computeSyncOperation(op, filesToDelete);
      if (CLIENT_ID_RE.test(String(result.op_id || ''))) {
        const now = new Date().toISOString();
        store.run(
          `INSERT INTO sync_operations (op_id, client_id, type, status, result_json, created_at, processed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            result.op_id,
            result.client_id || null,
            String(result.type || (op && op.type) || 'unknown'),
            result.status,
            JSON.stringify(result),
            now,
            now
          ]
        );
      }
      store.run('COMMIT');
      store.save();
      filesToDelete.forEach((filename) => {
        try { fs.unlinkSync(path.join(uploadsDir, filename)); } catch (_) {}
      });
      return result;
    } catch (error) {
      try { store.run('ROLLBACK'); } catch (_) {}
      throw error;
    }
  }

  // ---------- Esquema ----------
  const currentSchema = store.getSchemaVersion();
  assertSchemaCompatible(currentSchema, version.schema);
  if (currentSchema < version.schema) {
    log.info('Esquema atrasado; migrações serão aplicadas', { from: currentSchema, to: version.schema });
    await store.applyPendingMigrations({
      beforeMigrate: async (info) => {
        log.info('Gerando backup pré-migração', info);
        const backup = await backupService.createBackup('pre-migration', {
          reason: `Antes de migrar o esquema de ${info.from} para ${info.to}`
        });
        log.info('Backup pré-migração concluído', { id: backup.id });
      }
    });
  } else {
    log.info('Esquema já está atualizado', { schema: currentSchema });
  }

  const app = express();
  const serverInfo = {
    appVersion: version.app,
    schemaVersion: store.getSchemaVersion(),
    schemaTargetVersion: version.schema,
    dataDir,
    backupDir,
    backupTime,
    retention,
    port
  };

  // ---------- Middlewares ----------
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  // Dados de API nunca podem ser cacheados (nem pelo navegador nem pelo SW).
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/uploads', express.static(uploadsDir));

  // Somente arquivos do frontend são públicos (não expõe server.js, lib/, tests/).
  const PUBLIC_FILE_TYPES = {
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8'
  };
  for (const file of PUBLIC_FILES) {
    app.get(`/${file}`, (req, res) => {
      res.set('Cache-Control', 'no-cache');
      const extension = path.extname(file).toLowerCase();
      if (PUBLIC_FILE_TYPES[extension]) res.set('Content-Type', PUBLIC_FILE_TYPES[extension]);
      res.sendFile(path.join(__dirname, file));
    });
  }
  // index.html e sw.js recebem a versão de version.json no momento da resposta.
  const renderTemplate = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8')
    .replace(/__AGX_VERSION__/g, version.app)
    .replace(/__AGX_SCHEMA__/g, String(version.schema));

  app.get(['/', '/index.html'], (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(renderTemplate('index.html'));
  });

  app.get('/sw.js', (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript').send(renderTemplate('sw.js'));
  });

  app.use('/icons', express.static(path.join(__dirname, 'icons')));
  app.use('/vendor', express.static(path.join(__dirname, 'vendor')));

  // Upload de fotos (arquivo único por chamada)
  const photoStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
      const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      cb(null, `${unique}-${safeName}`);
    }
  });
  const upload = multer({
    storage: photoStorage,
    limits: { fileSize: 8 * 1024 * 1024 }, // 8 MB
    fileFilter: (req, file, cb) => {
      if (!file.mimetype.startsWith('image/')) {
        return cb(new Error('Apenas imagens são permitidas.'), false);
      }
      cb(null, true);
    }
  });
  const backupUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 1024 * 1024 * 1024 } // 1 GB
  });

  // ---------- Health ----------
  app.get('/api/health', (_req, res) => {
    const status = backupService.getStatus();
    res.set('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      server_time: new Date().toISOString(),
      appVersion: version.app,
      schemaVersion: store.getSchemaVersion(),
      schemaTargetVersion: version.schema,
      dbSizeBytes: store.getDbSize(),
      stats: store.getStats(),
      backup: {
        schedule: backupTime,
        retention,
        lastSuccess: status.lastSuccess || null,
        lastAttempt: status.lastAttempt || null,
        lastRestore: status.lastRestore || null
      }
    });
  });

  // ---------- Sincronização offline ----------
  app.post('/api/sync', asyncHandler(async (req, res) => {
    const operations = req.body && req.body.operations;
    if (!Array.isArray(operations) || operations.length === 0) {
      return res.status(400).json({ error: 'Envie uma lista não vazia de operações em operations.' });
    }
    if (operations.length > MAX_SYNC_OPERATIONS) {
      return res.status(400).json({ error: `Envie no máximo ${MAX_SYNC_OPERATIONS} operações por lote.` });
    }

    const results = [];
    for (const operation of operations) {
      try {
        results.push(processSyncOperation(operation));
      } catch (error) {
        log.error('Falha ao processar operação offline', { error: error.message, op_id: operation && operation.op_id });
        results.push({
          op_id: operation && operation.op_id ? String(operation.op_id) : null,
          type: operation && operation.type ? String(operation.type) : null,
          status: 'error',
          code: 'SERVER_ERROR',
          message: 'O servidor não conseguiu processar esta operação. Ela continua na fila do aparelho.'
        });
      }
    }

    const summary = results.reduce((acc, result) => {
      acc[result.status] = (acc[result.status] || 0) + 1;
      return acc;
    }, {});
    log.info('Sincronização processada', { operations: operations.length, ...summary });
    res.json({ server_time: new Date().toISOString(), results });
  }));

  // ---------- Modelos de serviço (Fase 2B) ----------
  function readTemplatePayload(body, existing) {
    const source = body && typeof body === 'object' ? body : {};
    const projectId = source.project_id !== undefined
      ? String(source.project_id || '')
      : existing
        ? String(existing.project_id || '')
        : '';
    if (projectId && !store.get('SELECT id FROM projects WHERE id = ?', [projectId])) {
      return { error: 'Obra inválida para este modelo.' };
    }
    const shift = cleanText(source.shift !== undefined ? source.shift : (existing ? existing.shift : ''), 60);
    const notes = cleanText(source.notes !== undefined ? source.notes : (existing ? existing.notes : ''), 600);
    const name = cleanText(source.name !== undefined ? source.name : (existing ? existing.name : ''), 80);
    if (!name && !shift && !notes) {
      return { error: 'Informe ao menos turno ou descrição no modelo.' };
    }
    return {
      name: name || notes.slice(0, 40) || shift.slice(0, 40),
      projectId: projectId || null,
      shift,
      notes
    };
  }

  app.get('/api/templates', asyncHandler(async (_req, res) => {
    const rows = store.all('SELECT * FROM service_templates ORDER BY created_at ASC');
    res.json(rows);
  }));

  app.post('/api/templates', asyncHandler(async (req, res) => {
    const clientId = req.body && req.body.client_id ? cleanText(req.body.client_id, 100) : null;
    if (clientId && !CLIENT_ID_RE.test(clientId)) {
      return res.status(400).json({ error: 'client_id inválido.' });
    }
    if (clientId) {
      const existing = store.get('SELECT * FROM service_templates WHERE client_id = ?', [clientId]);
      if (existing) return res.status(200).json(existing);
    }

    const data = readTemplatePayload(req.body, null);
    if (data.error) return res.status(400).json({ error: data.error });

    const id = newServerId('tpl');
    const now = new Date().toISOString();
    store.run(
      `INSERT INTO service_templates (id, client_id, name, project_id, shift, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, clientId, data.name, data.projectId, data.shift, data.notes, now, now]
    );
    store.save();
    res.status(201).json(store.get('SELECT * FROM service_templates WHERE id = ?', [id]));
  }));

  app.put('/api/templates/:id', asyncHandler(async (req, res) => {
    const existing = store.get('SELECT * FROM service_templates WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Modelo não encontrado.' });
    const data = readTemplatePayload(req.body, existing);
    if (data.error) return res.status(400).json({ error: data.error });
    const now = new Date().toISOString();
    store.run(
      `UPDATE service_templates SET name = ?, project_id = ?, shift = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [data.name, data.projectId, data.shift, data.notes, now, existing.id]
    );
    store.save();
    res.json(store.get('SELECT * FROM service_templates WHERE id = ?', [existing.id]));
  }));

  app.delete('/api/templates/:id', asyncHandler(async (req, res) => {
    const existing = store.get('SELECT * FROM service_templates WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Modelo não encontrado.' });
    store.run('DELETE FROM service_templates WHERE id = ?', [existing.id]);
    store.save();
    res.json({ ok: true });
  }));

  // ---------- Backups ----------
  app.get('/api/backups', (_req, res) => {
    const status = backupService.getStatus();
    res.set('Cache-Control', 'no-store');
    res.json({
      backups: backupService.listBackups(),
      schedule: backupTime,
      retention,
      lastSuccess: status.lastSuccess || null,
      lastAttempt: status.lastAttempt || null
    });
  });

  app.post('/api/backups', asyncHandler(async (_req, res) => {
    const backup = await backupService.createBackup('manual');
    res.status(201).json(backup);
  }));

  app.get('/api/backups/:id/download', asyncHandler(async (req, res) => {
    const { buffer, filename } = backupService.createZipBuffer(req.params.id);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }));

  app.post('/api/backups/restore-upload', backupUpload.single('file'), asyncHandler(async (req, res) => {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Nenhum arquivo de backup enviado.' });
    }
    if (restoreInProgress) {
      return res.status(409).json({ error: 'Já existe uma restauração em andamento. Aguarde terminar.' });
    }
    restoreInProgress = true;
    try {
      const result = await backupService.restoreFromUpload(req.file.buffer);
      res.json(result);
    } finally {
      restoreInProgress = false;
    }
  }));

  app.post('/api/backups/:id/restore', asyncHandler(async (req, res) => {
    if (restoreInProgress) {
      return res.status(409).json({ error: 'Já existe uma restauração em andamento. Aguarde terminar.' });
    }
    restoreInProgress = true;
    try {
      const dir = backupService.resolveBackupDir(req.params.id);
      const result = await backupService.restoreFromDir(dir, { id: req.params.id });
      res.json(result);
    } finally {
      restoreInProgress = false;
    }
  }));

  // ---------- Funcionário (dados do profissional) ----------
  app.get('/api/funcionario', asyncHandler(async (_req, res) => {
    const row = store.get('SELECT * FROM funcionario WHERE id = ?', ['1']);
    if (!row) {
      const now = new Date().toISOString();
      store.run(
        'INSERT INTO funcionario (id, nome, cargo, data_admissao, matricula, documento, telefone, empresa, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ['1', '', '', '', '', '', '', '', now, now]
      );
      store.save();
      return res.json({
        id: '1', nome: '', cargo: '', data_admissao: '', matricula: '', documento: '', telefone: '', empresa: '',
        created_at: now, updated_at: now
      });
    }
    res.json(row);
  }));

  app.post('/api/funcionario', asyncHandler(async (req, res) => {
    const { nome, cargo, data_admissao, matricula, documento, telefone, empresa } = req.body || {};
    const now = new Date().toISOString();
    const existing = store.get('SELECT id FROM funcionario WHERE id = ?', ['1']);
    if (existing) {
      store.run(
        'UPDATE funcionario SET nome = ?, cargo = ?, data_admissao = ?, matricula = ?, documento = ?, telefone = ?, empresa = ?, updated_at = ? WHERE id = ?',
        [String(nome || ''), String(cargo || ''), String(data_admissao || ''), String(matricula || ''), String(documento || ''), String(telefone || ''), String(empresa || ''), now, '1']
      );
      store.save();
      res.json({ id: '1', nome: String(nome || ''), cargo: String(cargo || ''), data_admissao: String(data_admissao || ''), matricula: String(matricula || ''), documento: String(documento || ''), telefone: String(telefone || ''), empresa: String(empresa || ''), updated_at: now });
    } else {
      store.run(
        'INSERT INTO funcionario (id, nome, cargo, data_admissao, matricula, documento, telefone, empresa, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ['1', String(nome || ''), String(cargo || ''), String(data_admissao || ''), String(matricula || ''), String(documento || ''), String(telefone || ''), String(empresa || ''), now, now]
      );
      store.save();
      res.status(201).json({ id: '1', nome: String(nome || ''), cargo: String(cargo || ''), data_admissao: String(data_admissao || ''), matricula: String(matricula || ''), documento: String(documento || ''), telefone: String(telefone || ''), empresa: String(empresa || ''), created_at: now, updated_at: now });
    }
  }));

  // ---------- Projetos (Obras) ----------
  app.get('/api/projects', asyncHandler(async (_req, res) => {
    const rows = store.all('SELECT * FROM projects ORDER BY name COLLATE NOCASE');
    res.json(rows);
  }));

  app.get('/api/projects/:id', asyncHandler(async (req, res) => {
    const row = store.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ error: 'Obra não encontrada.' });
    res.json(row);
  }));

  app.post('/api/projects', asyncHandler(async (req, res) => {
    const { name, address, color, notes } = req.body || {};
    if (!name || String(name).trim() === '') {
      return res.status(400).json({ error: 'Nome da obra é obrigatório.' });
    }
    const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const now = new Date().toISOString();
    store.run(
      'INSERT INTO projects (id, name, address, color, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, String(name).trim(), String(address || '').trim(), String(color || '#4f8cff'), String(notes || '').trim(), now, now]
    );
    store.save();
    res.status(201).json({ id, name: String(name).trim(), address: String(address || '').trim(), color: String(color || '#4f8cff'), notes: String(notes || '').trim(), created_at: now, updated_at: now });
  }));

  app.put('/api/projects/:id', asyncHandler(async (req, res) => {
    const { name, address, color, notes } = req.body || {};
    const existing = store.get('SELECT id FROM projects WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Obra não encontrada.' });
    if (!name || String(name).trim() === '') {
      return res.status(400).json({ error: 'Nome da obra é obrigatório.' });
    }
    const now = new Date().toISOString();
    store.run(
      'UPDATE projects SET name = ?, address = ?, color = ?, notes = ?, updated_at = ? WHERE id = ?',
      [String(name).trim(), String(address || '').trim(), String(color || '#4f8cff'), String(notes || '').trim(), now, req.params.id]
    );
    store.save();
    res.json({ id: req.params.id, name: String(name).trim(), address: String(address || '').trim(), color: String(color || '#4f8cff'), notes: String(notes || '').trim(), updated_at: now });
  }));

  app.delete('/api/projects/:id', asyncHandler(async (req, res) => {
    const existing = store.get('SELECT id FROM projects WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Obra não encontrada.' });
    const entries = store.all('SELECT id FROM entries WHERE project_id = ?', [req.params.id]);
    for (const entry of entries) {
      const photos = store.all('SELECT filename FROM photos WHERE entry_id = ?', [entry.id]);
      for (const photo of photos) {
        try { fs.unlinkSync(path.join(uploadsDir, photo.filename)); } catch (_) {}
      }
      store.run('DELETE FROM photos WHERE entry_id = ?', [entry.id]);
    }
    store.run('DELETE FROM entries WHERE project_id = ?', [req.params.id]);
    store.run('DELETE FROM projects WHERE id = ?', [req.params.id]);
    store.save();
    res.json({ ok: true });
  }));

  // ---------- Entradas (Escala) ----------
  app.get('/api/entries', asyncHandler(async (req, res) => {
    const { date, project_id, start, end } = req.query;
    let sql = 'SELECT * FROM entries WHERE deleted_at IS NULL';
    const params = [];
    const clauses = [];
    if (date) { clauses.push('date = ?'); params.push(date); }
    if (project_id) { clauses.push('project_id = ?'); params.push(project_id); }
    if (start && end) { clauses.push('date BETWEEN ? AND ?'); params.push(start, end); }
    else if (start) { clauses.push('date >= ?'); params.push(start); }
    else if (end) { clauses.push('date <= ?'); params.push(end); }
    if (clauses.length) sql += ' AND ' + clauses.join(' AND ');
    sql += ' ORDER BY date ASC, created_at ASC';
    const rows = store.all(sql, params);
    res.json(rows);
  }));

  app.get('/api/entries/:id', asyncHandler(async (req, res) => {
    const row = store.get('SELECT * FROM entries WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (!row) return res.status(404).json({ error: 'Entrada não encontrada.' });
    res.json(row);
  }));

  app.post('/api/entries', asyncHandler(async (req, res) => {
    const { date, project_id, shift, notes, client_id } = req.body || {};
    if (!date || !isValidDate(date)) {
      return res.status(400).json({ error: 'Data é obrigatória (YYYY-MM-DD).' });
    }
    if (!project_id) {
      return res.status(400).json({ error: 'Obra é obrigatória.' });
    }
    const project = store.get('SELECT id FROM projects WHERE id = ?', [project_id]);
    if (!project) return res.status(400).json({ error: 'Obra inválida.' });

    const clientId = client_id ? cleanText(client_id, 100) : null;
    if (clientId && !CLIENT_ID_RE.test(clientId)) {
      return res.status(400).json({ error: 'client_id inválido.' });
    }
    if (clientId) {
      const existing = store.get('SELECT * FROM entries WHERE client_id = ?', [clientId]);
      if (existing) {
        if (existing.deleted_at) {
          return res.status(409).json({ error: 'Este lançamento foi excluído e não pode ser recriado.', code: 'ENTRY_DELETED' });
        }
        return res.status(200).json(existing);
      }
    }

    const id = newServerId('ent');
    const now = new Date().toISOString();
    store.run(
      `INSERT INTO entries (id, date, project_id, shift, notes, created_at, updated_at, client_id, revision, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
      [id, String(date), String(project_id), cleanText(shift, 60), cleanText(notes, 600), now, now, clientId]
    );
    store.save();
    res.status(201).json(store.get('SELECT * FROM entries WHERE id = ?', [id]));
  }));

  app.put('/api/entries/:id', asyncHandler(async (req, res) => {
    const { date, project_id, shift, notes } = req.body || {};
    const existing = store.get('SELECT * FROM entries WHERE id = ?', [req.params.id]);
    if (!existing || existing.deleted_at) return res.status(404).json({ error: 'Entrada não encontrada.' });
    if (date && !isValidDate(date)) {
      return res.status(400).json({ error: 'Data inválida.' });
    }
    if (project_id && !store.get('SELECT id FROM projects WHERE id = ?', [project_id])) {
      return res.status(400).json({ error: 'Obra inválida.' });
    }
    const now = new Date().toISOString();
    store.run(
      `UPDATE entries SET date = COALESCE(?, date), project_id = COALESCE(?, project_id),
       shift = COALESCE(?, shift), notes = COALESCE(?, notes), updated_at = ?,
       revision = revision + 1 WHERE id = ?`,
      [
        date ? String(date) : null,
        project_id ? String(project_id) : null,
        shift !== undefined ? cleanText(shift, 60) : null,
        notes !== undefined ? cleanText(notes, 600) : null,
        now,
        req.params.id
      ]
    );
    store.save();
    res.json(store.get('SELECT * FROM entries WHERE id = ?', [req.params.id]));
  }));

  app.delete('/api/entries/:id', asyncHandler(async (req, res) => {
    const existing = store.get('SELECT * FROM entries WHERE id = ?', [req.params.id]);
    if (!existing || existing.deleted_at) return res.status(404).json({ error: 'Entrada não encontrada.' });
    const now = new Date().toISOString();
    const photos = store.all('SELECT filename FROM photos WHERE entry_id = ?', [req.params.id]);
    store.run('DELETE FROM photos WHERE entry_id = ?', [req.params.id]);
    // Lápide: o registro não volta se uma sincronização atrasada tentar recriá-lo.
    store.run('UPDATE entries SET deleted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?', [
      now, now, req.params.id
    ]);
    for (const photo of photos) {
      try { fs.unlinkSync(path.join(uploadsDir, photo.filename)); } catch (_) {}
    }
    store.save();
    res.json({ ok: true });
  }));

  // ---------- Fotos ----------
  app.get('/api/photos', asyncHandler(async (_req, res) => {
    const rows = store.all(
      `SELECT p.* FROM photos p
       JOIN entries e ON e.id = p.entry_id
       WHERE e.deleted_at IS NULL
       ORDER BY p.created_at ASC`
    );
    res.json(rows.map((photo) => ({ ...photo, url: `/uploads/${photo.filename}` })));
  }));

  app.post('/api/entries/:entryId/photos', upload.single('photo'), asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
    const entry = store.get('SELECT id, deleted_at FROM entries WHERE id = ?', [req.params.entryId]);
    if (!entry || entry.deleted_at) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
      return res.status(404).json({ error: 'Entrada não encontrada.' });
    }

    const clientId = req.body && (req.body.client_photo_id || req.body.client_id)
      ? cleanText(req.body.client_photo_id || req.body.client_id, 100)
      : null;
    if (clientId && !CLIENT_ID_RE.test(clientId)) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
      return res.status(400).json({ error: 'client_photo_id inválido.' });
    }
    if (clientId) {
      const existing = store.get('SELECT * FROM photos WHERE client_id = ?', [clientId]);
      if (existing) {
        try { fs.unlinkSync(req.file.path); } catch (_) {}
        return res.status(200).json({
          ...existing,
          url: `/uploads/${existing.filename}`,
          duplicated: true
        });
      }
    }

    const id = newServerId('photo');
    const now = new Date().toISOString();
    store.run(
      'INSERT INTO photos (id, entry_id, filename, original_name, mime_type, size, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, req.params.entryId, req.file.filename, req.file.originalname, req.file.mimetype, req.file.size, now, clientId]
    );
    store.save();
    res.status(201).json({
      id, entry_id: req.params.entryId, filename: req.file.filename,
      original_name: req.file.originalname, mime_type: req.file.mimetype,
      size: req.file.size, created_at: now, client_id: clientId, url: `/uploads/${req.file.filename}`
    });
  }));

  app.get('/api/entries/:entryId/photos', asyncHandler(async (req, res) => {
    const entry = store.get('SELECT id FROM entries WHERE id = ? AND deleted_at IS NULL', [req.params.entryId]);
    if (!entry) return res.status(404).json({ error: 'Entrada não encontrada.' });
    const rows = store.all('SELECT * FROM photos WHERE entry_id = ? ORDER BY created_at ASC', [req.params.entryId]);
    res.json(rows.map((photo) => ({ ...photo, url: `/uploads/${photo.filename}` })));
  }));

  app.delete('/api/entries/:entryId/photos/:photoId', asyncHandler(async (req, res) => {
    const photo = store.get('SELECT * FROM photos WHERE id = ? AND entry_id = ?', [req.params.photoId, req.params.entryId]);
    if (!photo) return res.status(404).json({ error: 'Foto não encontrada.' });
    try { fs.unlinkSync(path.join(uploadsDir, photo.filename)); } catch (_) {}
    store.run('DELETE FROM photos WHERE id = ?', [req.params.photoId]);
    store.save();
    res.json({ ok: true });
  }));

  // Arquivo estático ausente nunca pode receber o HTML do SPA (evita erro de MIME).
  app.get(/\.(?:js|css|map|json|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot)$/i, (_req, res) => {
    res.status(404).type('text/plain; charset=utf-8').send('Arquivo não encontrado.');
  });

  // Qualquer rota sem extensão (e que não seja API nem uploads) entrega o index.html (SPA)
  app.get(/^\/(?!api\/|uploads\/)[^.]*$/, (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(renderTemplate('index.html'));
  });

  // ---------- Tratamento de erros ----------
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    log.error('Erro na API', { method: req.method, path: req.path, error: error.message });

    if (error instanceof BackupError) {
      const status = error.code === 'NOT_FOUND' ? 404 : error.code === 'INVALID_ID' ? 400 : 400;
      return res.status(status).json({ error: error.message, code: error.code });
    }
    if (error && error.name === 'MulterError') {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais.' : error.message });
    }
    if (error && error.message && /^[A-ZÀ-Ú].*\.$/.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    res.status(500).json({ error: 'Erro interno ao processar a solicitação. Consulte os logs do servidor.' });
  });

  const scheduler = options.scheduler === false
    ? { stop() {}, nextRun: null }
    : startDailyBackupScheduler({
      time: backupTime,
      log,
      run: async () => {
        log.info('Iniciando backup automático agendado');
        await backupService.createBackup('scheduled');
      }
    });

  return {
    app,
    store,
    backupService,
    scheduler,
    config: serverInfo,
    shutdown() {
      scheduler.stop();
      try { store.save(); } catch (_) {}
      try { store.close(); } catch (_) {}
    }
  };
}

async function main() {
  const log = createLogger('AGX');
  try {
    const instance = await createServer({ log });
    const server = instance.app.listen(instance.config.port, '0.0.0.0', () => {
      log.info(`AGX ${instance.config.appVersion} rodando na porta ${instance.config.port}`, {
        schema: instance.config.schemaVersion,
        dataDir: instance.config.dataDir,
        backupDir: instance.config.backupDir
      });
    });

    let closing = false;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      instance.shutdown();
      process.exit(0);
    };
    const shutdown = (signal) => {
      if (closing) return;
      closing = true;
      log.info('Encerrando AGX', { signal });
      // Para de aceitar conexões e só então fecha o banco.
      server.close(finish);
      setTimeout(finish, 5000).unref();
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    server.on('error', (error) => {
      log.error('Erro no servidor HTTP', error.message);
      process.exit(1);
    });
  } catch (error) {
    log.error('Falha ao iniciar o AGX', error.message);
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { createServer };
