/**
 * AGX - Camada de dados via HTTP (substitui IndexedDB local no modo servidor)
 * Configurável: altere AGX_API_BASE_URL para apontar ao seu servidor.
 */
(function (global) {
  "use strict";

  // Altere aqui se o servidor estiver em outro endereço/porta.
  const BASE_URL = global.AGX_API_BASE_URL || "http://100.86.109.110:8088";

  async function parseErrorResponse(resp, path) {
    const text = await resp.text().catch(() => "");
    try {
      const parsed = JSON.parse(text);
      if (parsed && parsed.error) return new Error(parsed.error);
    } catch (_) {}
    return new Error(text || `Erro ${resp.status} ao acessar ${path}`);
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      return await fetch(url, { ...options, signal: controller ? controller.signal : undefined });
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new Error("Tempo esgotado ao conectar ao servidor. Verifique a conexão e tente novamente.");
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function request(path, options = {}) {
    const url = `${BASE_URL}${path}`;
    const headers = { "Content-Type": "application/json", ...options.headers };
    const resp = await fetchWithTimeout(url, { ...options, headers });
    if (!resp.ok) {
      throw await parseErrorResponse(resp, path);
    }
    const ct = resp.headers.get("content-type") || "";
    if (ct.includes("application/json")) return resp.json();
    return resp.text();
  }

  function toFormDataEntry(entry) {
    return {
      id: entry.id,
      date: entry.date,
      project_id: entry.projectId,
      shift: entry.shift || "",
      notes: entry.notes || "",
      created_at: entry.createdAt || new Date().toISOString(),
      updated_at: entry.updatedAt || new Date().toISOString()
    };
  }

  function fromApiEntry(row) {
    return {
      id: row.id,
      clientId: row.client_id || null,
      revision: Number(row.revision) || 1,
      date: row.date,
      projectId: row.project_id,
      shift: row.shift || "",
      notes: row.notes || "",
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function toFormDataProject(p) {
    return {
      id: p.id,
      name: p.name,
      address: p.address || "",
      color: p.color || "#4f8cff",
      notes: p.notes || "",
      createdAt: p.created_at,
      updatedAt: p.updated_at
    };
  }

  function fromApiProject(row) {
    return {
      id: row.id,
      name: row.name,
      address: row.address || "",
      color: row.color || "#4f8cff",
      notes: row.notes || "",
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function fromApiPhoto(row) {
    return {
      id: row.id,
      entryId: row.entry_id,
      name: row.original_name,
      type: row.mime_type,
      size: row.size || 0,
      createdAt: row.created_at,
      blob: null, // fotos do servidor vêm como URL
      url: row.url || `${BASE_URL}/uploads/${row.filename}`,
      filename: row.filename
    };
  }

  function fromApiTemplate(row) {
    return {
      id: row.id,
      clientId: row.client_id || null,
      name: row.name || "",
      projectId: row.project_id || "",
      shift: row.shift || "",
      notes: row.notes || "",
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  const AGXAPI = {
    BASE_URL,

    async isOnline() {
      try {
        await request("/api/health", { method: "GET" });
        return true;
      } catch (_) {
        return false;
      }
    },

    // ---------- Projetos ----------
    async listProjects() {
      const rows = await request("/api/projects");
      return rows.map(fromApiProject);
    },
    async getProject(id) {
      return fromApiProject(await request(`/api/projects/${id}`));
    },
    async saveProject(project) {
      const payload = toFormDataProject(project);
      if (project.id) {
        return fromApiProject(await request(`/api/projects/${project.id}`, { method: "PUT", body: JSON.stringify(payload) }));
      }
      return fromApiProject(await request("/api/projects", { method: "POST", body: JSON.stringify(payload) }));
    },
    async deleteProject(id) {
      await request(`/api/projects/${id}`, { method: "DELETE" });
    },

    // ---------- Entradas ----------
    async listEntries() {
      const rows = await request("/api/entries");
      return rows.map(fromApiEntry).sort((a, b) => {
        const d = String(a.date).localeCompare(String(b.date));
        if (d !== 0) return d;
        return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
      });
    },
    async listEntriesInRange(startDate, endDate) {
      const qs = new URLSearchParams({ start: startDate, end: endDate }).toString();
      const rows = await request(`/api/entries?${qs}`);
      return rows.map(fromApiEntry);
    },
    async getEntry(id) {
      return fromApiEntry(await request(`/api/entries/${id}`));
    },
    async saveEntry(entry) {
      const payload = toFormDataEntry(entry);
      if (entry.id) {
        return fromApiEntry(await request(`/api/entries/${entry.id}`, { method: "PUT", body: JSON.stringify(payload) }));
      }
      return fromApiEntry(await request("/api/entries", { method: "POST", body: JSON.stringify(payload) }));
    },
    async deleteEntry(id) {
      await request(`/api/entries/${id}`, { method: "DELETE" });
    },

    // ---------- Sincronização offline (Fase 2A) ----------
    async syncOperations(operations) {
      return request("/api/sync", {
        method: "POST",
        body: JSON.stringify({ operations })
      });
    },

    // ---------- Fotos ----------
    async listPhotoMeta() {
      const rows = await request("/api/photos");
      return rows.map(fromApiPhoto);
    },
    async listPhotosForEntry(entryId) {
      const rows = await request(`/api/entries/${entryId}/photos`);
      return rows.map(fromApiPhoto);
    },
    async savePhoto(entryId, file, clientPhotoId) {
      const form = new FormData();
      form.append("photo", file);
      if (clientPhotoId) form.append("client_photo_id", clientPhotoId);
      const resp = await fetchWithTimeout(`${BASE_URL}/api/entries/${entryId}/photos`, {
        method: "POST",
        body: form
        // não defina Content-Type aqui; o navegador define com boundary
      }, 120000);
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        throw new Error(text || `Erro ${resp.status} ao enviar foto.`);
      }
      return fromApiPhoto(await resp.json());
    },
    async deletePhoto(id) {
      // O servidor precisa entry_id; como só temos o id da foto, buscamos primeiro
      // Simplificamos: expor endpoint genérico ou usar entryId. Aqui usamos listagem local.
      throw new Error("Use deletePhotoByIds(entryId, photoId).");
    },
    async deletePhotoByIds(entryId, photoId) {
      await request(`/api/entries/${entryId}/photos/${photoId}`, { method: "DELETE" });
    },

    // ---------- Modelos de serviço (Fase 2B) ----------
    async listTemplates() {
      const rows = await request("/api/templates");
      return rows.map(fromApiTemplate);
    },
    async saveTemplate(template) {
      const payload = {
        client_id: template.clientId || undefined,
        name: template.name || "",
        project_id: template.projectId || "",
        shift: template.shift || "",
        notes: template.notes || ""
      };
      if (template.id && !String(template.id).startsWith("local-")) {
        return fromApiTemplate(await request(`/api/templates/${template.id}`, {
          method: "PUT",
          body: JSON.stringify(payload)
        }));
      }
      return fromApiTemplate(await request("/api/templates", {
        method: "POST",
        body: JSON.stringify(payload)
      }));
    },
    async deleteTemplate(id) {
      await request(`/api/templates/${encodeURIComponent(id)}`, { method: "DELETE" });
    },

    // ---------- Contagem ----------
    async getCounts() {
      const [projects, entries] = await Promise.all([
        request("/api/projects"),
        request("/api/entries")
      ]);
      let photos = 0;
      for (const e of entries) {
        try {
          const p = await request(`/api/entries/${e.id}/photos`);
          photos += Array.isArray(p) ? p.length : 0;
        } catch (_) {}
      }
      return { projects: projects.length, entries: entries.length, photos };
    },

    // ---------- Funcionário ----------
    async getFuncionario() {
      return request("/api/funcionario");
    },
    async saveFuncionario(data) {
      return request("/api/funcionario", { method: "POST", body: JSON.stringify(data) });
    },

    // ---------- Saúde e backups (Fase 1) ----------
    async getHealth() {
      return request("/api/health");
    },
    async listBackups() {
      return request("/api/backups");
    },
    async createBackup() {
      return request("/api/backups", { method: "POST" });
    },
    async downloadBackup(id) {
      const resp = await fetchWithTimeout(
        `${BASE_URL}/api/backups/${encodeURIComponent(id)}/download`,
        { method: "GET" },
        600000
      );
      if (!resp.ok) throw await parseErrorResponse(resp, "/api/backups/download");
      const blob = await resp.blob();
      const disposition = resp.headers.get("content-disposition") || "";
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      return { blob, filename: match ? match[1] : `${id}.zip` };
    },
    async restoreBackup(id) {
      return request(`/api/backups/${encodeURIComponent(id)}/restore`, { method: "POST" });
    },
    async restoreUpload(file) {
      const form = new FormData();
      form.append("file", file);
      const resp = await fetchWithTimeout(`${BASE_URL}/api/backups/restore-upload`, {
        method: "POST",
        body: form
      }, 600000);
      if (!resp.ok) throw await parseErrorResponse(resp, "/api/backups/restore-upload");
      return resp.json();
    }
  };

  global.AGXAPI = AGXAPI;
  global.AGXDB = AGXAPI; // mantém compatibilidade com código existente que usa AGXDB
  global.AGXUtils = Object.assign(global.AGXUtils || {}, {
    createId: () => `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  });
})(window);
