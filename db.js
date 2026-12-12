/* global indexedDB */
(function (global) {
  "use strict";

  const DB_NAME = "agx-escala-db";
  const DB_VERSION = 1;
  const STORE_PROJECTS = "projects";
  const STORE_ENTRIES = "entries";
  const STORE_PHOTOS = "photos";

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Falha na operação do banco de dados."));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("A transação do banco de dados foi interrompida."));
      transaction.onabort = () => reject(transaction.error || new Error("A transação do banco de dados foi cancelada."));
    });
  }

  function createId(prefix) {
    const random = global.crypto && typeof global.crypto.randomUUID === "function"
      ? global.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    return `${prefix}-${random}`;
  }

  function clonePlainObject(value) {
    return JSON.parse(JSON.stringify(value));
  }

  class AGXDatabase {
    constructor() {
      this.db = null;
      this.initPromise = null;
    }

    init() {
      if (this.db) return Promise.resolve(this);
      if (this.initPromise) return this.initPromise;

      this.initPromise = new Promise((resolve, reject) => {
        if (!global.indexedDB) {
          reject(new Error("Este navegador não oferece suporte ao IndexedDB. Use um navegador atualizado."));
          return;
        }

        const request = global.indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
          const database = request.result;

          if (!database.objectStoreNames.contains(STORE_PROJECTS)) {
            const store = database.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
            store.createIndex("name", "name", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
          }

          if (!database.objectStoreNames.contains(STORE_ENTRIES)) {
            const store = database.createObjectStore(STORE_ENTRIES, { keyPath: "id" });
            store.createIndex("date", "date", { unique: false });
            store.createIndex("projectId", "projectId", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
          }

          if (!database.objectStoreNames.contains(STORE_PHOTOS)) {
            const store = database.createObjectStore(STORE_PHOTOS, { keyPath: "id" });
            store.createIndex("entryId", "entryId", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
          }

          if (event.oldVersion > 0 && event.oldVersion < 1) {
            // Reserved for future migrations.
          }
        };

        request.onsuccess = () => {
          this.db = request.result;
          this.db.onversionchange = () => {
            this.db.close();
            this.db = null;
            this.initPromise = null;
          };
          resolve(this);
        };

        request.onerror = () => {
          this.initPromise = null;
          reject(request.error || new Error("Não foi possível abrir o banco de dados local do AGX."));
        };

        request.onblocked = () => {
          this.initPromise = null;
          reject(new Error("Feche outras abas do AGX para concluir a atualização do banco de dados."));
        };
      });

      return this.initPromise;
    }

    async listProjects() {
      await this.init();
      const transaction = this.db.transaction(STORE_PROJECTS, "readonly");
      const projects = await requestToPromise(transaction.objectStore(STORE_PROJECTS).getAll());
      return projects.sort((a, b) => String(a.name).localeCompare(String(b.name), "pt-BR"));
    }

    async getProject(id) {
      await this.init();
      const transaction = this.db.transaction(STORE_PROJECTS, "readonly");
      return requestToPromise(transaction.objectStore(STORE_PROJECTS).get(id));
    }

    async saveProject(project) {
      await this.init();
      const now = new Date().toISOString();
      const record = {
        id: project.id || createId("obra"),
        name: String(project.name || "").trim(),
        address: String(project.address || "").trim(),
        color: String(project.color || "#4f8cff"),
        notes: String(project.notes || "").trim(),
        createdAt: project.createdAt || now,
        updatedAt: now
      };

      const transaction = this.db.transaction(STORE_PROJECTS, "readwrite");
      transaction.objectStore(STORE_PROJECTS).put(record);
      await transactionDone(transaction);
      return record;
    }

    async deleteProject(id) {
      await this.init();
      const transaction = this.db.transaction([STORE_PROJECTS, STORE_ENTRIES, STORE_PHOTOS], "readwrite");
      const projects = transaction.objectStore(STORE_PROJECTS);
      const entries = transaction.objectStore(STORE_ENTRIES);
      const photos = transaction.objectStore(STORE_PHOTOS);

      projects.delete(id);

      const entryKeysRequest = entries.index("projectId").getAllKeys(id);
      entryKeysRequest.onsuccess = () => {
        const entryKeys = entryKeysRequest.result || [];
        entryKeys.forEach((entryKey) => {
          entries.delete(entryKey);
          const photoKeysRequest = photos.index("entryId").getAllKeys(entryKey);
          photoKeysRequest.onsuccess = () => {
            (photoKeysRequest.result || []).forEach((photoKey) => photos.delete(photoKey));
          };
        });
      };

      await transactionDone(transaction);
    }

    async listEntries() {
      await this.init();
      const transaction = this.db.transaction(STORE_ENTRIES, "readonly");
      const entries = await requestToPromise(transaction.objectStore(STORE_ENTRIES).getAll());
      return entries.sort((a, b) => {
        const dateCompare = String(a.date).localeCompare(String(b.date));
        if (dateCompare !== 0) return dateCompare;
        return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
      });
    }

    async getEntry(id) {
      await this.init();
      const transaction = this.db.transaction(STORE_ENTRIES, "readonly");
      return requestToPromise(transaction.objectStore(STORE_ENTRIES).get(id));
    }

    async saveEntry(entry) {
      await this.init();
      const now = new Date().toISOString();
      const record = {
        id: entry.id || createId("entrada"),
        date: String(entry.date || ""),
        projectId: String(entry.projectId || ""),
        shift: String(entry.shift || "").trim(),
        notes: String(entry.notes || "").trim(),
        createdAt: entry.createdAt || now,
        updatedAt: now
      };

      const transaction = this.db.transaction(STORE_ENTRIES, "readwrite");
      transaction.objectStore(STORE_ENTRIES).put(record);
      await transactionDone(transaction);
      return record;
    }

    async deleteEntry(id) {
      await this.init();
      const transaction = this.db.transaction([STORE_ENTRIES, STORE_PHOTOS], "readwrite");
      transaction.objectStore(STORE_ENTRIES).delete(id);

      const photoKeysRequest = transaction.objectStore(STORE_PHOTOS).index("entryId").getAllKeys(id);
      photoKeysRequest.onsuccess = () => {
        (photoKeysRequest.result || []).forEach((key) => transaction.objectStore(STORE_PHOTOS).delete(key));
      };

      await transactionDone(transaction);
    }

    async savePhoto(entryId, blob, name, id) {
      await this.init();
      const record = {
        id: id || createId("foto"),
        entryId: String(entryId),
        blob,
        name: String(name || "foto.jpg"),
        type: blob && blob.type ? blob.type : "image/jpeg",
        size: blob && typeof blob.size === "number" ? blob.size : 0,
        createdAt: new Date().toISOString()
      };

      const transaction = this.db.transaction(STORE_PHOTOS, "readwrite");
      transaction.objectStore(STORE_PHOTOS).put(record);
      await transactionDone(transaction);
      return record;
    }

    async deletePhoto(id) {
      await this.init();
      const transaction = this.db.transaction(STORE_PHOTOS, "readwrite");
      transaction.objectStore(STORE_PHOTOS).delete(id);
      await transactionDone(transaction);
    }

    async listPhotoMeta() {
      await this.init();
      const transaction = this.db.transaction(STORE_PHOTOS, "readonly");
      const photos = await requestToPromise(transaction.objectStore(STORE_PHOTOS).getAll());
      return photos
        .map(({ blob, ...meta }) => meta)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    }

    async listPhotos() {
      await this.init();
      const transaction = this.db.transaction(STORE_PHOTOS, "readonly");
      const photos = await requestToPromise(transaction.objectStore(STORE_PHOTOS).getAll());
      return photos.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    }

    async listPhotosForEntry(entryId) {
      await this.init();
      const transaction = this.db.transaction(STORE_PHOTOS, "readonly");
      const photos = await requestToPromise(transaction.objectStore(STORE_PHOTOS).index("entryId").getAll(entryId));
      return photos.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    }

    async getPhoto(id) {
      await this.init();
      const transaction = this.db.transaction(STORE_PHOTOS, "readonly");
      return requestToPromise(transaction.objectStore(STORE_PHOTOS).get(id));
    }

    async getCounts() {
      await this.init();
      const transaction = this.db.transaction([STORE_PROJECTS, STORE_ENTRIES, STORE_PHOTOS], "readonly");
      const projects = await requestToPromise(transaction.objectStore(STORE_PROJECTS).count());
      const entries = await requestToPromise(transaction.objectStore(STORE_ENTRIES).count());
      const photos = await requestToPromise(transaction.objectStore(STORE_PHOTOS).count());
      return { projects, entries, photos };
    }

    async clearAll() {
      await this.init();
      const transaction = this.db.transaction([STORE_PROJECTS, STORE_ENTRIES, STORE_PHOTOS], "readwrite");
      transaction.objectStore(STORE_PROJECTS).clear();
      transaction.objectStore(STORE_ENTRIES).clear();
      transaction.objectStore(STORE_PHOTOS).clear();
      await transactionDone(transaction);
    }

    /**
     * Restaura um backup. Em modo "replace", substitui todos os dados locais.
     * Em modo "merge", mantém os dados atuais e sobrescreve apenas IDs iguais.
     * As entidades são mantidas normalizadas para facilitar uma futura sincronização.
     */
    async restoreData(payload, mode = "merge") {
      await this.init();
      const projects = Array.isArray(payload.projects) ? payload.projects : [];
      const entries = Array.isArray(payload.entries) ? payload.entries : [];
      const photos = Array.isArray(payload.photos) ? payload.photos : [];

      const transaction = this.db.transaction([STORE_PROJECTS, STORE_ENTRIES, STORE_PHOTOS], "readwrite");
      const projectStore = transaction.objectStore(STORE_PROJECTS);
      const entryStore = transaction.objectStore(STORE_ENTRIES);
      const photoStore = transaction.objectStore(STORE_PHOTOS);

      if (mode === "replace") {
        projectStore.clear();
        entryStore.clear();
        photoStore.clear();
      }

      projects.forEach((project) => {
        if (!project || !project.id || !project.name) return;
        projectStore.put({
          id: String(project.id),
          name: String(project.name),
          address: String(project.address || ""),
          color: String(project.color || "#4f8cff"),
          notes: String(project.notes || ""),
          createdAt: project.createdAt || new Date().toISOString(),
          updatedAt: project.updatedAt || new Date().toISOString()
        });
      });

      entries.forEach((entry) => {
        if (!entry || !entry.id || !entry.date || !entry.projectId) return;
        entryStore.put({
          id: String(entry.id),
          date: String(entry.date),
          projectId: String(entry.projectId),
          shift: String(entry.shift || ""),
          notes: String(entry.notes || ""),
          createdAt: entry.createdAt || new Date().toISOString(),
          updatedAt: entry.updatedAt || new Date().toISOString()
        });
      });

      photos.forEach((photo) => {
        if (!photo || !photo.id || !photo.entryId || !(photo.blob instanceof Blob)) return;
        photoStore.put({
          id: String(photo.id),
          entryId: String(photo.entryId),
          blob: photo.blob,
          name: String(photo.name || "foto.jpg"),
          type: photo.type || photo.blob.type || "image/jpeg",
          size: photo.blob.size || 0,
          createdAt: photo.createdAt || new Date().toISOString()
        });
      });

      await transactionDone(transaction);
      return { projects: projects.length, entries: entries.length, photos: photos.length };
    }
  }

  global.AGXDatabase = AGXDatabase;
  global.AGXDB = new AGXDatabase();
  global.AGXUtils = Object.assign(global.AGXUtils || {}, {
    createId,
    clonePlainObject
  });
})(window);
