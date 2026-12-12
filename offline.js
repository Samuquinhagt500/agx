/**
 * AGX - Fila offline e cópia local (Fase 2A).
 * IndexedDB guarda operações, fotos e a última cópia de obras/lançamentos.
 * Nada aqui é enviado ao servidor sem confirmação individual.
 */
(function (global) {
  "use strict";

  const DB_NAME = "agx-offline";
  const DB_VERSION = 1;
  const STORE_CACHE = "cache";
  const STORE_OPS = "ops";
  const STORE_PHOTOS = "photos";
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
  const CACHE_KEYS = ["projects", "entries", "photos", "templates", "meta"];

  let dbPromise = null;
  let initPromise = null;

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (global.crypto && typeof global.crypto.getRandomValues === "function") {
      global.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Falha no banco local do AGX."));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("A transação local do AGX falhou."));
      transaction.onabort = () => reject(transaction.error || new Error("A transação local do AGX foi cancelada."));
    });
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("Este navegador não oferece IndexedDB. O modo offline não está disponível."));
        return;
      }
      const request = global.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_CACHE)) {
          db.createObjectStore(STORE_CACHE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_OPS)) {
          const ops = db.createObjectStore(STORE_OPS, { keyPath: "op_id" });
          ops.createIndex("status", "status", { unique: false });
          ops.createIndex("client_id", "client_id", { unique: false });
          ops.createIndex("created_at", "created_at", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
          const photos = db.createObjectStore(STORE_PHOTOS, { keyPath: "photo_id" });
          photos.createIndex("entry_client_id", "entry_client_id", { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
          initPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error("Não foi possível abrir o armazenamento offline do AGX."));
      };
      request.onblocked = () => {
        reject(new Error("Feche outras abas do AGX para atualizar o armazenamento offline."));
      };
    });
    return dbPromise;
  }

  async function init() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      const db = await openDb();
      const tx = db.transaction(STORE_CACHE, "readonly");
      const existing = await requestToPromise(tx.objectStore(STORE_CACHE).get("meta"));
      if (!existing || !existing.value || !existing.value.deviceId) {
        const value = { deviceId: uuid(), createdAt: new Date().toISOString() };
        const write = db.transaction(STORE_CACHE, "readwrite");
        write.objectStore(STORE_CACHE).put({ key: "meta", value });
        await transactionDone(write);
      }
      return true;
    })();
    return initPromise;
  }

  async function getCache(key, fallback) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_CACHE, "readonly");
    const row = await requestToPromise(tx.objectStore(STORE_CACHE).get(key));
    return row && row.value !== undefined ? row.value : fallback;
  }

  async function setCache(key, value) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_CACHE, "readwrite");
    tx.objectStore(STORE_CACHE).put({ key, value });
    await transactionDone(tx);
    return value;
  }

  async function getMeta() {
    return (await getCache("meta", {})) || {};
  }

  async function patchMeta(patch) {
    const meta = { ...(await getMeta()), ...patch };
    await setCache("meta", meta);
    return meta;
  }

  async function saveServerCopy({ projects, entries, photos, templates }) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_CACHE, "readwrite");
    const store = tx.objectStore(STORE_CACHE);
    if (Array.isArray(projects)) store.put({ key: "projects", value: projects });
    if (Array.isArray(entries)) store.put({ key: "entries", value: entries });
    if (Array.isArray(photos)) store.put({ key: "photos", value: photos });
    if (Array.isArray(templates)) store.put({ key: "templates", value: templates });
    await transactionDone(tx);
    await patchMeta({ lastCacheAt: new Date().toISOString() });
  }

  async function getCachedData() {
    const [projects, entries, photos, templates, meta] = await Promise.all([
      getCache("projects", []),
      getCache("entries", []),
      getCache("photos", []),
      getCache("templates", []),
      getMeta()
    ]);
    return {
      projects: Array.isArray(projects) ? projects : [],
      entries: Array.isArray(entries) ? entries : [],
      photos: Array.isArray(photos) ? photos : [],
      templates: Array.isArray(templates) ? templates : [],
      meta
    };
  }

  async function listOps() {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_OPS, "readonly");
    const rows = await requestToPromise(tx.objectStore(STORE_OPS).getAll());
    return (rows || []).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  }

  async function getOp(opId) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_OPS, "readonly");
    return requestToPromise(tx.objectStore(STORE_OPS).get(opId));
  }

  async function putOp(op) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_OPS, "readwrite");
    tx.objectStore(STORE_OPS).put(op);
    await transactionDone(tx);
    return op;
  }

  async function deleteOp(opId) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_OPS, "readwrite");
    tx.objectStore(STORE_OPS).delete(opId);
    await transactionDone(tx);
  }

  async function getPhoto(photoId) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_PHOTOS, "readonly");
    return requestToPromise(tx.objectStore(STORE_PHOTOS).get(photoId));
  }

  async function listPhotosForEntry(entryClientId) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_PHOTOS, "readonly");
    const rows = await requestToPromise(
      tx.objectStore(STORE_PHOTOS).index("entry_client_id").getAll(entryClientId)
    );
    return rows || [];
  }

  async function deletePhotoRecord(photoId) {
    await init();
    const db = await openDb();
    const tx = db.transaction(STORE_PHOTOS, "readwrite");
    tx.objectStore(STORE_PHOTOS).delete(photoId);
    await transactionDone(tx);
  }

  async function removePhotoOp(photoId) {
    const ops = await listOps();
    const related = ops.filter((op) => op.type === "photo" && op.photo_id === photoId);
    for (const op of related) await deleteOp(op.op_id);
    await deletePhotoRecord(photoId);
  }

  async function removePhotosForEntry(entryClientId) {
    const photos = await listPhotosForEntry(entryClientId);
    for (const photo of photos) await removePhotoOp(photo.photo_id);
    const ops = await listOps();
    const photoOps = ops.filter((op) => op.type === "photo" && op.client_id === entryClientId);
    for (const op of photoOps) await deleteOp(op.op_id);
  }

  function entryData(data) {
    return {
      date: String(data.date || ""),
      project_id: String(data.projectId || data.project_id || ""),
      shift: String(data.shift || "").trim().slice(0, 60),
      notes: String(data.notes || "").trim().slice(0, 600)
    };
  }

  async function queueCreate(entry) {
    const now = new Date().toISOString();
    const ops = await listOps();
    const existing = ops.find((op) => op.type === "create" && op.client_id === entry.clientId);
    const resetIdentity = existing && ["conflict", "error"].includes(existing.status);
    const op = existing ? { ...existing } : {
      op_id: uuid(),
      type: "create",
      client_id: entry.clientId,
      created_at: now
    };
    if (resetIdentity) op.op_id = uuid();
    op.data = entryData(entry);
    op.updated_at = now;
    op.status = "pending";
    op.attempts = existing ? Number(existing.attempts) || 0 : 0;
    op.last_error = null;
    op.conflict = null;
    if (existing && existing.op_id !== op.op_id) await deleteOp(existing.op_id);
    await putOp(op);
    return op;
  }

  async function queueUpdate(entry, data) {
    const now = new Date().toISOString();
    const ops = await listOps();
    const createOp = ops.find((op) => op.type === "create" && op.client_id === entry.clientId);
    if (createOp) {
      const resetIdentity = ["conflict", "error"].includes(createOp.status);
      const op = { ...createOp };
      if (resetIdentity) op.op_id = uuid();
      op.data = entryData(data);
      op.updated_at = now;
      op.status = "pending";
      op.last_error = null;
      op.conflict = null;
      if (op.op_id !== createOp.op_id) await deleteOp(createOp.op_id);
      await putOp(op);
      return op;
    }

    const existing = ops.find((op) => op.type === "update" && op.client_id === entry.clientId);
    const resetIdentity = existing && ["conflict", "error"].includes(existing.status);
    const op = existing ? { ...existing } : {
      op_id: uuid(),
      type: "update",
      client_id: entry.clientId,
      created_at: now
    };
    if (resetIdentity) op.op_id = uuid();
    op.entry_id = entry.id;
    op.base_revision = Number(entry.revision) || 1;
    op.data = entryData(data);
    op.updated_at = now;
    op.status = "pending";
    op.attempts = resetIdentity ? 0 : existing ? Number(existing.attempts) || 0 : 0;
    op.last_error = null;
    op.conflict = null;
    if (existing && existing.op_id !== op.op_id) await deleteOp(existing.op_id);
    await putOp(op);
    return op;
  }

  async function queueDelete(entry) {
    const ops = await listOps();
    const createOp = ops.find((op) => op.type === "create" && op.client_id === entry.clientId);
    if (createOp && !Number(createOp.attempts) && createOp.status === "pending") {
      // Nunca chegou ao servidor: basta apagar da fila e as fotos locais.
      await deleteOp(createOp.op_id);
      await removePhotosForEntry(entry.clientId);
      const updates = ops.filter((op) => op.type === "update" && op.client_id === entry.clientId);
      for (const op of updates) await deleteOp(op.op_id);
      return { localOnly: true };
    }

    const pending = ops.filter(
      (op) => op.client_id === entry.clientId && ["create", "update", "photo"].includes(op.type)
    );
    for (const op of pending) {
      if (op.type === "photo" && op.photo_id) await deletePhotoRecord(op.photo_id);
      await deleteOp(op.op_id);
    }

    const now = new Date().toISOString();
    const op = {
      op_id: uuid(),
      type: "delete",
      client_id: entry.clientId,
      entry_id: entry.id,
      base_revision: Number(entry.revision) || 1,
      created_at: now,
      updated_at: now,
      status: "pending",
      attempts: 0,
      last_error: null
    };
    await putOp(op);
    return op;
  }

  async function queuePhoto(entryClientId, photo) {
    if (!photo || !photo.blob) throw new Error("A foto não foi carregada corretamente.");
    if (photo.blob.size > MAX_PHOTO_BYTES) {
      const mb = (MAX_PHOTO_BYTES / (1024 * 1024)).toFixed(0);
      throw new Error(`A foto “${photo.name || "foto"}” tem mais de ${mb} MB. Escolha uma imagem menor.`);
    }

    const now = new Date().toISOString();
    const photoId = uuid();
    const record = {
      photo_id: photoId,
      entry_client_id: entryClientId,
      blob: photo.blob,
      name: String(photo.name || "foto.jpg"),
      type: photo.blob.type || "image/jpeg",
      size: photo.blob.size || 0,
      created_at: now
    };
    const op = {
      op_id: uuid(),
      type: "photo",
      client_id: entryClientId,
      photo_id: photoId,
      created_at: now,
      updated_at: now,
      status: "pending",
      attempts: 0,
      last_error: null
    };

    try {
      const db = await openDb();
      const tx = db.transaction([STORE_PHOTOS, STORE_OPS], "readwrite");
      tx.objectStore(STORE_PHOTOS).put(record);
      tx.objectStore(STORE_OPS).put(op);
      await transactionDone(tx);
    } catch (error) {
      if (error && (error.name === "QuotaExceededError" || /quota/i.test(error.message || ""))) {
        throw new Error("Sem espaço no aparelho para guardar a foto. Libere espaço ou envie a foto com internet.");
      }
      throw new Error(`Não foi possível guardar a foto no aparelho: ${error.message}`);
    }
    return { ...op, record };
  }

  async function countPending() {
    const ops = await listOps();
    return {
      total: ops.length,
      conflicts: ops.filter((op) => op.status === "conflict").length,
      errors: ops.filter((op) => op.status === "error").length,
      photos: ops.filter((op) => op.type === "photo").length
    };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error("Não foi possível ler a foto local."));
      reader.onload = () => resolve(String(reader.result || ""));
      reader.readAsDataURL(blob);
    });
  }

  async function exportPending() {
    const ops = await listOps();
    const photos = [];
    for (const op of ops.filter((item) => item.type === "photo" && item.photo_id)) {
      const record = await getPhoto(op.photo_id);
      if (!record) continue;
      photos.push({
        photo_id: record.photo_id,
        entry_client_id: record.entry_client_id,
        name: record.name,
        type: record.type,
        size: record.size,
        created_at: record.created_at,
        data: await blobToBase64(record.blob)
      });
    }
    return {
      app: "AGX",
      format: "agx-pending-export",
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      deviceId: (await getMeta()).deviceId || null,
      operations: ops,
      photos
    };
  }

  async function clearAll() {
    await init();
    const db = await openDb();
    const tx = db.transaction([STORE_CACHE, STORE_OPS, STORE_PHOTOS], "readwrite");
    tx.objectStore(STORE_CACHE).clear();
    tx.objectStore(STORE_OPS).clear();
    tx.objectStore(STORE_PHOTOS).clear();
    await transactionDone(tx);
    initPromise = null;
    await init();
  }

  global.AGXOffline = {
    MAX_PHOTO_BYTES,
    CACHE_KEYS,
    init,
    uuid,
    getMeta,
    patchMeta,
    getCache,
    setCache,
    saveServerCopy,
    getCachedData,
    listOps,
    getOp,
    putOp,
    deleteOp,
    getPhoto,
    listPhotosForEntry,
    deletePhotoRecord,
    removePhotoOp,
    removePhotosForEntry,
    queueCreate,
    queueUpdate,
    queueDelete,
    queuePhoto,
    countPending,
    exportPending,
    clearAll
  };
})(window);
