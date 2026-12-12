'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { once } = require('node:events');

const { createServer } = require('../server');
const { createStore } = require('../lib/db');
const { loadVersion } = require('../lib/version');

const VERSION = loadVersion();
const silence = { info() {}, warn() {}, error() {}, debug() {} };

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agx-fase1-'));
}

async function startServer(t, options = {}) {
  const root = options.root || tempRoot();
  const dataDir = options.dataDir || path.join(root, 'data');
  const backupDir = options.backupDir || path.join(root, 'backups');
  const instance = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  const server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    instance.shutdown();
    if (!options.keepRoot) fs.rmSync(root, { recursive: true, force: true });
  });

  return { root, dataDir, backupDir, base, instance };
}

async function jsonRequest(base, pathName, options = {}) {
  const response = await fetch(`${base}${pathName}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) }
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

async function seed(base, instance) {
  const project = (await jsonRequest(base, '/api/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'Obra Teste', address: 'Rua 1' })
  })).body;
  const entry = (await jsonRequest(base, '/api/entries', {
    method: 'POST',
    body: JSON.stringify({ date: '2026-12-11', project_id: project.id, shift: 'Manhã', notes: 'Serviço' })
  })).body;
  fs.writeFileSync(path.join(instance.config.dataDir, 'uploads', 'foto-teste.jpg'), Buffer.from('fake-image-bytes'));
  instance.store.run(
    'INSERT INTO photos (id, entry_id, filename, original_name, mime_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['photo-1', entry.id, 'foto-teste.jpg', 'foto-teste.jpg', 'image/jpeg', 16, new Date().toISOString()]
  );
  instance.store.save();
  return { project, entry };
}

function writeFakeScheduledBackup(backupDir, createdAt, kind = 'scheduled') {
  const date = new Date(createdAt);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  const id = `agx-backup-${stamp}-${kind}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
  const dir = path.join(backupDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    format: 'agx-backup-package',
    formatVersion: 1,
    id,
    kind,
    appVersion: VERSION.app,
    schemaVersion: VERSION.schema,
    createdAt: date.toISOString(),
    stats: { projects: 1, entries: 1, photos: 0 },
    files: [{ path: 'agx.db', size: 0, sha256: 'x' }],
    totalSizeBytes: 0
  }));
  return id;
}

test('1. migração aplicada uma única vez e segunda inicialização não reaplica', async (t) => {
  const root = tempRoot();
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const first = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  const applied = first.store.getAppliedMigrations();
  assert.equal(applied.length, VERSION.schema, 'uma migração por versão de esquema');
  assert.equal(applied[applied.length - 1].version, VERSION.schema);
  first.shutdown();

  const second = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  const appliedAgain = second.store.getAppliedMigrations();
  assert.equal(appliedAgain.length, applied.length, 'não deve registrar migração duplicada');
  assert.equal(appliedAgain[appliedAgain.length - 1].applied_at, applied[applied.length - 1].applied_at, 'data de aplicação não muda');
  second.shutdown();
});

test('2. banco em esquema mais novo que o código recusa iniciar', async (t) => {
  const root = tempRoot();
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const store = await createStore({ dataDir, log: silence });
  store.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [999, 'future', new Date().toISOString()]);
  store.save();
  store.close();

  await assert.rejects(
    () => createServer({ dataDir, backupDir, scheduler: false, log: silence }),
    /versão de esquema 999.*conhece até a versão/i
  );

  const reopened = await createStore({ dataDir, log: silence });
  assert.equal(reopened.getSchemaVersion(), 999, 'o banco não pode ter sido alterado');
  reopened.close();
});

