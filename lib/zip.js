'use strict';

const zlib = require('zlib');

/**
 * ZIP mínimo (sem dependências): escrita com deflate e leitura de arquivos
 * gerados por este app (também aceita ZIPs comuns sem zip64/criptografia).
 * Usado para baixar/restaurar pacotes de backup.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: day };
}

/** entries: [{ name: 'caminho/arquivo', data: Buffer|string }] */
function createZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime();

  entries.forEach((entry) => {
    const name = String(entry.name).replace(/\\/g, '/');
    if (!name || name.startsWith('/') || name.split('/').includes('..')) {
      throw new Error(`Nome de arquivo inválido no ZIP: ${name}`);
    }
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const nameBuffer = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nomes em UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, nameBuffer, payload);

    const centralEntry = Buffer.alloc(46);
    centralEntry.writeUInt32LE(0x02014b50, 0);
    centralEntry.writeUInt16LE(20, 4);
    centralEntry.writeUInt16LE(20, 6);
    centralEntry.writeUInt16LE(0x0800, 8);
    centralEntry.writeUInt16LE(method, 10);
    centralEntry.writeUInt16LE(time, 12);
    centralEntry.writeUInt16LE(date, 14);
    centralEntry.writeUInt32LE(checksum, 16);
    centralEntry.writeUInt32LE(payload.length, 20);
    centralEntry.writeUInt32LE(raw.length, 24);
    centralEntry.writeUInt16LE(nameBuffer.length, 28);
    centralEntry.writeUInt16LE(0, 30);
    centralEntry.writeUInt16LE(0, 32);
    centralEntry.writeUInt16LE(0, 34);
    centralEntry.writeUInt16LE(0, 36);
    centralEntry.writeUInt32LE(0, 38);
    centralEntry.writeUInt32LE(offset, 42);
    central.push(centralEntry, nameBuffer);

    offset += local.length + nameBuffer.length + payload.length;
  });

  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuffer, end]);
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minimum; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/** Extrai o ZIP em um Map nome -> Buffer, validando caminhos e tamanhos. */
function extractZip(buffer, { maxTotalBytes = 2 * 1024 * 1024 * 1024 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('Arquivo ZIP inválido ou vazio.');
  }
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd < 0) throw new Error('Arquivo ZIP inválido: diretório central não encontrado.');

  const total = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (total === 0) throw new Error('Arquivo ZIP vazio.');
  if (centralOffset >= buffer.length) throw new Error('Arquivo ZIP corrompido.');

  const files = new Map();
  let pointer = centralOffset;
  let totalBytes = 0;

  for (let index = 0; index < total; index += 1) {
    if (pointer + 46 > buffer.length || buffer.readUInt32LE(pointer) !== 0x02014b50) {
      throw new Error('Arquivo ZIP corrompido: cabeçalho central inválido.');
    }
    const method = buffer.readUInt16LE(pointer + 10);
    const checksum = buffer.readUInt32LE(pointer + 16);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const uncompressedSize = buffer.readUInt32LE(pointer + 24);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer.slice(pointer + 46, pointer + 46 + nameLength).toString('utf8');

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new Error('ZIP zip64 não é suportado. Gere o backup novamente pelo AGX.');
    }
    if (uncompressedSize > 512 * 1024 * 1024) {
      throw new Error(`Arquivo grande demais dentro do ZIP: ${name}`);
    }
    totalBytes += uncompressedSize;
    if (totalBytes > maxTotalBytes) {
      throw new Error('Conteúdo do ZIP excede o limite de segurança.');
    }

    const safeName = String(name).replace(/\\/g, '/');
    if (safeName.startsWith('/') || /^[a-zA-Z]:/.test(safeName) || safeName.split('/').includes('..')) {
      throw new Error(`Caminho inseguro no ZIP: ${name}`);
    }

    if (!safeName.endsWith('/')) {
      if (pointer + 46 + nameLength + extraLength + commentLength > buffer.length) {
        throw new Error('Arquivo ZIP corrompido.');
      }
      if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
        throw new Error(`Arquivo ZIP corrompido em ${name}.`);
      }
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > buffer.length) throw new Error(`Arquivo ZIP truncado em ${name}.`);

      const payload = buffer.slice(dataStart, dataEnd);
      let data;
      if (method === 0) data = payload;
      else if (method === 8) data = zlib.inflateRawSync(payload);
      else throw new Error(`Método de compressão não suportado (${method}) em ${name}.`);

      if (data.length !== uncompressedSize) throw new Error(`Tamanho inconsistente em ${name}.`);
      if (crc32(data) !== checksum) throw new Error(`Checksum inválido em ${name}. O arquivo pode estar corrompido.`);
      files.set(safeName, data);
    }

    pointer += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

module.exports = { createZip, extractZip, crc32 };
