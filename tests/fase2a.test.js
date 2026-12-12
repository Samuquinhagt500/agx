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
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agx-fase2a-'));
}

async function startServer(t) {
  const root = tempRoot();
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  const instance = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  const server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    instance.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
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

async function createProject(base, name = 'Obra Offline') {
  const response = await jsonRequest(base, '/api/projects', {
    method: 'POST',
    body: JSON.stringify({ name })
  });
  assert.equal(response.status, 201);
  return response.body;
}

async function sync(base, operations) {
  const response = await jsonRequest(base, '/api/sync', {
    method: 'POST',
    body: JSON.stringify({ operations })
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

function createOperation(clientId, projectId, overrides = {}) {
  return {
    op_id: crypto.randomUUID(),
    type: 'create',
    client_id: clientId,
    data: {
      date: '2026-12-11',
      project_id: projectId,
      shift: 'Manhã',
      notes: 'Serviço offline',
      ...overrides
    }
  };
}

test('2A.1 migração cria colunas e preserva lançamentos antigos', async (t) => {
  const root = tempRoot();
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const legacy = await createStore({ dataDir, log: silence });
  const now = new Date().toISOString();
  legacy.run('INSERT INTO projects (id, name, address, color, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    'proj-legado', 'Obra Antiga', '', '#4f8cff', '', now, now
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
  const row = instance.store.get('SELECT * FROM entries WHERE id = ?', ['ent-legado']);
  assert.equal(row.client_id, 'ent-legado', 'lançamento antigo recebe identidade estável');
  assert.equal(Number(row.revision), 1);
  assert.equal(row.deleted_at, null);
  assert.equal(instance.store.getStats().entries, 1);
});

test('2A.2 criação é idempotente por client_id e por op_id', async (t) => {
  const { base, instance } = await startServer(t);
  const project = await createProject(base);
  const clientId = crypto.randomUUID();
  const operation = createOperation(clientId, project.id);

  const first = await sync(base, [operation]);
  assert.equal(first.results[0].status, 'accepted');
  assert.equal(first.results[0].entry.client_id, clientId);
  assert.equal(Number(first.results[0].entry.revision), 1);
  assert.equal(instance.store.getStats().entries, 1);

  // Mesmo op_id: resposta perdida e reenviada.
  const replay = await sync(base, [operation]);
  assert.equal(replay.results[0].status, 'duplicated');
  assert.equal(replay.results[0].replayed, true);
  assert.equal(instance.store.getStats().entries, 1);

  // Novo op_id, mesmo client_id: nunca duplica o lançamento.
  const duplicate = await sync(base, [{ ...operation, op_id: crypto.randomUUID() }]);
  assert.equal(duplicate.results[0].status, 'duplicated');
  assert.equal(instance.store.getStats().entries, 1);
  assert.equal(duplicate.results[0].entry.id, first.results[0].entry.id);
});

test('2A.3 conflito de revisão é detectado sem sobrescrever o servidor', async (t) => {
  const { base, instance } = await startServer(t);
  const project = await createProject(base);
  const clientId = crypto.randomUUID();
  const created = await sync(base, [createOperation(clientId, project.id)]);
  const serverEntry = created.results[0].entry;

  const firstUpdate = {
    op_id: crypto.randomUUID(),
    type: 'update',
    client_id: clientId,
    base_revision: Number(serverEntry.revision),
    data: { date: '2026-12-11', project_id: project.id, shift: 'Tarde', notes: 'Versão do servidor' }
  };
  const accepted = await sync(base, [firstUpdate]);
  assert.equal(accepted.results[0].status, 'accepted');
  assert.equal(Number(accepted.results[0].entry.revision), 2);
  assert.equal(accepted.results[0].entry.notes, 'Versão do servidor');

  // Edição offline baseada na revisão 1, já desatualizada.
  const staleUpdate = {
    op_id: crypto.randomUUID(),
    type: 'update',
    client_id: clientId,
    base_revision: 1,
    data: { date: '2026-12-11', project_id: project.id, shift: 'Noite', notes: 'Versão do aparelho' }
  };
  const conflict = await sync(base, [staleUpdate]);
  assert.equal(conflict.results[0].status, 'conflict');
  assert.equal(conflict.results[0].code, 'REVISION_MISMATCH');
  assert.equal(conflict.results[0].entry.notes, 'Versão do servidor');
  assert.equal(Number(conflict.results[0].entry.revision), 2);

  const stored = instance.store.get('SELECT * FROM entries WHERE client_id = ?', [clientId]);
  assert.equal(stored.notes, 'Versão do servidor', 'nada é sobrescrito em silêncio');
  assert.equal(Number(stored.revision), 2);
});

test('2A.4 exclusão vira lápide e não ressuscita com sincronização atrasada', async (t) => {
  const { base, instance } = await startServer(t);
  const project = await createProject(base);
  const clientId = crypto.randomUUID();
  const create = createOperation(clientId, project.id);
  const created = await sync(base, [create]);
  assert.equal(created.results[0].status, 'accepted');

  const deleteOp = {
    op_id: crypto.randomUUID(),
    type: 'delete',
    client_id: clientId
  };
  const deleted = await sync(base, [deleteOp]);
  assert.equal(deleted.results[0].status, 'accepted');
  assert.equal(deleted.results[0].deleted, true);

  const list = await jsonRequest(base, '/api/entries');
  assert.equal(list.body.length, 0, 'lançamento excluído não aparece');

  const tombstone = instance.store.get('SELECT * FROM entries WHERE client_id = ?', [clientId]);
  assert.ok(tombstone.deleted_at, 'registro de exclusão permanece no banco');

  // Recriação atrasada com o mesmo client_id é recusada.
  const recreate = await sync(base, [{ ...create, op_id: crypto.randomUUID() }]);
  assert.equal(recreate.results[0].status, 'conflict');
  assert.equal(recreate.results[0].code, 'DELETED');
  assert.equal(instance.store.getStats().entries, 0, 'não ressuscita');

  // Reenvio da exclusão é idempotente.
  const replayDelete = await sync(base, [deleteOp]);
  assert.equal(replayDelete.results[0].status, 'duplicated');
});

test('2A.5 foto offline tem idempotência por client_photo_id', async (t) => {
  const { base } = await startServer(t);
  const project = await createProject(base);
  const clientId = crypto.randomUUID();
  const created = await sync(base, [createOperation(clientId, project.id)]);
  const entryId = created.results[0].entry.id;
  const photoClientId = crypto.randomUUID();

  async function uploadPhoto() {
    const form = new FormData();
    form.append('photo', new Blob([Buffer.from('fake-image-bytes')], { type: 'image/jpeg' }), 'foto.jpg');
    form.append('client_photo_id', photoClientId);
    const response = await fetch(`${base}/api/entries/${entryId}/photos`, { method: 'POST', body: form });
    const body = await response.json();
    return { status: response.status, body };
  }

  const first = await uploadPhoto();
  assert.equal(first.status, 201);
  assert.equal(first.body.client_id, photoClientId);

  const second = await uploadPhoto();
  assert.equal(second.status, 200);
  assert.equal(second.body.duplicated, true);
  assert.equal(second.body.id, first.body.id);

  const photos = await jsonRequest(base, '/api/photos');
  assert.equal(photos.body.length, 1, 'reenvio não cria foto duplicada');
  assert.equal(photos.body[0].entry_id, entryId);
});

test('2A.6 endpoint de sincronização valida operações sem derrubar o lote', async (t) => {
  const { base } = await startServer(t);
  const project = await createProject(base);
  const clientId = crypto.randomUUID();

  const result = await sync(base, [
    {
      op_id: crypto.randomUUID(),
      type: 'create',
      client_id: clientId,
      data: { date: 'data-errada', project_id: project.id, notes: 'x' }
    },
    createOperation(crypto.randomUUID(), project.id)
  ]);

  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].status, 'error');
  assert.equal(result.results[0].code, 'INVALID_DATE');
  assert.equal(result.results[1].status, 'accepted');
});

test('2A.7 offline.js � servido como JavaScript e assets ausentes d�o 404 real', async (t) => {
  const { base } = await startServer(t);

  const offlineResponse = await fetch(`${base}/offline.js`);
  assert.equal(offlineResponse.status, 200, 'offline.js precisa ser p�blico');
  assert.match(offlineResponse.headers.get('content-type') || '', /javascript/i);
  assert.match(await offlineResponse.text(), /AGXOffline/);

  const missingJs = await fetch(`${base}/arquivo-que-nao-existe.js`);
  assert.equal(missingJs.status, 404);
  assert.doesNotMatch(missingJs.headers.get('content-type') || '', /html/i, '404 de .js n�o pode devolver HTML');
  assert.match(missingJs.headers.get('content-type') || '', /text\/plain/i);

  const missingCss = await fetch(`${base}/arquivo-que-nao-existe.css`);
  assert.equal(missingCss.status, 404);
  assert.doesNotMatch(missingCss.headers.get('content-type') || '', /html/i);

  // Todo script referenciado pelo index precisa existir e ter MIME de JavaScript.
  const indexResponse = await fetch(`${base}/`);
  assert.equal(indexResponse.status, 200);
  const html = await indexResponse.text();
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(scripts.includes('offline.js'), 'index.html deve carregar offline.js');
  for (const script of scripts) {
    const response = await fetch(`${base}/${script}`);
    assert.equal(response.status, 200, `script ausente: ${script}`);
    assert.match(response.headers.get('content-type') || '', /javascript/i, `MIME inv�lido: ${script}`);
    await response.arrayBuffer();
  }
});