test('3. backup gera manifesto, hash e totais incluindo fotos fora do banco', async (t) => {
  const { base, instance, backupDir } = await startServer(t);
  await seed(base, instance);

  const backup = await instance.backupService.createBackup('manual');
  assert.equal(backup.kind, 'manual');
  assert.deepEqual(backup.stats.projects, 1);
  assert.deepEqual(backup.stats.entries, 1);
  assert.deepEqual(backup.stats.photos, 1);

  const dir = path.join(backupDir, backup.id);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.format, 'agx-backup-package');
  assert.equal(manifest.appVersion, VERSION.app);
  assert.equal(manifest.schemaVersion, VERSION.schema);
  assert.equal(manifest.stats.photos, 1);
  assert.ok(manifest.files.some((file) => file.path === 'agx.db'));
  assert.ok(manifest.files.some((file) => file.path === 'uploads/foto-teste.jpg'));

  for (const file of manifest.files) {
    const data = fs.readFileSync(path.join(dir, file.path));
    assert.equal(file.size, data.length);
    assert.equal(file.sha256, crypto.createHash('sha256').update(data).digest('hex'));
  }
});

test('4. restauração válida em banco descartável devolve os dados e cria pré-restauração', async (t) => {
  const { base, instance, backupDir } = await startServer(t);
  const { project } = await seed(base, instance);
  const backup = await instance.backupService.createBackup('manual');

  const extra = await jsonRequest(base, '/api/entries', {
    method: 'POST',
    body: JSON.stringify({ date: '2026-12-12', project_id: project.id, notes: 'Depois do backup' })
  });
  assert.equal(extra.status, 201);
  assert.equal(instance.store.getStats().entries, 2);

  const result = await instance.backupService.restoreFromDir(path.join(backupDir, backup.id), { id: backup.id });
  assert.equal(result.stats.entries, 1);
  assert.equal(result.stats.projects, 1);
  assert.equal(result.stats.photos, 1);
  assert.equal(result.backupCreatedAt, backup.createdAt);
  assert.ok(result.preRestoreBackupId);
  assert.ok(fs.existsSync(path.join(backupDir, result.preRestoreBackupId, 'manifest.json')));
  assert.ok(fs.existsSync(path.join(instance.config.dataDir, 'uploads', 'foto-teste.jpg')));

  const entries = await jsonRequest(base, '/api/entries');
  assert.equal(entries.body.length, 1);
});

test('5. restauração de pacote adulterado é recusada sem tocar nos dados', async (t) => {
  const { base, instance, backupDir } = await startServer(t);
  await seed(base, instance);
  const backup = await instance.backupService.createBackup('manual');

  const tampered = path.join(backupDir, 'agx-backup-20260101-000000-manual-zzzz');
  fs.cpSync(path.join(backupDir, backup.id), tampered, { recursive: true });
  fs.appendFileSync(path.join(tampered, 'agx.db'), Buffer.from('adulterado'));

  const before = instance.store.getStats();
  await assert.rejects(
    () => instance.backupService.restoreFromDir(tampered, { id: 'adulterado' }),
    /adulterado|Hash divergente|Tamanho divergente|integrity/i
  );
  assert.deepEqual(instance.store.getStats(), before, 'dados atuais devem permanecer intactos');

  const invalid = path.join(backupDir, 'agx-backup-20260101-000001-manual-wwww');
  fs.mkdirSync(invalid, { recursive: true });
  await assert.rejects(
    () => instance.backupService.restoreFromDir(invalid, { id: 'sem-manifesto' }),
    /Manifesto ausente/i
  );
  assert.deepEqual(instance.store.getStats(), before);

  await assert.rejects(
    () => instance.backupService.restoreFromUpload(Buffer.from('isto-nao-e-um-zip')),
    /Pacote de backup inválido/i
  );
  assert.deepEqual(instance.store.getStats(), before);
});

test('6. backup pré-migração e pré-restauração são gerados', async (t) => {
  const { base, instance, backupDir } = await startServer(t);
  await seed(base, instance);

  const preMigration = instance.backupService.listBackups().filter((backup) => backup.kind === 'pre-migration');
  assert.equal(preMigration.length, 1, 'primeira inicialização gera backup pré-migração');
  assert.equal(preMigration[0].valid, true, 'backup pré-migração do esquema inicial precisa ser restaurável');

  const backup = await instance.backupService.createBackup('manual');
  await instance.backupService.restoreFromDir(path.join(backupDir, backup.id), { id: backup.id });
  const preRestore = instance.backupService.listBackups().filter((item) => item.kind === 'pre-restore');
  assert.ok(preRestore.length >= 1, 'restauração gera backup pré-restauração');
});

