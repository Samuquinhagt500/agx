'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { once } = require('node:events');

const { createServer } = require('../server');
const { loadVersion } = require('../lib/version');

const VERSION = loadVersion();
const silence = { info() {}, warn() {}, error() {}, debug() {} };

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agx-fase2b-'));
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
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function createProject(base, name = 'Obra Modelos') {
  const response = await jsonRequest(base, '/api/projects', {
    method: 'POST',
    body: JSON.stringify({ name })
  });
  assert.equal(response.status, 201);
  return response.body;
}

test('2B.1 migração 3 cria a tabela de modelos de serviço', async (t) => {
  const { instance } = await startServer(t);
  assert.equal(instance.store.getSchemaVersion(), VERSION.schema);
  const columns = instance.store.all('PRAGMA table_info(service_templates)').map((column) => column.name);
  assert.deepEqual(
    columns.sort(),
    ['client_id', 'created_at', 'id', 'name', 'notes', 'project_id', 'shift', 'updated_at'].sort()
  );
});

test('2B.2 modelo é criado, listado e reaplicado sem duplicar por client_id', async (t) => {
  const { base, instance } = await startServer(t);
  const project = await createProject(base);
  const clientId = crypto.randomUUID();
  const payload = {
    client_id: clientId,
    name: 'Quadro de distribuição',
    project_id: project.id,
    shift: 'Manhã — 08:00 às 12:00',
    notes: 'Troca do quadro e testes de circuito'
  };

  const created = await jsonRequest(base, '/api/templates', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.client_id, clientId);
  assert.equal(created.body.project_id, project.id);

  const replay = await jsonRequest(base, '/api/templates', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.id, created.body.id, 'mesmo client_id devolve o mesmo modelo');

  const list = await jsonRequest(base, '/api/templates');
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].notes, payload.notes);

  const updated = await jsonRequest(base, `/api/templates/${created.body.id}`, {
    method: 'PUT',
    body: JSON.stringify({ name: 'Quadro atualizado', notes: 'Nova descrição' })
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.name, 'Quadro atualizado');

  const removed = await jsonRequest(base, `/api/templates/${created.body.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  const empty = await jsonRequest(base, '/api/templates');
  assert.equal(empty.body.length, 0);
  assert.equal(instance.store.getStats().entries, 0);
});

test('2B.3 modelo inválido é recusado sem derrubar o servidor', async (t) => {
  const { base } = await startServer(t);
  const invalidProject = await jsonRequest(base, '/api/templates', {
    method: 'POST',
    body: JSON.stringify({ name: 'X', project_id: 'obra-inexistente', shift: 'Manhã' })
  });
  assert.equal(invalidProject.status, 400);
  assert.match(invalidProject.body.error, /Obra inválida/);

  const empty = await jsonRequest(base, '/api/templates', {
    method: 'POST',
    body: JSON.stringify({ client_id: crypto.randomUUID() })
  });
  assert.equal(empty.status, 400);

  const health = await jsonRequest(base, '/api/health');
  assert.equal(health.status, 200);
});

test('2B.4 modelos persistem após reiniciar o servidor', async (t) => {
  const root = tempRoot();
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const first = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  const now = new Date().toISOString();
  first.store.run(
    `INSERT INTO service_templates (id, client_id, name, project_id, shift, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['tpl-teste', crypto.randomUUID(), 'Modelo persistente', null, 'Tarde', 'Teste', now, now]
  );
  first.store.save();
  first.shutdown();

  const second = await createServer({ dataDir, backupDir, scheduler: false, log: silence });
  t.after(() => second.shutdown());
  const row = second.store.get('SELECT * FROM service_templates WHERE id = ?', ['tpl-teste']);
  assert.equal(row.name, 'Modelo persistente');
  assert.equal(row.shift, 'Tarde');
});
