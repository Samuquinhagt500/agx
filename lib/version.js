'use strict';

const fs = require('fs');
const path = require('path');

const VERSION_FILE = path.join(__dirname, '..', 'version.json');

/**
 * Fonte única da versão do aplicativo e do esquema.
 * O servidor e o frontend (via /version.json) leem este mesmo arquivo.
 */
function loadVersion() {
  const raw = fs.readFileSync(VERSION_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  const app = String(parsed.app || '').trim();
  const schema = Number(parsed.schema);

  if (!/^\d+\.\d+\.\d+$/.test(app)) {
    throw new Error(`version.json inválido: "app" deve ser semver (ex.: 1.1.0). Recebido: ${parsed.app}`);
  }
  if (!Number.isInteger(schema) || schema < 1) {
    throw new Error(`version.json inválido: "schema" deve ser inteiro >= 1. Recebido: ${parsed.schema}`);
  }

  return { app, schema, name: String(parsed.name || 'AGX') };
}

/** Compara duas versões semver simples. Retorna -1, 0 ou 1. */
function compareVersions(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

module.exports = { VERSION_FILE, loadVersion, compareVersions };