test('7. retenção remove excedentes e preserva manuais/pré-restauração', async (t) => {
  const { backupDir, instance } = await startServer(t);

  const baseDate = Date.UTC(2026, 0, 1, 3, 30, 0);
  const scheduledIds = [];
  for (let day = 0; day < 40; day += 1) {
    scheduledIds.push(writeFakeScheduledBackup(backupDir, baseDate + day * 86400000));
  }
  const manualId = writeFakeScheduledBackup(backupDir, baseDate + 41 * 86400000, 'manual');
  const preRestoreId = writeFakeScheduledBackup(backupDir, baseDate + 42 * 86400000, 'pre-restore');
  const preMigration = instance.backupService.listBackups().find((backup) => backup.kind === 'pre-migration');
  assert.ok(preMigration, 'primeira inicialização deve ter criado backup pré-migração');

  const result = instance.backupService.pruneRetention();
  assert.ok(result.removed.length > 0, 'deve remover excedentes');
  assert.ok(fs.existsSync(path.join(backupDir, manualId)), 'manual nunca é removido pela retenção');
  assert.ok(fs.existsSync(path.join(backupDir, preRestoreId)), 'pré-restauração nunca é removido pela retenção');
  assert.ok(fs.existsSync(path.join(backupDir, preMigration.id)), 'pré-migração nunca é removido pela retenção');
  assert.ok(result.kept <= 7 + 4 + 6, 'mantém no máximo a soma das janelas de retenção');
  assert.equal(result.removed.length, scheduledIds.length - result.kept);
});

test('8. rota de saúde devolve versões do app e do esquema', async (t) => {
  const { base } = await startServer(t);
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const health = await response.json();
  assert.equal(health.status, 'ok');
  assert.equal(health.appVersion, VERSION.app);
  assert.equal(health.schemaVersion, VERSION.schema);
  assert.equal(health.schemaTargetVersion, VERSION.schema);
  assert.equal(typeof health.dbSizeBytes, 'number');
  assert.equal(typeof health.stats.projects, 'number');
});

test('9. banco legado sem tabela de controle é migrado preservando os dados', async (t) => {
  const root = tempRoot();
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const legacy = await createStore({ dataDir, log: silence });
  const now = new Date().toISOString();
  legacy.run('INSERT INTO projects (id, name, address, color, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    'proj-legado', 'Obra Antiga', 'Rua Antiga', '#4f8cff', '', now, now
  ]);
  legacy.run('INSERT INTO entries (id, date, project_id, shift, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    'ent-legado', '2026-12-01', 'proj-legado', 'Tarde', 'Dado antigo', now, now
  ]);
  legacy.run('DROP TABLE schema_migrations');
  legacy.save();
  legacy.close();

  const instance = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  t.after(() => instance.shutdown());
  assert.equal(instance.store.getSchemaVersion(), VERSION.schema);
  assert.equal(instance.store.getStats().projects, 1);
  assert.equal(instance.store.getStats().entries, 1);

  const preMigration = instance.backupService.listBackups().filter((backup) => backup.kind === 'pre-migration');
  assert.equal(preMigration.length, 1);
  assert.equal(preMigration[0].stats.entries, 1, 'backup pré-migração contém os dados legados');
});

test('extra. index.html e sw.js recebem a versão e não expõem arquivos internos', async (t) => {
  const { base } = await startServer(t);

  const html = await fetch(`${base}/`).then((response) => response.text());
  assert.ok(!html.includes('__AGX_VERSION__'));
  assert.ok(html.includes(`content="${VERSION.app}"`));

  const sw = await fetch(`${base}/sw.js`).then((response) => response.text());
  assert.ok(sw.includes(`const AGX_VERSION = '${VERSION.app}'`));
  assert.ok(sw.includes('const CACHE_NAME = `agx-${AGX_VERSION}`'));

  const internal = await fetch(`${base}/server.js`);
  assert.notEqual(internal.status, 200, 'server.js não deve ser público');
});
