(function () {
  "use strict";

  const api = window.AGXAPI;
  const offline = window.AGXOffline;
  const state = {
    view: "escala",
    mode: "day",
    anchorDate: "",
    filterProjectId: "",
    projects: [],
    serverEntries: [],
    entries: [],
    templates: [],
    queue: [],
    syncing: false,
    lastSyncAt: null,
    lastAutoSyncAt: 0,
    cacheStale: false,
    cacheNoticeShown: false,
    photoMeta: [],
    photoCountByEntry: new Map(),
    entryPhotos: [],
    removedPhotoIds: new Set(),
    removedLocalPhotoIds: new Set(),
    pendingImageUrls: new Set(),
    recognition: null,
    dictationActive: false,
    serverOnline: null,
    serverStatusTimer: null,
    pdfExporting: false,
    deviceVersion: "",
    deviceSchema: null,
    health: null,
    backups: [],
    restoring: false,
    theme: localStorage.getItem("agx-theme") || "dark",
    funcionario: {
      id: "1",
      nome: "",
      cargo: "",
      data_admissao: "",
      matricula: "",
      documento: "",
      telefone: "",
      empresa: ""
    }
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const ICONS = {
    building: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20V7l8-4 8 4v13M8 20v-5h8v5M8 9h1M12 9h1M16 9h1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 4h14v16H5zM8 2v4M16 2v4M5 9h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 7v5l3 2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="10" r="2.2" stroke="currentColor" stroke-width="1.7"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h4l1.5-2h5L16 7h4v12H4V7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3" stroke="currentColor" stroke-width="1.8"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 5 5 5L8 21H3v-5L14 5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m12 7 5 5" stroke="currentColor" stroke-width="1.8"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    chevronLeft: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m15 18-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronRight: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 18 6-6-6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5h16v14H4V5Z" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.5" fill="currentColor"/><path d="m6 17 4-4 3 3 2-2 3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 8v5M12 17h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M10.3 3.7 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 12 4 4 8-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const VIEW_META = {
    escala: { title: "Minha escala", eyebrow: "Painel diário" },
    obras: { title: "Obras", eyebrow: "Portfólio" },
    relatorios: { title: "Relatórios", eyebrow: "Documentos" },
    dados: { title: "Dados", eyebrow: "Backup local" }
  };

  const PALETTE = ["#4f8cff", "#32d5ff", "#37d99a", "#ffb648", "#ff6b7a", "#a879ff", "#f472b6", "#facc15"];

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function toISO(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function parseISO(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return new Date();
    const [year, month, day] = isoDate.split("-").map(Number);
    return new Date(year, month - 1, day, 12, 0, 0, 0);
  }

  function addDays(date, amount) {
    const result = new Date(date);
    result.setDate(result.getDate() + amount);
    return result;
  }

  function startOfWeek(date) {
    const result = new Date(date);
    const day = result.getDay();
    const difference = (day + 6) % 7;
    result.setDate(result.getDate() - difference);
    result.setHours(12, 0, 0, 0);
    return result;
  }

  function startOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1, 12);
  }

  function endOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0, 12);
  }

  function capitalize(value) {
    const text = String(value || "");
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  }

  function formatDateBR(isoDate) {
    if (!isoDate) return "";
    const [year, month, day] = isoDate.split("-");
    return `${day}/${month}/${year}`;
  }

  function formatLongDate(isoDate) {
    const date = parseISO(isoDate);
    return new Intl.DateTimeFormat("pt-BR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(date);
  }

  function formatMonthYear(date) {
    return new Intl.DateTimeFormat("pt-BR", {
      month: "long",
      year: "numeric"
    }).format(date);
  }

  function formatWeekRange(date) {
    const start = startOfWeek(date);
    const end = addDays(start, 6);
    const sameMonth = start.getMonth() === end.getMonth();
    const startText = new Intl.DateTimeFormat("pt-BR", { day: "numeric" }).format(start);
    const endText = new Intl.DateTimeFormat("pt-BR", {
      day: "numeric",
      month: sameMonth ? undefined : "short",
      year: "numeric"
    }).format(end);
    return `${startText} – ${endText}`;
  }

  function escapeHtml(value) {
    const amp = String.fromCharCode(38);
    const lt = String.fromCharCode(60);
    const gt = String.fromCharCode(62);
    const quote = String.fromCharCode(34);
    return String(value ?? "")
      .replace(/&/g, `${amp}amp;`)
      .replace(/</g, `${lt}lt;`)
      .replace(/>/g, `${gt}gt;`)
      .replace(/"/g, `${quote}quot;`)
      .replace(/'/g, "&#039;");
  }

  function safeColor(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? value : "#4f8cff";
  }

  function projectById(id) {
    return state.projects.find((project) => project.id === id) || {
      id: "",
      name: "Obra não encontrada",
      address: "",
      notes: "",
      color: "#ff6b7a"
    };
  }

  function filteredEntries(entries = state.entries) {
    if (!state.filterProjectId) return entries;
    return entries.filter((entry) => entry.projectId === state.filterProjectId);
  }

  function entriesForDate(isoDate, useFilter = true) {
    const entries = state.entries.filter((entry) => entry.date === isoDate);
    return (useFilter ? filteredEntries(entries) : entries).sort(sortEntries);
  }

  function sortEntries(a, b) {
    if (a.shift && b.shift) return a.shift.localeCompare(b.shift, "pt-BR", { numeric: true });
    if (a.shift) return -1;
    if (b.shift) return 1;
    return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  }

  function showToast(title, message, type = "success") {
    const region = $("#toast-region");
    if (!region) return;
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    const icon = type === "error" ? ICONS.alert : type === "warning" ? ICONS.alert : ICONS.check;
    toast.innerHTML = `
      <span class="toast-icon">${icon}</span>
      <div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span></div>
    `;
    region.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("removing");
      setTimeout(() => toast.remove(), 200);
    }, 4200);
  }

  function setServerStatus(online, detail = "") {
    state.serverOnline = online;
    // Atualiza a barra lateral (se existir)
    const sidebarDot = $("#server-status-dot");
    const sidebarLabel = $("#server-status-label");
    const sidebarDetail = $("#server-status-detail");
    if (sidebarDot && sidebarLabel) {
      if (online) {
        sidebarDot.className = "status-dot online";
        sidebarLabel.textContent = "Servidor online";
        if (sidebarDetail) sidebarDetail.textContent = detail || "100.86.109.110:8088";
      } else {
        sidebarDot.className = "status-dot offline";
        sidebarLabel.textContent = "Servidor offline";
        if (sidebarDetail) sidebarDetail.textContent = detail || "Sem conexão com 100.86.109.110:8088";
      }
    }
    // Atualiza o painel de configurações (se existir)
    const panelDot = $("#settings-status-dot");
    const panelLabel = $("#settings-status-label");
    const panelDetail = $("#settings-status-detail");
    if (panelDot && panelLabel) {
      if (online) {
        panelDot.className = "status-dot online";
        panelLabel.textContent = "Servidor online";
        if (panelDetail) panelDetail.textContent = detail || "100.86.109.110:8088";
      } else {
        panelDot.className = "status-dot offline";
        panelLabel.textContent = "Servidor offline";
        if (panelDetail) panelDetail.textContent = detail || "Sem conexão com 100.86.109.110:8088";
      }
    }
    updateSyncBadge();
  }

  // ---------- Fase 2A: fila offline e cópia local ----------
  function updateSyncBadge() {
    const button = $("#sync-badge");
    if (!button) return;
    const pending = state.queue.length;
    const conflicts = state.queue.filter((op) => op.status === "conflict").length;
    const errors = state.queue.filter((op) => op.status === "error").length;
    const dot = $("#sync-dot");
    const label = $("#sync-label");
    const count = $("#sync-count");
    const online = state.serverOnline !== false;

    button.classList.toggle("offline", !online);
    button.classList.toggle("pending", pending > 0);
    button.classList.toggle("conflict", conflicts > 0);
    if (dot) dot.className = `status-dot ${online ? "online" : "offline"}`;
    if (label) {
      if (!online) label.textContent = pending ? `Offline · ${pending}` : "Offline";
      else if (conflicts) label.textContent = "Conflito";
      else if (pending) label.textContent = "Sincronizando";
      else label.textContent = "Sincronizado";
    }
    if (count) {
      count.textContent = String(pending);
      count.hidden = pending === 0;
    }
    button.title = !online
      ? `Sem conexão. ${pending} operação(ões) guardada(s) neste aparelho.`
      : conflicts
        ? `${conflicts} conflito(s) de edição precisam de decisão.`
        : errors
          ? `${errors} operação(ões) com erro na fila.`
          : pending
            ? `${pending} operação(ões) aguardando envio.`
            : "Todos os dados deste aparelho estão sincronizados.";
  }

  function applyQueueToEntries(serverEntries, ops) {
    const entries = (serverEntries || []).map((entry) => ({ ...entry }));
    const findEntry = (op) => entries.find(
      (entry) => (op.client_id && entry.clientId === op.client_id) ||
        (op.entry_id && entry.id === op.entry_id)
    );

    for (const op of ops) {
      if (op.type === "create") {
        let entry = findEntry(op);
        if (!entry) {
          entry = {
            id: `local-${op.client_id}`,
            clientId: op.client_id,
            revision: 0,
            date: op.data?.date || "",
            projectId: op.data?.project_id || "",
            shift: op.data?.shift || "",
            notes: op.data?.notes || "",
            createdAt: op.created_at,
            updatedAt: op.updated_at || op.created_at,
            local: true
          };
          entries.push(entry);
        }
        entry.pending = true;
        entry.opStatus = op.status;
      } else if (op.type === "update") {
        const entry = findEntry(op);
        if (!entry) continue;
        if (op.data) {
          entry.date = op.data.date || entry.date;
          entry.projectId = op.data.project_id || entry.projectId;
          entry.shift = op.data.shift || "";
          entry.notes = op.data.notes || "";
        }
        entry.pending = true;
        entry.opStatus = op.status;
      } else if (op.type === "delete") {
        const index = entries.findIndex(
          (entry) => (op.client_id && entry.clientId === op.client_id) ||
            (op.entry_id && entry.id === op.entry_id)
        );
        if (index >= 0) entries.splice(index, 1);
      }
    }

    return entries.sort((a, b) => {
      const dateCompare = String(a.date || "").localeCompare(String(b.date || ""));
      if (dateCompare !== 0) return dateCompare;
      return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
    });
  }

  function rebuildPhotoCounts() {
    const map = new Map();
    state.photoMeta.forEach((photo) => {
      map.set(photo.entryId, (map.get(photo.entryId) || 0) + 1);
    });
    state.queue
      .filter((op) => op.type === "photo")
      .forEach((op) => {
        const entry = state.entries.find((item) => item.clientId === op.client_id);
        if (entry) map.set(entry.id, (map.get(entry.id) || 0) + 1);
      });
    state.photoCountByEntry = map;
  }

  function rebuildEntries() {
    state.entries = applyQueueToEntries(state.serverEntries, state.queue);
    rebuildPhotoCounts();
  }

  function renderOfflineQueue() {
    const pending = state.queue.length;
    const conflicts = state.queue.filter((op) => op.status === "conflict").length;
    const errors = state.queue.filter((op) => op.status === "error").length;
    const photos = state.queue.filter((op) => op.type === "photo").length;

    const statusText = $("#offline-status-text");
    if (statusText) {
      if (state.serverOnline === false) {
        statusText.textContent = pending
          ? `Sem conexão. ${pending} operação(ões) guardada(s) neste aparelho e serão enviadas ao reconectar.`
          : "Sem conexão com o servidor. Você pode continuar registrando; tudo fica guardado neste aparelho.";
      } else if (conflicts) {
        statusText.textContent = `${conflicts} edição(ões) entraram em conflito com o servidor. Escolha qual versão manter.`;
      } else if (errors) {
        statusText.textContent = `${errors} operação(ões) precisam de atenção antes de sair da fila.`;
      } else if (pending) {
        statusText.textContent = `${pending} operação(ões) aguardando envio.`;
      } else {
        statusText.textContent = "Nenhuma operação pendente. Este aparelho está sincronizado.";
      }
    }

    const setValue = (selector, value) => {
      const element = $(selector);
      if (element) element.textContent = value;
    };
    setValue("#offline-pending-count", String(pending));
    setValue("#offline-conflict-count", String(conflicts));
    setValue("#offline-error-count", String(errors));
    setValue("#offline-photo-count", String(photos));
    setValue("#offline-last-sync", state.lastSyncAt ? formatDateTime(state.lastSyncAt) : "Ainda não sincronizou");

    const list = $("#offline-queue-list");
    if (!list) return;
    if (!state.queue.length) {
      list.innerHTML = '<p class="offline-empty">Nada na fila. Lançamentos e fotos deste aparelho já foram confirmados pelo servidor.</p>';
      return;
    }

    const typeLabel = {
      create: "Novo lançamento",
      update: "Edição",
      delete: "Exclusão",
      photo: "Foto"
    };

    list.innerHTML = state.queue.map((op) => {
      const status = op.status === "conflict" ? "conflito" : op.status === "error" ? "erro" : "na fila";
      const data = op.data || {};
      const detail = op.type === "photo"
        ? "Foto guardada no aparelho"
        : op.type === "delete"
          ? "Exclusão registrada neste aparelho"
          : `${formatDateBR(data.date || "")} · ${escapeHtml(projectById(data.project_id || data.projectId).name || "Obra")}`;
      const message = op.last_error
        ? `<p class="queue-message">${escapeHtml(op.last_error)}</p>`
        : "";
      let actions = "";
      if (op.status === "conflict") {
        const deleted = op.conflict && op.conflict.code === "DELETED";
        actions = `
          <div class="queue-actions">
            ${deleted ? "" : `<button class="ghost-button small" type="button" data-conflict-choice="device" data-op-id="${escapeHtml(op.op_id)}">Usar aparelho</button>`}
            <button class="secondary-button small" type="button" data-conflict-choice="server" data-op-id="${escapeHtml(op.op_id)}">Usar servidor</button>
          </div>
        `;
      } else if (op.status === "error") {
        actions = `
          <div class="queue-actions">
            <button class="ghost-button small" type="button" data-retry-op="${escapeHtml(op.op_id)}">Tentar de novo</button>
            <button class="ghost-button small danger-text" type="button" data-discard-op="${escapeHtml(op.op_id)}">Descartar</button>
          </div>
        `;
      }
      return `
        <article class="queue-item ${escapeHtml(op.status || "pending")}">
          <div class="queue-item-head">
            <strong>${typeLabel[op.type] || op.type}</strong>
            <span class="queue-status">${status}</span>
          </div>
          <p class="queue-detail">${detail}</p>
          ${message}
          ${actions}
        </article>
      `;
    }).join("");
  }

  async function refreshQueueAndRender() {
    state.queue = await offline.listOps();
    rebuildEntries();
    updateSyncBadge();
    renderSchedule();
    renderStats();
    renderProjects();
    renderReportPreview();
    renderDataStats();
    renderOfflineQueue();
  }


  function startServerStatusPolling() {
    if (state.serverStatusTimer) clearInterval(state.serverStatusTimer);
    checkServerStatus();
    state.serverStatusTimer = setInterval(checkServerStatus, 15000);
  }

  async function checkServerStatus() {
    try {
      const health = await api.getHealth();
      setServerStatus(true, "Respondendo");
      maybeShowUpdateBanner(health);
      if (state.view === "dados") {
        state.health = health;
        renderHealth();
      }
      if (
        state.queue.some((op) => op.status !== "conflict") &&
        !state.syncing &&
        Date.now() - state.lastAutoSyncAt > 20000
      ) {
        state.lastAutoSyncAt = Date.now();
        syncPending({ auto: true });
      }
      if (state.templates.some((template) => template.pendingSync)) {
        flushPendingTemplates();
      }
    } catch (_) {
      setServerStatus(false, "Sem conexão");
    }
  }

  function openDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  function confirmAction({ title, message, confirmText = "Confirmar", danger = true }) {
    const dialog = $("#confirm-dialog");
    if (!dialog) return Promise.resolve(false);
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    const actionButton = $("#confirm-action");
    actionButton.textContent = confirmText;
    actionButton.className = danger ? "danger-button" : "primary-button";

    return new Promise((resolve) => {
      const handleAction = () => {
        actionButton.removeEventListener("click", handleAction);
        dialog.removeEventListener("close", handleClose);
        closeDialog(dialog);
        resolve(true);
      };
      const handleClose = () => {
        actionButton.removeEventListener("click", handleAction);
        dialog.removeEventListener("close", handleClose);
        resolve(false);
      };
      actionButton.addEventListener("click", handleAction, { once: true });
      dialog.addEventListener("close", handleClose, { once: true });
      openDialog(dialog);
    });
  }

  async function init() {
    const today = new Date();
    state.anchorDate = toISO(today);

    state.deviceVersion = readMetaContent("agx-version");
    const schemaMeta = readMetaContent("agx-schema");
    state.deviceSchema = /^\d+$/.test(schemaMeta) ? Number(schemaMeta) : null;

    $("#today-date").textContent = new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit"
    }).format(today);
    $("#today-weekday").textContent = capitalize(new Intl.DateTimeFormat("pt-BR", { weekday: "short" }).format(today));

    $("#report-date").value = state.anchorDate;
    $("#report-start").value = toISO(startOfMonth(today));
    $("#report-end").value = state.anchorDate;
    renderColorPalette();

    updateThemeUI();

    try {
      bindEvents();
      if (offline) {
        try {
          await offline.init();
          state.lastSyncAt = (await offline.getMeta()).lastSyncAt || null;
        } catch (error) {
          console.warn("[AGX] Armazenamento offline indisponível:", error);
        }
      }
      startServerStatusPolling();
      await loadData();
      flushPendingTemplates();
      if (navigator.onLine) syncPending({ auto: true });
      // Não bloqueia a inicialização da UI se o servidor estiver lento.
      carregarFuncionario();
      loadHealth();
      switchView(state.view, false);
      renderReportPreview();
    } catch (error) {
      console.error(error);
      showToast("Não foi possível iniciar", error.message || "Servidor indisponível.", "error");
    } finally {
      const loading = $("#app-loading");
      if (loading) loading.classList.add("hidden");
    }
  }

  function updateThemeUI() {
    const html = document.documentElement;
    if (state.theme === "light") {
      html.setAttribute("data-theme", "light");
    } else {
      html.removeAttribute("data-theme");
    }
    // Atualiza aria-pressed em todos os botões de tema
    $$("#theme-toggle, #settings-theme-toggle").forEach((btn) => {
      if (btn) btn.setAttribute("aria-pressed", state.theme === "light");
    });
  }

  function toggleTheme() {
    const isLight = state.theme === "light";
    state.theme = isLight ? "dark" : "light";
    localStorage.setItem("agx-theme", state.theme);
    updateThemeUI();
  }

  // ---------- Funcionário ----------
  function normalizarFuncionario(f) {
    return {
      id: (f && f.id) || "1",
      nome: (f && f.nome) || "",
      cargo: (f && f.cargo) || "",
      data_admissao: (f && f.data_admissao) || "",
      matricula: (f && f.matricula) || "",
      documento: (f && f.documento) || "",
      telefone: (f && f.telefone) || "",
      empresa: (f && f.empresa) || ""
    };
  }

  function funcionarioPreenchido(f) {
    if (!f) return false;
    return ["nome", "cargo", "data_admissao", "matricula", "documento", "telefone", "empresa"]
      .some((campo) => String(f[campo] || "").trim() !== "");
  }

  function preencherFormularioFuncionario() {
    const f = state.funcionario;
    if (!$("#func-nome")) return;
    $("#func-nome").value = f.nome;
    $("#func-cargo").value = f.cargo;
    $("#func-data-admissao").value = f.data_admissao;
    $("#func-matricula").value = f.matricula;
    $("#func-documento").value = f.documento;
    $("#func-telefone").value = f.telefone;
    $("#func-empresa").value = f.empresa;
  }

  function renderFuncionarioResumo() {
    const card = $("#funcionario-card");
    if (!card) return;
    const f = state.funcionario;
    const temDados = funcionarioPreenchido(f);
    card.hidden = !temDados;
    const empty = $("#funcionario-empty");
    if (empty) empty.hidden = temDados;
    if (!temDados) return;

    const nome = $("#funcionario-card-nome");
    if (nome) nome.textContent = f.nome || "Profissional sem nome";
    const partes = [];
    if (f.cargo) partes.push(f.cargo);
    if (f.data_admissao) partes.push(`Admissão: ${formatDateBR(f.data_admissao)}`);
    if (f.matricula) partes.push(`Matrícula: ${f.matricula}`);
    if (f.empresa) partes.push(f.empresa);
    const detalhes = $("#funcionario-card-detalhes");
    if (detalhes) detalhes.textContent = partes.join(" • ") || "Sem dados complementares";
  }

  function abrirFormularioFuncionario() {
    preencherFormularioFuncionario();
    const form = $("#funcionario-form");
    if (form) form.hidden = false;
    const cancelar = $("#func-cancelar");
    if (cancelar) cancelar.hidden = !funcionarioPreenchido(state.funcionario);
    const card = $("#funcionario-card");
    if (card) card.hidden = true;
    const empty = $("#funcionario-empty");
    if (empty) empty.hidden = funcionarioPreenchido(state.funcionario);
    const nome = $("#func-nome");
    if (nome) setTimeout(() => nome.focus(), 60);
  }

  function fecharFormularioFuncionario() {
    const form = $("#funcionario-form");
    if (form) form.hidden = true;
    renderFuncionarioResumo();
  }

  async function carregarFuncionario() {
    try {
      state.funcionario = normalizarFuncionario(await api.getFuncionario());
    } catch (error) {
      console.error("Não foi possível carregar funcionário:", error);
    }
    renderFuncionarioResumo();
    const form = $("#funcionario-form");
    if (form && !form.hidden) preencherFormularioFuncionario();
    return state.funcionario;
  }

  async function salvarFuncionario() {
    const btn = $("#func-salvar");
    if (!btn) return;
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Salvando...`;
    try {
      const salvo = normalizarFuncionario(await api.saveFuncionario({
        nome: $("#func-nome").value.trim(),
        cargo: $("#func-cargo").value.trim(),
        data_admissao: $("#func-data-admissao").value,
        matricula: $("#func-matricula").value.trim(),
        documento: $("#func-documento").value.trim(),
        telefone: $("#func-telefone").value.trim(),
        empresa: $("#func-empresa").value.trim()
      }));
      state.funcionario = salvo;
      btn.innerHTML = "👍 Salvo!";
      showToast("👍 Funcionário salvo", "Os dados já aparecem no cabeçalho do próximo PDF.");
      await new Promise((resolve) => setTimeout(resolve, 650));
      fecharFormularioFuncionario();
    } catch (error) {
      console.error(error);
      showToast("Não foi possível salvar", error.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  }

  function bindEvents() {
    $$("[data-nav]").forEach((button) => {
      button.addEventListener("click", () => switchView(button.dataset.nav));
    });

    $$("[data-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        state.mode = button.dataset.mode;
        $$("[data-mode]").forEach((item) => item.classList.toggle("active", item === button));
        renderSchedule();
      });
    });

    $("#period-prev").addEventListener("click", () => movePeriod(-1));
    $("#period-next").addEventListener("click", () => movePeriod(1));
    $("#period-today").addEventListener("click", () => {
      state.anchorDate = toISO(new Date());
      renderSchedule();
    });

    const periodPicker = $("#period-picker");
    if (periodPicker) {
      $("#period-label").addEventListener("click", () => {
        periodPicker.value = state.anchorDate;
        if (typeof periodPicker.showPicker === "function") periodPicker.showPicker();
        else periodPicker.click();
      });
      periodPicker.addEventListener("change", () => {
        if (!periodPicker.value) return;
        state.anchorDate = periodPicker.value;
        renderSchedule();
      });
    }

    $("#project-filter").addEventListener("change", (event) => {
      state.filterProjectId = event.target.value;
      renderSchedule();
    });

    $("#add-entry").addEventListener("click", () => openEntryModal());
    $("#add-project").addEventListener("click", () => openProjectModal());
    $("#refresh-data").addEventListener("click", async () => {
      const button = $("#refresh-data");
      button.disabled = true;
      try {
        await loadData();
        showToast("Dados atualizados", "As informações do servidor foram recarregadas.");
      } catch (error) {
        showToast("Falha ao atualizar", error.message, "error");
      } finally {
        button.disabled = false;
      }
    });

    $("#settings-toggle").addEventListener("click", async () => {
      await carregarFuncionario();
      const form = $("#funcionario-form");
      if (form) {
        if (funcionarioPreenchido(state.funcionario)) {
          form.hidden = true;
          renderFuncionarioResumo();
        } else {
          abrirFormularioFuncionario();
        }
      }
      openDialog($("#settings-panel"));
    });

    $("#settings-theme-toggle").addEventListener("click", () => {
      toggleTheme();
    });

    const funcionarioForm = $("#funcionario-form");
    if (funcionarioForm) {
      funcionarioForm.addEventListener("submit", (event) => {
        event.preventDefault();
        salvarFuncionario();
      });
    }

    const funcionarioEditar = $("#funcionario-editar");
    if (funcionarioEditar) {
      funcionarioEditar.addEventListener("click", () => abrirFormularioFuncionario());
    }

    const funcionarioCancelar = $("#func-cancelar");
    if (funcionarioCancelar) {
      funcionarioCancelar.addEventListener("click", () => fecharFormularioFuncionario());
    }

    // Fecha o painel de configurações ao clicar fora ou pressionar Esc
    const settingsPanel = $("#settings-panel");
    if (settingsPanel) {
      settingsPanel.addEventListener("click", (event) => {
        if (event.target === settingsPanel) {
          closeDialog(settingsPanel);
        }
      });
      settingsPanel.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          closeDialog(settingsPanel);
        }
      });
    }

    $("#schedule-container").addEventListener("click", (event) => {
      const editButton = event.target.closest("[data-edit-entry]");
      if (editButton) {
        openEntryModal(editButton.dataset.editEntry);
        return;
      }
      const dayButton = event.target.closest("[data-open-day]");
      if (dayButton) {
        state.anchorDate = dayButton.dataset.openDay;
        state.mode = "day";
        $$("[data-mode]").forEach((item) => item.classList.toggle("active", item.dataset.mode === "day"));
        renderSchedule();
      }
    });

    $("#projects-grid").addEventListener("click", (event) => {
      const editButton = event.target.closest("[data-edit-project]");
      if (editButton) {
        openProjectModal(editButton.dataset.editProject);
        return;
      }
      const deleteButton = event.target.closest("[data-delete-project]");
      if (deleteButton) deleteProject(deleteButton.dataset.deleteProject);
    });

    $("#project-form").addEventListener("submit", saveProject);
    $("#entry-form").addEventListener("submit", saveEntry);
    $("#delete-entry").addEventListener("click", () => {
      const id = $("#entry-id").value;
      if (id) deleteEntry(id);
    });

    // Fase 2B: duplicar dia, modelos, sugestões e ditado
    const duplicateButton = $("#duplicate-day");
    if (duplicateButton) duplicateButton.addEventListener("click", openDuplicateDay);
    const duplicateForm = $("#duplicate-form");
    if (duplicateForm) {
      duplicateForm.addEventListener("submit", confirmDuplicateDay);
      $("#duplicate-origin").addEventListener("change", updateDuplicatePreview);
      $("#duplicate-destination").addEventListener("change", updateDuplicatePreview);
    }
    const templatesContainer = $("#entry-templates");
    if (templatesContainer) {
      templatesContainer.addEventListener("click", (event) => {
        const applyButton = event.target.closest("[data-apply-template]");
        if (applyButton) {
          applyTemplate(applyButton.dataset.applyTemplate);
          return;
        }
        const deleteButton = event.target.closest("[data-delete-template]");
        if (deleteButton) deleteTemplateByKey(deleteButton.dataset.deleteTemplate);
      });
    }
    const saveTemplateButton = $("#save-template");
    if (saveTemplateButton) saveTemplateButton.addEventListener("click", saveTemplateFromForm);
    const suggestions = $("#entry-notes-suggestions");
    if (suggestions) {
      suggestions.addEventListener("click", (event) => {
        const chip = event.target.closest("[data-notes-suggestion]");
        if (chip) applyNotesSuggestion(chip.dataset.notesSuggestion);
      });
    }
    const notesInput = $("#entry-notes");
    if (notesInput) notesInput.addEventListener("input", renderNotesSuggestions);
    const entryProjectSelect = $("#entry-project");
    if (entryProjectSelect) entryProjectSelect.addEventListener("change", renderNotesSuggestions);
    setupDictation();

    $("#project-color").addEventListener("input", (event) => {
      $("#project-color-value").textContent = event.target.value.toUpperCase();
      updatePaletteSelection(event.target.value);
    });

    $$("[data-close-dialog]").forEach((button) => {
      button.addEventListener("click", () => closeDialog(button.closest("dialog")));
    });

    $("#entry-dialog").addEventListener("close", () => {
      stopDictation();
      revokeEntryPhotoUrls();
      state.entryPhotos = [];
      state.removedPhotoIds.clear();
      state.removedLocalPhotoIds.clear();
      $("#entry-photos").value = "";
      $("#photo-progress").hidden = true;
    });

    const photoInput = $("#entry-photos");
    const uploadZone = $("#upload-zone");
    photoInput.addEventListener("change", () => handlePhotoFiles(photoInput.files));
    ["dragenter", "dragover"].forEach((eventName) => {
      uploadZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        uploadZone.classList.add("dragging");
      });
    });
    ["dragleave", "drop"].forEach((eventName) => {
      uploadZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        uploadZone.classList.remove("dragging");
      });
    });
    uploadZone.addEventListener("drop", (event) => handlePhotoFiles(event.dataTransfer.files));

    $("#photo-list").addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-remove-photo]");
      if (!removeButton) return;
      const photoId = removeButton.dataset.removePhoto;
      const index = state.entryPhotos.findIndex((photo) => photo.tempId === photoId);
      if (index < 0) return;
      const [removed] = state.entryPhotos.splice(index, 1);
      if (removed.existingId) state.removedPhotoIds.add(removed.existingId);
      if (removed.localPhotoId) state.removedLocalPhotoIds.add(removed.localPhotoId);
      if (removed.previewUrl) {
        URL.revokeObjectURL(removed.previewUrl);
        state.pendingImageUrls.delete(removed.previewUrl);
      }
      renderPhotoList();
    });

    $("#report-period-type").addEventListener("change", updateReportFields);
    [$("#report-date"), $("#report-start"), $("#report-end")].forEach((input) => {
      input.addEventListener("change", renderReportPreview);
      input.addEventListener("input", renderReportPreview);
    });

    $("#export-pdf").addEventListener("click", exportPdfReport);
    $("#export-xlsx").addEventListener("click", exportExcelReport);
    $("#export-backup").addEventListener("click", exportBackup);
    $("#import-backup").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", importBackup);
    $("#clear-data").addEventListener("click", clearAllData);

    // Fase 1: saúde, backups e atualização
    $("#health-refresh").addEventListener("click", loadHealth);
    $("#health-backup-now").addEventListener("click", createBackupNow);
    $("#health-download-latest").addEventListener("click", downloadLatestBackup);
    $("#health-restore-file").addEventListener("click", () => $("#health-restore-input").click());
    $("#health-restore-input").addEventListener("change", (event) => {
      const input = event.target;
      const file = input.files && input.files[0];
      input.value = "";
      if (file) restoreBackupFromFile(file);
    });
    $("#update-app").addEventListener("click", updateApp);

    // Fase 2A: indicador, fila e reconexão automática
    const syncBadge = $("#sync-badge");
    if (syncBadge) {
      syncBadge.addEventListener("click", () => {
        switchView("dados");
        const panel = $("#offline-panel");
        if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    const syncNow = $("#offline-sync-now");
    if (syncNow) syncNow.addEventListener("click", () => syncPending({ manual: true }));
    const exportPending = $("#offline-export");
    if (exportPending) exportPending.addEventListener("click", exportPendingQueue);
    const queueList = $("#offline-queue-list");
    if (queueList) {
      queueList.addEventListener("click", async (event) => {
        const conflictButton = event.target.closest("[data-conflict-choice]");
        if (conflictButton) {
          await resolveConflict(conflictButton.dataset.opId, conflictButton.dataset.conflictChoice);
          return;
        }
        const retryButton = event.target.closest("[data-retry-op]");
        if (retryButton) {
          await retryOperation(retryButton.dataset.retryOp);
          return;
        }
        const discardButton = event.target.closest("[data-discard-op]");
        if (discardButton) {
          await discardOperation(discardButton.dataset.discardOp);
        }
      });
    }
    window.addEventListener("online", async () => {
      showToast("Conexão restabelecida", "Enviando as operações guardadas neste aparelho.", "success");
      await checkServerStatus();
      syncPending({ auto: true });
    });
    window.addEventListener("offline", () => {
      setServerStatus(false, "Sem conexão");
      renderOfflineQueue();
    });
  }

  async function loadData() {
    let projects;
    let entries;
    let photoMeta;
    let templates;
    const cachedTemplates = offline ? await offline.getCache("templates", []) : [];

    try {
      if (state.serverOnline === false) {
        throw new Error("Servidor offline. Não foi possível carregar os dados.");
      }
      [projects, entries, photoMeta, templates] = await Promise.all([
        api.listProjects(),
        api.listEntries(),
        api.listPhotoMeta ? api.listPhotoMeta() : Promise.resolve([]),
        api.listTemplates ? api.listTemplates() : Promise.resolve([])
      ]);
      templates = mergePendingTemplates(templates, cachedTemplates);
      state.cacheStale = false;
      if (offline) {
        await offline.saveServerCopy({ projects, entries, photos: photoMeta, templates });
      }
    } catch (error) {
      if (!offline) throw error;
      const cached = await offline.getCachedData();
      if (!cached.projects.length && !cached.entries.length) throw error;
      projects = cached.projects;
      entries = cached.entries;
      photoMeta = cached.photos || [];
      templates = cached.templates || [];
      state.cacheStale = true;
      setServerStatus(false, "Usando cópia local");
      if (!state.cacheNoticeShown) {
        state.cacheNoticeShown = true;
        showToast("Modo offline", "Mostrando a última cópia salva neste aparelho. Novos lançamentos ficam na fila.", "warning");
      }
    }

    state.projects = projects;
    state.serverEntries = entries;
    state.photoMeta = photoMeta;
    state.templates = templates.map((template) => ({ ...template }));
    state.queue = offline ? await offline.listOps() : [];
    rebuildEntries();

    if (state.filterProjectId && !state.projects.some((project) => project.id === state.filterProjectId)) {
      state.filterProjectId = "";
    }

    renderStats();
    renderProjectFilter();
    renderProjectSelect();
    renderProjects();
    renderSchedule();
    renderReportPreview();
    renderDataStats();
    renderOfflineQueue();
    updateSyncBadge();
  }

  // ---------- Motor de sincronização (Fase 2A) ----------
  let syncPromise = null;

  function isNetworkError(error) {
    const message = String((error && error.message) || error || "");
    return /fetch|network|conex|tempo esgotado|abort|offline|failed/i.test(message);
  }

  async function mapEntryClient(clientId, entryId) {
    if (!offline || !clientId || !entryId) return;
    const map = (await offline.getCache("entryMap", {})) || {};
    map[clientId] = entryId;
    await offline.setCache("entryMap", map);
  }

  async function resolveServerEntryId(clientId) {
    if (!clientId || !offline) return null;
    const map = (await offline.getCache("entryMap", {})) || {};
    if (map[clientId]) return map[clientId];
    const known = state.serverEntries.find((entry) => entry.clientId === clientId);
    if (known) {
      await mapEntryClient(clientId, known.id);
      return known.id;
    }
    try {
      const entries = await api.listEntries();
      const found = entries.find((entry) => entry.clientId === clientId);
      if (found) {
        await mapEntryClient(clientId, found.id);
        return found.id;
      }
    } catch (_) {}
    return null;
  }

  function entryDataMatches(data, entry) {
    if (!data || !entry) return true;
    return String(data.date || "") === String(entry.date || "") &&
      String(data.project_id || "") === String(entry.project_id || "") &&
      String(data.shift || "") === String(entry.shift || "") &&
      String(data.notes || "") === String(entry.notes || "");
  }

  async function pushEntryOperation(op) {
    const payload = {
      op_id: op.op_id,
      type: op.type,
      client_id: op.client_id
    };
    if (op.type === "delete") {
      if (op.entry_id && !String(op.entry_id).startsWith("local-")) payload.entry_id = op.entry_id;
    } else {
      payload.data = op.data || {};
      if (op.type === "update") {
        payload.base_revision = Number(op.base_revision) || 1;
        const serverId = op.entry_id && !String(op.entry_id).startsWith("local-")
          ? op.entry_id
          : await resolveServerEntryId(op.client_id);
        if (serverId) payload.entry_id = serverId;
      }
    }

    let response;
    try {
      response = await api.syncOperations([payload]);
    } catch (error) {
      return {
        outcome: isNetworkError(error) ? "network" : "error",
        op: {
          ...op,
          status: isNetworkError(error) ? op.status : "error",
          attempts: (Number(op.attempts) || 0) + 1,
          last_error: error.message || "Falha ao contatar o servidor."
        }
      };
    }

    const result = response && Array.isArray(response.results) ? response.results[0] : null;
    if (!result) {
      return {
        outcome: "error",
        op: { ...op, status: "error", last_error: "Resposta inválida do servidor." }
      };
    }

    if (result.status === "accepted" || result.status === "duplicated") {
      if (result.entry && result.entry.client_id) {
        await mapEntryClient(result.entry.client_id, result.entry.id);
      }

      // Se o servidor confirmou uma versão antiga desta operação (resposta perdida
      // e o usuário voltou a editar), envia a diferença como uma nova edição.
      const confirmed = result.entry;
      const canFollowUp = confirmed && !confirmed.deleted_at &&
        (op.type === "create" || op.type === "update") &&
        !entryDataMatches(op.data, confirmed);
      if (canFollowUp) {
        const followUp = {
          ...op,
          op_id: offline.uuid(),
          type: "update",
          entry_id: confirmed.id,
          base_revision: Number(confirmed.revision) || 1,
          status: "pending",
          attempts: 0,
          last_error: null,
          conflict: null
        };
        await offline.deleteOp(op.op_id);
        await offline.putOp(followUp);
        return pushEntryOperation(followUp);
      }

      await offline.deleteOp(op.op_id);
      return { outcome: "done", result };
    }

    if (result.status === "conflict") {
      return {
        outcome: "conflict",
        op: {
          ...op,
          status: "conflict",
          last_error: result.message || "Conflito de edição.",
          conflict: {
            code: result.code || "CONFLICT",
            message: result.message || "Conflito de edição.",
            server_entry: result.entry || null
          }
        }
      };
    }

    return {
      outcome: "error",
      op: {
        ...op,
        status: "error",
        attempts: (Number(op.attempts) || 0) + 1,
        last_error: result.message || result.code || "Erro ao sincronizar."
      }
    };
  }

  async function pushPhotoOperation(op) {
    const record = await offline.getPhoto(op.photo_id);
    if (!record) {
      await offline.deleteOp(op.op_id);
      return { outcome: "done" };
    }

    const entryId = await resolveServerEntryId(op.client_id);
    if (!entryId) {
      return {
        outcome: "waiting",
        op: {
          ...op,
          last_error: "Aguardando o lançamento ser confirmado no servidor.",
          attempts: (Number(op.attempts) || 0) + 1
        }
      };
    }

    try {
      const file = new File([record.blob], record.name, { type: record.type || "image/jpeg" });
      await api.savePhoto(entryId, file, op.photo_id);
      await offline.removePhotoOp(op.photo_id);
      return { outcome: "done" };
    } catch (error) {
      const network = isNetworkError(error);
      return {
        outcome: network ? "network" : "error",
        op: {
          ...op,
          status: network ? op.status : "error",
          attempts: (Number(op.attempts) || 0) + 1,
          last_error: error.message || "Falha ao enviar a foto."
        }
      };
    }
  }

  async function syncPending({ manual = false } = {}) {
    if (!offline) return { skipped: true };
    if (syncPromise) return syncPromise;
    if (state.serverOnline === false || !navigator.onLine) {
      if (manual) {
        showToast("Sem conexão", "As operações continuam guardadas neste aparelho.", "warning");
        renderOfflineQueue();
      }
      return { offline: true };
    }

    syncPromise = (async () => {
      state.syncing = true;
      updateSyncBadge();
      const ops = await offline.listOps();
      let changed = false;
      let conflicts = 0;
      let errors = 0;
      let networkStopped = false;
      let attempted = 0;

      for (const op of ops) {
        if (op.status === "conflict") continue;
        if (op.status === "error" && !manual) continue;
        attempted += 1;

        let outcome;
        if (op.type === "photo") {
          outcome = await pushPhotoOperation(op);
        } else {
          outcome = await pushEntryOperation(op);
        }

        if (outcome.outcome === "done") {
          changed = true;
        } else if (outcome.outcome === "waiting") {
          await offline.putOp(outcome.op);
        } else if (outcome.outcome === "conflict") {
          conflicts += 1;
          await offline.putOp(outcome.op);
        } else if (outcome.outcome === "error") {
          errors += 1;
          await offline.putOp(outcome.op);
        } else if (outcome.outcome === "network") {
          await offline.putOp(outcome.op);
          networkStopped = true;
          break;
        }
      }

      const now = new Date().toISOString();
      if (attempted > 0) {
        state.lastSyncAt = now;
        await offline.patchMeta({ lastSyncAt: now });
      }

      if (changed && !networkStopped) {
        try {
          await loadData();
        } catch (_) {
          await refreshQueueAndRender();
        }
      } else {
        await refreshQueueAndRender();
      }

      const pendingConflicts = state.queue.filter((op) => op.status === "conflict").length;
      state.syncing = false;
      updateSyncBadge();

      if (manual) {
        if (networkStopped) {
          showToast("Sincronização interrompida", "Sem conexão. As operações restantes continuam na fila.", "warning");
        } else if (conflicts || pendingConflicts) {
          showToast("Conflito de edição", `${conflicts || pendingConflicts} lançamento(s) precisam da sua decisão na fila offline.`, "warning");
        } else if (errors) {
          showToast("Algumas operações falharam", `${errors} item(ns) continuam na fila com erro.`, "error");
        } else if (!attempted) {
          showToast("Nada para sincronizar", "A fila não tem operações pendentes.", "success");
        } else {
          showToast("Fila sincronizada", "Todas as operações confirmadas pelo servidor.", "success");
        }
      } else if (conflicts) {
        showToast("Conflito de edição", "Abra Dados → Fila offline para escolher a versão que deve valer.", "warning");
      } else if (changed && !networkStopped) {
        showToast("Sincronizado", "As operações guardadas foram enviadas ao servidor.", "success");
      }

      return { changed, conflicts, errors, networkStopped };
    })().finally(() => {
      syncPromise = null;
      state.syncing = false;
      updateSyncBadge();
    });

    return syncPromise;
  }

  async function resolveConflict(opId, choice) {
    const op = await offline.getOp(opId);
    if (!op) return;

    if (choice === "server" || (op.conflict && op.conflict.code === "DELETED")) {
      await offline.deleteOp(opId);
      await refreshQueueAndRender();
      if (state.serverOnline !== false) {
        try {
          await loadData();
        } catch (_) {}
      }
      showToast("Versão do servidor mantida", "A alteração feita neste aparelho foi descartada.", "warning");
      return;
    }

    const serverEntry = op.conflict && op.conflict.server_entry;
    const next = {
      ...op,
      op_id: offline.uuid(),
      status: "pending",
      base_revision: Number(serverEntry && serverEntry.revision) || Number(op.base_revision) || 1,
      attempts: 0,
      last_error: null,
      conflict: null
    };
    await offline.deleteOp(opId);
    await offline.putOp(next);
    await refreshQueueAndRender();
    syncPending({ manual: true });
  }

  async function retryOperation(opId) {
    const op = await offline.getOp(opId);
    if (!op) return;
    await offline.deleteOp(opId);
    await offline.putOp({ ...op, op_id: offline.uuid(), status: "pending", attempts: 0, last_error: null, conflict: null });
    await refreshQueueAndRender();
    syncPending({ manual: true });
  }

  async function discardOperation(opId) {
    const confirmed = await confirmAction({
      title: "Descartar operação?",
      message: "Esta alteração feita no aparelho será perdida e não será enviada ao servidor.",
      confirmText: "Descartar"
    });
    if (!confirmed) return;
    await offline.deleteOp(opId);
    await refreshQueueAndRender();
    showToast("Operação descartada", "A fila foi atualizada.", "warning");
  }

  async function exportPendingQueue() {
    try {
      if (!offline) throw new Error("Armazenamento offline indisponível.");
      const data = await offline.exportPending();
      if (!data.operations.length) {
        showToast("Nada para exportar", "A fila offline está vazia.", "warning");
        return;
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const stamp = new Date().toISOString().slice(0, 10);
      window.AGXExport.downloadBlob(blob, `agx-pendencias-${stamp}.json`);
      showToast("Pendências exportadas", `${data.operations.length} operação(ões) e ${data.photos.length} foto(s) no arquivo.`);
    } catch (error) {
      showToast("Não foi possível exportar", error.message, "error");
    }
  }

  function switchView(view, updateHash = true) {
    if (!VIEW_META[view]) view = "escala";
    state.view = view;
    $$(".view").forEach((section) => section.classList.toggle("active", section.dataset.view === view));
    $$("[data-nav]").forEach((button) => {
      const active = button.dataset.nav === view;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    $("#page-title").textContent = VIEW_META[view].title;
    $("#page-eyebrow").textContent = VIEW_META[view].eyebrow;
    if (view === "dados") loadHealth();
    if (updateHash) history.replaceState(null, "", `#${view}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderStats() {
    const today = toISO(new Date());
    const todayCount = state.entries.filter((entry) => entry.date === today).length;
    const weekStart = startOfWeek(new Date());
    const weekEnd = addDays(weekStart, 6);
    const weekCount = state.entries.filter((entry) => {
      const date = parseISO(entry.date);
      return date >= weekStart && date <= weekEnd;
    }).length;

    $("#stat-today").textContent = todayCount;
    $("#stat-projects").textContent = state.projects.length;
    $("#stat-week").textContent = weekCount;
    $("#stat-photos").textContent = state.photoMeta.length;
  }

  function renderProjectFilter() {
    const select = $("#project-filter");
    const current = state.filterProjectId;
    select.innerHTML = '<option value="">Todas as obras</option>' + state.projects.map((project) =>
      `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`
    ).join("");
    select.value = current;
  }

  function renderProjectSelect() {
    const select = $("#entry-project");
    const current = select.value;
    select.innerHTML = '<option value="">Selecione uma obra</option>' + state.projects.map((project) =>
      `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`
    ).join("");
    if (state.projects.some((project) => project.id === current)) select.value = current;
  }

  function renderProjects() {
    const container = $("#projects-grid");
    if (!state.projects.length) {
      container.innerHTML = `
        <div class="empty-state full-card">
          <div>
            <span class="empty-state-icon">${ICONS.building}</span>
            <h3>Cadastre sua primeira obra</h3>
            <p>Crie obras com endereço e uma cor de identificação para reconhecer cada escala rapidamente.</p>
            <button class="primary-button" type="button" data-empty-add-project>${ICONS.plus} Nova obra</button>
          </div>
        </div>
      `;
      const button = $("[data-empty-add-project]", container);
      if (button) button.addEventListener("click", () => openProjectModal());
      return;
    }

    container.innerHTML = state.projects.map((project) => {
      const color = safeColor(project.color);
      const projectEntries = state.entries.filter((entry) => entry.projectId === project.id);
      const photoCount = projectEntries.reduce((total, entry) => total + (state.photoCountByEntry.get(entry.id) || 0), 0);
      return `
        <article class="project-card" style="--project-color:${color}">
          <div class="project-card-top">
            <span class="project-color-icon">${ICONS.building}</span>
            <div class="project-menu">
              <button class="icon-button" type="button" data-edit-project="${escapeHtml(project.id)}" aria-label="Editar ${escapeHtml(project.name)}" title="Editar">${ICONS.edit}</button>
              <button class="icon-button" type="button" data-delete-project="${escapeHtml(project.id)}" aria-label="Excluir ${escapeHtml(project.name)}" title="Excluir">${ICONS.trash}</button>
            </div>
          </div>
          <h3>${escapeHtml(project.name)}</h3>
          <p class="project-address">${ICONS.pin}<span>${escapeHtml(project.address || "Endereço não informado")}</span></p>
          <p class="project-notes">${escapeHtml(project.notes || "Sem observações ou contato.")}</p>
          <div class="project-card-footer">
            <span><strong>${projectEntries.length}</strong> ${projectEntries.length === 1 ? "serviço" : "serviços"}</span>
            <span><strong>${photoCount}</strong> ${photoCount === 1 ? "foto" : "fotos"}</span>
          </div>
        </article>
      `;
    }).join("");
  }

  function movePeriod(direction) {
    const current = parseISO(state.anchorDate);
    if (state.mode === "day") {
      state.anchorDate = toISO(addDays(current, direction));
    } else if (state.mode === "week") {
      state.anchorDate = toISO(addDays(current, direction * 7));
    } else {
      const next = new Date(current.getFullYear(), current.getMonth() + direction, 1, 12);
      state.anchorDate = toISO(next);
    }
    renderSchedule();
  }

  function renderSchedule() {
    const container = $("#schedule-container");
    const date = parseISO(state.anchorDate);
    updatePeriodLabel(date);
    if (state.mode === "day") renderDaySchedule(container, date);
    else if (state.mode === "week") renderWeekSchedule(container, date);
    else renderMonthSchedule(container, date);
  }

  function updatePeriodLabel(date) {
    let label = "";
    if (state.mode === "day") label = capitalize(formatLongDate(state.anchorDate));
    else if (state.mode === "week") label = capitalize(formatWeekRange(date));
    else label = capitalize(formatMonthYear(date));
    $("#period-label").textContent = label;
  }

  function renderDaySchedule(container, date) {
    const isoDate = toISO(date);
    const entries = entriesForDate(isoDate);
    const breakdown = new Map();
    entries.forEach((entry) => breakdown.set(entry.projectId, (breakdown.get(entry.projectId) || 0) + 1));

    const cards = entries.map((entry) => renderEntryCard(entry)).join("");
    const empty = entries.length ? "" : `
      <div class="empty-state">
        <div>
          <span class="empty-state-icon">${ICONS.calendar}</span>
          <h3>Nenhum serviço neste dia</h3>
          <p>Adicione um agendamento para transformar este dia em uma escala clara e organizada.</p>
          <button class="primary-button" type="button" data-edit-entry="new" data-new-date="${isoDate}">${ICONS.plus} Nova entrada</button>
        </div>
      </div>
    `;

    container.innerHTML = `
      <div class="day-layout">
        <section class="day-agenda">
          <div class="day-heading">
            <span class="day-number"><strong>${date.getDate()}</strong><small>${new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "")}</small></span>
            <div class="day-heading-copy">
              <h3>${capitalize(new Intl.DateTimeFormat("pt-BR", { weekday: "long" }).format(date))}</h3>
              <p>${formatDateBR(isoDate)} • ${entries.length} ${entries.length === 1 ? "serviço" : "serviços"}</p>
            </div>
          </div>
          <div class="entry-list">${cards}</div>
          ${empty}
        </section>
        <aside class="day-summary glass-panel">
          <h3>Resumo do dia</h3>
          <div class="day-summary-stat"><strong>${entries.length}</strong><span>${entries.length === 1 ? "serviço agendado" : "serviços agendados"}</span></div>
          <div class="project-breakdown">
            ${Array.from(breakdown.entries()).map(([projectId, count]) => {
              const project = projectById(projectId);
              return `<div class="breakdown-item" style="--project-color:${safeColor(project.color)}"><span class="breakdown-color"></span><span>${escapeHtml(project.name)}</span><span>${count}</span></div>`;
            }).join("") || '<div class="breakdown-item">Sem obras neste dia</div>'}
          </div>
        </aside>
      </div>
    `;
  }

  function renderEntryCard(entry) {
    const project = projectById(entry.projectId);
    const color = safeColor(project.color);
    const photoCount = state.photoCountByEntry.get(entry.id) || 0;
    const syncState = entry.pending
      ? entry.opStatus === "conflict"
        ? '<span class="entry-sync conflict">Conflito</span>'
        : entry.opStatus === "error"
          ? '<span class="entry-sync error">Erro ao enviar</span>'
          : '<span class="entry-sync pending">Pendente</span>'
      : "";
    return `
      <article class="entry-card" style="--project-color:${color}">
        <div class="entry-time">
          <strong>${escapeHtml(entry.shift || "Horário a definir")}</strong>
          <span>${entry.shift ? "Turno" : "Serviço"}</span>
        </div>
        <div class="entry-main">
          <span class="project-badge">${escapeHtml(project.name)}</span>
          ${syncState}
          <h3>${escapeHtml(entry.notes || "Serviço programado")}</h3>
          <p>${escapeHtml(entry.notes || "Sem observações rápidas para este serviço.")}</p>
          <div class="entry-meta">
            <span>${ICONS.pin}${escapeHtml(project.address || "Endereço não informado")}</span>
            ${photoCount ? `<span>${ICONS.camera}${photoCount} ${photoCount === 1 ? "foto" : "fotos"}</span>` : ""}
          </div>
        </div>
        <div class="entry-actions">
          <button class="icon-button" type="button" data-edit-entry="${escapeHtml(entry.id)}" aria-label="Editar entrada" title="Editar entrada">${ICONS.edit}</button>
        </div>
      </article>
    `;
  }

  function renderWeekSchedule(container, date) {
    const start = startOfWeek(date);
    const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    const today = toISO(new Date());

    container.innerHTML = `<div class="week-grid">${days.map((day) => {
      const isoDate = toISO(day);
      const entries = entriesForDate(isoDate);
      return `
        <section class="week-day ${isoDate === today ? "today" : ""}">
          <header class="week-day-header">
            <span>${new Intl.DateTimeFormat("pt-BR", { weekday: "short" }).format(day).replace(".", "")}</span>
            <strong>${day.getDate()}</strong>
          </header>
          ${entries.length ? entries.map((entry) => {
            const project = projectById(entry.projectId);
            const photoCount = state.photoCountByEntry.get(entry.id) || 0;
            return `
              <button class="week-entry" type="button" data-edit-entry="${escapeHtml(entry.id)}" style="--project-color:${safeColor(project.color)}">
                <strong>${escapeHtml(project.name)}</strong>
                <span>${escapeHtml(entry.shift || "Horário a definir")}</span>
                ${photoCount ? `<span class="week-photo-count">${ICONS.camera} ${photoCount}</span>` : ""}
              </button>
            `;
          }).join("") : '<div class="week-empty">Livre</div>'}
        </section>
      `;
    }).join("")}</div>`;
  }

  function renderMonthSchedule(container, date) {
    const first = startOfMonth(date);
    const gridStart = startOfWeek(first);
    const days = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
    const month = date.getMonth();
    const today = toISO(new Date());

    container.innerHTML = `
      <div class="month-calendar">
        <div class="month-weekdays">${["seg", "ter", "qua", "qui", "sex", "sáb", "dom"].map((day) => `<span>${day}</span>`).join("")}</div>
        <div class="month-grid">
          ${days.map((day) => {
            const isoDate = toISO(day);
            const entries = entriesForDate(isoDate);
            const outside = day.getMonth() !== month;
            const visibleEntries = entries.slice(0, 3);
            return `
              <div class="month-day ${outside ? "outside" : ""} ${isoDate === today ? "today" : ""}">
                <button class="month-day-number" type="button" data-open-day="${isoDate}" aria-label="Abrir ${formatDateBR(isoDate)}">${day.getDate()}</button>
                ${visibleEntries.map((entry) => {
                  const project = projectById(entry.projectId);
                  return `<button class="month-entry" type="button" data-edit-entry="${escapeHtml(entry.id)}" style="--project-color:${safeColor(project.color)}" title="${escapeHtml(project.name)} — ${escapeHtml(entry.shift || "Horário a definir")}">${escapeHtml(project.name)}</button>`;
                }).join("")}
                ${entries.length > 3 ? `<button class="month-more" type="button" data-open-day="${isoDate}">+${entries.length - 3} mais</button>` : ""}
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  function renderColorPalette() {
    const palette = $("#color-palette");
    palette.innerHTML = PALETTE.map((color) =>
      `<button class="color-swatch" type="button" style="--swatch:${color}" data-color="${color}" aria-label="Usar cor ${color}"></button>`
    ).join("");
    palette.addEventListener("click", (event) => {
      const swatch = event.target.closest("[data-color]");
      if (!swatch) return;
      $("#project-color").value = swatch.dataset.color;
      $("#project-color-value").textContent = swatch.dataset.color.toUpperCase();
      updatePaletteSelection(swatch.dataset.color);
    });
    updatePaletteSelection($("#project-color").value);
  }

  function updatePaletteSelection(color) {
    $$(".color-swatch").forEach((swatch) => {
      swatch.classList.toggle("active", swatch.dataset.color.toLowerCase() === String(color).toLowerCase());
    });
  }

  function openProjectModal(projectId) {
    const form = $("#project-form");
    form.reset();
    $("#project-id").value = "";
    $("#project-color").value = "#4f8cff";
    $("#project-color-value").textContent = "#4F8CFF";
    updatePaletteSelection("#4f8cff");
    $("#project-dialog-title").textContent = "Nova obra";

    if (projectId) {
      const project = state.projects.find((item) => item.id === projectId);
      if (!project) return;
      $("#project-id").value = project.id;
      $("#project-name").value = project.name || "";
      $("#project-address").value = project.address || "";
      $("#project-color").value = safeColor(project.color);
      $("#project-color-value").textContent = safeColor(project.color).toUpperCase();
      $("#project-notes").value = project.notes || "";
      $("#project-dialog-title").textContent = "Editar obra";
      updatePaletteSelection(project.color);
    }

    openDialog($("#project-dialog"));
    setTimeout(() => $("#project-name").focus(), 50);
  }

  async function saveProject(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const submitButton = $("#project-submit");
    submitButton.disabled = true;

    try {
      const id = $("#project-id").value;
      await api.saveProject({
        id: id || undefined,
        name: $("#project-name").value,
        address: $("#project-address").value,
        color: safeColor($("#project-color").value),
        notes: $("#project-notes").value
      });
      closeDialog($("#project-dialog"));
      await loadData();
      showToast(id ? "Obra atualizada" : "Obra cadastrada", "As informações foram salvas no servidor.");
    } catch (error) {
      console.error(error);
      showToast("Não foi possível salvar", error.message, "error");
    } finally {
      submitButton.disabled = false;
    }
  }

  async function deleteProject(projectId) {
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) return;
    const entryCount = state.entries.filter((entry) => entry.projectId === projectId).length;
    const confirmed = await confirmAction({
      title: "Excluir obra?",
      message: `“${project.name}” será removida${entryCount ? `, junto com ${entryCount} ${entryCount === 1 ? "entrada" : "entradas"} da escala e seus anexos` : ""}. Esta ação não pode ser desfeita.`,
      confirmText: "Excluir obra"
    });
    if (!confirmed) return;

    try {
      await api.deleteProject(projectId);
      await loadData();
      showToast("Obra excluída", "Os dados relacionados foram removidos do servidor.", "warning");
    } catch (error) {
      showToast("Não foi possível excluir", error.message, "error");
    }
  }

  // ---------- Fase 2B: modelos, sugestões, duplicar dia e ditado ----------
  function mergePendingTemplates(serverTemplates, cachedTemplates) {
    const list = Array.isArray(serverTemplates) ? serverTemplates.slice() : [];
    const seen = new Set(list.map((template) => template.clientId).filter(Boolean));
    const candidates = Array.isArray(cachedTemplates) ? cachedTemplates : [];
    const pending = candidates.filter((template) => template && template.pendingSync && template.clientId && !seen.has(template.clientId));
    return [...pending, ...list];
  }

  async function persistTemplates() {
    if (!offline) return;
    try {
      await offline.setCache("templates", state.templates);
    } catch (error) {
      console.warn("[AGX] Não foi possível guardar os modelos no aparelho:", error);
    }
  }

  async function flushPendingTemplates() {
    if (!offline || state.serverOnline === false || !navigator.onLine) return;
    const pending = state.templates.filter((template) => template.pendingSync);
    if (!pending.length) return;
    let changed = false;
    for (const template of pending) {
      try {
        const saved = await api.saveTemplate(template);
        const index = state.templates.findIndex((item) => item.clientId === template.clientId);
        if (index >= 0) {
          state.templates[index] = { ...saved, pendingSync: false };
          changed = true;
        }
      } catch (error) {
        console.warn("[AGX] Modelo ainda não sincronizado:", error);
        break;
      }
    }
    if (changed) {
      await persistTemplates();
      renderEntryTemplates();
    }
  }

  function renderEntryTemplates() {
    const container = $("#entry-templates");
    if (!container) return;
    if (!state.templates.length) {
      container.innerHTML = '<p class="template-empty">Nenhum modelo salvo. Preencha turno ou descrição e use “Salvar modelo”.</p>';
      return;
    }
    container.innerHTML = state.templates.map((template) => {
      const key = template.clientId || template.id;
      return `
        <span class="template-chip ${template.pendingSync ? "pending" : ""}">
          <button type="button" data-apply-template="${escapeHtml(key)}" title="Aplicar modelo">${escapeHtml(template.name || template.notes || template.shift)}</button>
          <button type="button" class="template-remove" data-delete-template="${escapeHtml(key)}" aria-label="Excluir modelo ${escapeHtml(template.name || "")}">×</button>
        </span>
      `;
    }).join("");
  }

  function applyTemplate(key) {
    const template = state.templates.find((item) => (item.clientId || item.id) === key);
    if (!template) return;
    if (template.projectId) {
      $("#entry-project").value = template.projectId;
    }
    $("#entry-shift").value = template.shift || "";
    $("#entry-notes").value = template.notes || "";
    renderNotesSuggestions();
    showToast("Modelo aplicado", `“${template.name || template.notes || template.shift}” preenchido no formulário.`);
  }

  async function saveTemplateFromForm() {
    try {
      if (!offline) throw new Error("O armazenamento local não está disponível neste navegador.");
      const projectId = $("#entry-project").value;
      const shift = $("#entry-shift").value.trim();
      const notes = $("#entry-notes").value.trim();
      if (!shift && !notes) {
        showToast("Modelo vazio", "Preencha o turno ou a descrição antes de salvar o modelo.", "warning");
        return;
      }
      const now = new Date().toISOString();
      const template = {
        id: `local-${offline.uuid()}`,
        clientId: offline.uuid(),
        name: notes ? notes.slice(0, 40) : shift.slice(0, 40),
        projectId,
        shift,
        notes,
        createdAt: now,
        updatedAt: now,
        pendingSync: true
      };
      state.templates.unshift(template);
      await persistTemplates();
      renderEntryTemplates();

      if (state.serverOnline === false) {
        showToast("Modelo salvo no aparelho", "Ele será enviado ao servidor quando a conexão voltar.", "warning");
        return;
      }
      try {
        const saved = await api.saveTemplate(template);
        const index = state.templates.findIndex((item) => item.clientId === template.clientId);
        if (index >= 0) state.templates[index] = { ...saved, pendingSync: false };
        await persistTemplates();
        renderEntryTemplates();
        showToast("Modelo salvo", "Disponível neste aparelho e no servidor para uso com um toque.");
      } catch (error) {
        showToast("Modelo salvo no aparelho", `O servidor não respondeu agora: ${error.message}`, "warning");
      }
    } catch (error) {
      showToast("Não foi possível salvar o modelo", error.message, "error");
    }
  }

  async function deleteTemplateByKey(key) {
    const index = state.templates.findIndex((item) => (item.clientId || item.id) === key);
    if (index < 0) return;
    const template = state.templates[index];
    const confirmed = await confirmAction({
      title: "Excluir modelo?",
      message: `“${template.name || template.notes || template.shift}” será removido do aparelho${template.pendingSync ? "" : " e do servidor"}.`,
      confirmText: "Excluir modelo"
    });
    if (!confirmed) return;

    if (!template.pendingSync && state.serverOnline !== false) {
      try {
        await api.deleteTemplate(template.id);
      } catch (error) {
        showToast("Não foi possível excluir", error.message, "error");
        return;
      }
    }
    state.templates.splice(index, 1);
    await persistTemplates();
    renderEntryTemplates();
    showToast("Modelo excluído", "A lista de modelos foi atualizada.", "warning");
  }

  function renderNotesSuggestions() {
    const container = $("#entry-notes-suggestions");
    if (!container) return;
    const projectId = $("#entry-project").value;
    const current = $("#entry-notes").value.trim().toLowerCase();
    const seen = new Set();
    const suggestions = [];

    const push = (text) => {
      const value = String(text || "").trim();
      if (!value || value.toLowerCase() === current) return;
      const key = value.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      suggestions.push(value);
    };

    state.templates
      .filter((template) => !projectId || !template.projectId || template.projectId === projectId)
      .forEach((template) => push(template.notes || template.shift));

    state.entries
      .slice()
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
      .forEach((entry) => {
        if (projectId && entry.projectId !== projectId) return;
        push(entry.notes);
      });

    const visible = suggestions.slice(0, 6);
    if (!visible.length) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = visible.map((text) =>
      `<button class="suggestion-chip" type="button" data-notes-suggestion="${escapeHtml(text)}" title="Acrescentar à observação">${escapeHtml(text)}</button>`
    ).join("");
  }

  function applyNotesSuggestion(text) {
    const notes = $("#entry-notes");
    const value = String(text || "").trim();
    if (!value) return;
    notes.value = notes.value.trim() ? `${notes.value.trim()} ${value}` : value;
    notes.focus();
    notes.dispatchEvent(new Event("input"));
    renderNotesSuggestions();
  }

  function getSpeechRecognition() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function stopDictation() {
    if (state.recognition) {
      try { state.recognition.stop(); } catch (_) {}
    }
    state.dictationActive = false;
    const button = $("#entry-dictate");
    if (button) {
      button.classList.remove("active");
      button.setAttribute("aria-pressed", "false");
    }
  }

  function setupDictation() {
    const button = $("#entry-dictate");
    if (!button) return;
    const SpeechRecognition = getSpeechRecognition();
    if (!SpeechRecognition) {
      button.hidden = true;
      return;
    }
    button.hidden = false;
    button.addEventListener("click", () => {
      if (state.dictationActive) {
        stopDictation();
        return;
      }
      const recognition = new SpeechRecognition();
      recognition.lang = "pt-BR";
      recognition.interimResults = false;
      recognition.continuous = false;

      recognition.onstart = () => {
        state.recognition = recognition;
        state.dictationActive = true;
        button.classList.add("active");
        button.setAttribute("aria-pressed", "true");
        button.title = "Parar ditado";
      };
      recognition.onresult = (event) => {
        let text = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          if (event.results[index].isFinal) text += ` ${event.results[index][0].transcript}`;
        }
        text = text.trim();
        if (!text) return;
        const notes = $("#entry-notes");
        notes.value = notes.value.trim() ? `${notes.value.trim()} ${text}` : text;
        notes.dispatchEvent(new Event("input"));
        renderNotesSuggestions();
      };
      recognition.onerror = (event) => {
        const messages = {
          "not-allowed": "Permita o uso do microfone nas configurações do navegador.",
          "service-not-allowed": "O ditado não está disponível neste navegador.",
          "no-speech": "Nenhuma fala foi detectada. Tente novamente.",
          "audio-capture": "Microfone não encontrado neste aparelho.",
          network: "O reconhecimento de voz precisa de conexão."
        };
        if (event.error !== "aborted") {
          showToast("Ditado indisponível", messages[event.error] || "Não foi possível ouvir. Tente novamente.", "warning");
        }
      };
      recognition.onend = () => {
        state.recognition = null;
        state.dictationActive = false;
        button.classList.remove("active");
        button.setAttribute("aria-pressed", "false");
        button.title = "Ditar observação";
      };

      try {
        recognition.start();
      } catch (error) {
        showToast("Ditado indisponível", error.message || "Não foi possível iniciar o microfone.", "warning");
      }
    });
  }

  function updateDuplicatePreview() {
    const origin = $("#duplicate-origin").value;
    const destination = $("#duplicate-destination").value;
    const originEntries = state.entries.filter((entry) => entry.date === origin);
    const destinationEntries = state.entries.filter((entry) => entry.date === destination);
    const repeated = originEntries.filter((source) => destinationEntries.some((target) =>
      target.projectId === source.projectId &&
      String(target.shift || "") === String(source.shift || "") &&
      String(target.notes || "") === String(source.notes || "")
    )).length;

    $("#duplicate-preview").textContent = originEntries.length
      ? `${originEntries.length} ${originEntries.length === 1 ? "lançamento será copiado" : "lançamentos serão copiados"} de ${formatDateBR(origin)} para ${formatDateBR(destination)}. As fotos não são duplicadas.`
      : `Nenhum lançamento encontrado em ${formatDateBR(origin)}.`;

    const warning = $("#duplicate-warning");
    if (repeated) {
      warning.hidden = false;
      warning.textContent = `Atenção: ${repeated} ${repeated === 1 ? "lançamento igual já existe" : "lançamentos iguais já existem"} no destino. Você pode continuar, mas ficarão duplicados.`;
    } else {
      warning.hidden = true;
      warning.textContent = "";
    }

    const confirm = $("#duplicate-confirm");
    if (confirm) confirm.disabled = !origin || !destination || origin === destination || !originEntries.length;
  }

  function openDuplicateDay() {
    const origin = state.anchorDate || toISO(new Date());
    $("#duplicate-origin").value = origin;
    $("#duplicate-destination").value = toISO(addDays(parseISO(origin), 1));
    updateDuplicatePreview();
    openDialog($("#duplicate-dialog"));
  }

  async function confirmDuplicateDay(event) {
    event.preventDefault();
    if (!offline) {
      showToast("Armazenamento indisponível", "Não é possível duplicar sem o banco local do navegador.", "error");
      return;
    }
    const origin = $("#duplicate-origin").value;
    const destination = $("#duplicate-destination").value;
    if (!origin || !destination || origin === destination) {
      showToast("Datas inválidas", "Escolha uma origem e um destino diferentes.", "warning");
      return;
    }
    const sources = state.entries.filter((entry) => entry.date === origin);
    if (!sources.length) {
      showToast("Nada para duplicar", "O dia de origem não tem lançamentos.", "warning");
      return;
    }

    const confirmed = await confirmAction({
      title: "Duplicar dia?",
      message: `${sources.length} ${sources.length === 1 ? "lançamento será criado" : "lançamentos serão criados"} em ${formatDateBR(destination)} como novos registros. As fotos não serão copiadas.`,
      confirmText: "Duplicar agora",
      danger: false
    });
    if (!confirmed) return;

    const button = $("#duplicate-confirm");
    button.disabled = true;
    try {
      for (const source of sources) {
        await offline.queueCreate({
          clientId: offline.uuid(),
          date: destination,
          projectId: source.projectId,
          shift: source.shift,
          notes: source.notes
        });
      }
      closeDialog($("#duplicate-dialog"));
      await refreshQueueAndRender();
      state.anchorDate = destination;
      renderSchedule();
      showToast(
        "Dia duplicado",
        `${sources.length} ${sources.length === 1 ? "novo lançamento" : "novos lançamentos"} em ${formatDateBR(destination)}.`,
        "success"
      );
      if (state.serverOnline !== false) await syncPending({ manual: false });
    } catch (error) {
      showToast("Não foi possível duplicar", error.message, "error");
    } finally {
      button.disabled = false;
    }
  }


  async function openEntryModal(entryId) {
    if (!state.projects.length) {
      showToast("Cadastre uma obra primeiro", "A escala precisa de uma obra para identificar o serviço.", "warning");
      openProjectModal();
      return;
    }

    stopDictation();
    $("#entry-form").reset();
    $("#entry-id").value = "";
    $("#delete-entry").hidden = true;
    $("#entry-dialog-title").textContent = "Nova entrada";
    state.entryPhotos = [];
    state.removedPhotoIds.clear();
    state.removedLocalPhotoIds.clear();
    revokeEntryPhotoUrls();
    renderEntryTemplates();

    if (entryId && entryId !== "new") {
      const entry = state.entries.find((item) => item.id === entryId);
      if (!entry) return;
      $("#entry-id").value = entry.id;
      $("#entry-date").value = entry.date;
      $("#entry-project").value = entry.projectId;
      $("#entry-shift").value = entry.shift || "";
      $("#entry-notes").value = entry.notes || "";
      $("#entry-dialog-title").textContent = "Editar entrada";
      $("#delete-entry").hidden = false;

      const photoItems = [];
      const isLocal = entry.local || String(entry.id).startsWith("local-");
      if (!isLocal) {
        try {
          const photos = await api.listPhotosForEntry(entry.id);
          photos.forEach((photo) => {
            state.pendingImageUrls.add(photo.url);
            photoItems.push({
              existingId: photo.id,
              tempId: photo.id,
              blob: null,
              name: photo.name,
              previewUrl: photo.url,
              existing: true,
              serverUrl: photo.url
            });
          });
        } catch (error) {
          showToast("Anexos indisponíveis", error.message, "error");
        }
      }

      if (offline && entry.clientId) {
        try {
          const queued = await offline.listPhotosForEntry(entry.clientId);
          queued.forEach((record) => {
            const previewUrl = URL.createObjectURL(record.blob);
            state.pendingImageUrls.add(previewUrl);
            photoItems.push({
              localPhotoId: record.photo_id,
              tempId: record.photo_id,
              blob: null,
              name: record.name,
              previewUrl,
              existing: true,
              local: true
            });
          });
        } catch (error) {
          console.warn("[AGX] Fotos locais indisponíveis:", error);
        }
      }

      state.entryPhotos = photoItems;
      renderPhotoList();
    } else {
      const selectedDate = $("#schedule-container [data-new-date]");
      $("#entry-date").value = selectedDate ? selectedDate.dataset.newDate : state.anchorDate;
      if (state.filterProjectId) $("#entry-project").value = state.filterProjectId;
      renderPhotoList();
    }

    openDialog($("#entry-dialog"));
    renderNotesSuggestions();
    setTimeout(() => $("#entry-date").focus(), 50);
  }

  async function saveEntry(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const submitButton = $("#entry-submit");
    submitButton.disabled = true;

    try {
      if (!offline) {
        throw new Error("O armazenamento offline não está disponível neste navegador.");
      }

      const id = $("#entry-id").value;
      const data = {
        date: $("#entry-date").value,
        projectId: $("#entry-project").value,
        shift: $("#entry-shift").value,
        notes: $("#entry-notes").value
      };
      const newPhotos = state.entryPhotos.filter((photo) => !photo.existing && photo.blob);
      const oversize = newPhotos.find((photo) => photo.blob.size > offline.MAX_PHOTO_BYTES);
      if (oversize) {
        const mb = (offline.MAX_PHOTO_BYTES / (1024 * 1024)).toFixed(0);
        throw new Error(`A foto “${oversize.name}” tem mais de ${mb} MB. Escolha uma imagem menor.`);
      }

      let entry = null;
      let clientId = "";
      let createdLocally = false;

      if (id) {
        entry = state.entries.find((item) => item.id === id);
        if (!entry) throw new Error("Lançamento não encontrado.");
        clientId = entry.clientId || offline.uuid();
        await offline.queueUpdate({ ...entry, clientId }, data);
      } else {
        clientId = offline.uuid();
        await offline.queueCreate({ clientId, ...data });
        createdLocally = true;
      }

      try {
        for (const photo of newPhotos) {
          await offline.queuePhoto(clientId, photo);
        }
      } catch (photoError) {
        if (createdLocally) {
          await offline.removePhotosForEntry(clientId);
          const ops = await offline.listOps();
          const createOp = ops.find((op) => op.type === "create" && op.client_id === clientId);
          if (createOp) await offline.deleteOp(createOp.op_id);
        }
        throw photoError;
      }

      for (const localPhotoId of state.removedLocalPhotoIds) {
        await offline.removePhotoOp(localPhotoId);
      }

      if (state.removedPhotoIds.size) {
        const serverEntry = entry && !entry.local && !String(entry.id).startsWith("local-") ? entry : null;
        if (!serverEntry || state.serverOnline === false) {
          showToast(
            "Fotos mantidas",
            "Sem conexão, a remoção de fotos do servidor não pôde ser aplicada. Elas continuam anexadas.",
            "warning"
          );
        } else {
          let failed = 0;
          for (const photoId of state.removedPhotoIds) {
            try {
              await api.deletePhotoByIds(serverEntry.id, photoId);
            } catch (_) {
              failed += 1;
            }
          }
          if (failed) {
            showToast("Remoção parcial", `${failed} foto(s) não puderam ser removidas e continuam anexadas.`, "warning");
          }
        }
      }

      closeDialog($("#entry-dialog"));
      await refreshQueueAndRender();
      showToast(
        id ? "Entrada atualizada" : "Entrada registrada",
        state.serverOnline === false
          ? "Guardada neste aparelho. Será enviada quando a conexão voltar."
          : "Salva na fila do aparelho e sendo enviada ao servidor.",
        "success"
      );

      if (state.serverOnline !== false) {
        await syncPending({ manual: false });
      }
    } catch (error) {
      console.error(error);
      showToast("Não foi possível salvar", error.message, "error");
    } finally {
      submitButton.disabled = false;
    }
  }

  async function deleteEntry(entryId) {
    const confirmed = await confirmAction({
      title: "Excluir entrada?",
      message: "O agendamento e todas as fotos anexadas serão removidos. Esta ação não pode ser desfeita.",
      confirmText: "Excluir entrada"
    });
    if (!confirmed) return;

    try {
      if (!offline) throw new Error("O armazenamento offline não está disponível neste navegador.");
      const entry = state.entries.find((item) => item.id === entryId);
      if (!entry) throw new Error("Lançamento não encontrado.");
      const clientId = entry.clientId || entry.id;

      const result = await offline.queueDelete({ ...entry, clientId });
      closeDialog($("#entry-dialog"));
      await refreshQueueAndRender();

      if (result && result.localOnly) {
        showToast("Entrada removida", "Ela ainda não havia sido enviada; foi apagada só deste aparelho.", "warning");
      } else {
        showToast(
          "Exclusão registrada",
          state.serverOnline === false
            ? "A exclusão será enviada quando a conexão voltar. O lançamento não volta ao reabrir."
            : "A exclusão está sendo enviada ao servidor.",
          "warning"
        );
        if (state.serverOnline !== false) await syncPending({ manual: false });
      }
    } catch (error) {
      showToast("Não foi possível excluir", error.message, "error");
    }
  }

  function revokeEntryPhotoUrls() {
    state.pendingImageUrls.forEach((url) => {
      try { URL.revokeObjectURL(url); } catch (_) {}
    });
    state.pendingImageUrls.clear();
  }

  async function handlePhotoFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (!imageFiles.length) {
      showToast("Arquivo incompatível", "Selecione imagens JPG, PNG ou WEBP.", "warning");
      return;
    }

    const progress = $("#photo-progress");
    const progressText = $("#photo-progress-text");
    const submitButton = $("#entry-submit");
    progress.hidden = false;
    submitButton.disabled = true;

    try {
      for (let index = 0; index < imageFiles.length; index += 1) {
        progressText.textContent = `Processando foto ${index + 1} de ${imageFiles.length}...`;
        const compressed = await compressImage(imageFiles[index]);
        const previewUrl = URL.createObjectURL(compressed.blob);
        state.pendingImageUrls.add(previewUrl);
        state.entryPhotos.push({
          tempId: `temp-${Date.now()}-${index}`,
          blob: compressed.blob,
          name: compressed.name,
          previewUrl,
          existing: false
        });
        renderPhotoList();
      }
      showToast("Fotos anexadas", `${imageFiles.length} ${imageFiles.length === 1 ? "foto foi comprimida" : "fotos foram comprimidas"} no navegador.`);
    } catch (error) {
      console.error(error);
      showToast("Falha ao processar foto", error.message, "error");
    } finally {
      progress.hidden = true;
      submitButton.disabled = false;
    }
  }

  function compressImage(file, maxDimension = 1600, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error("Não foi possível ler a imagem."));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error(`Não foi possível abrir “${file.name}”.`));
        image.onload = () => {
          const sourceWidth = image.naturalWidth || image.width;
          const sourceHeight = image.naturalHeight || image.height;
          if (!sourceWidth || !sourceHeight) {
            reject(new Error(`A imagem “${file.name}” é inválida.`));
            return;
          }
          const ratio = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
          const width = Math.max(1, Math.round(sourceWidth * ratio));
          const height = Math.max(1, Math.round(sourceHeight * ratio));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d", { alpha: false });
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          canvas.toBlob((blob) => {
            if (!blob) {
              reject(new Error(`Não foi possível compactar “${file.name}”.`));
              return;
            }
            const originalName = file.name.replace(/\.[^.]+$/, "");
            resolve({
              blob,
              name: `${originalName || "foto"}.jpg`
            });
          }, "image/jpeg", quality);
        };
        image.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  function renderPhotoList() {
    const list = $("#photo-list");
    list.innerHTML = state.entryPhotos.map((photo) => `
      <div class="photo-item">
        <img src="${escapeHtml(photo.previewUrl)}" alt="Prévia de ${escapeHtml(photo.name)}">
        <button type="button" data-remove-photo="${escapeHtml(photo.tempId)}" aria-label="Remover ${escapeHtml(photo.name)}">${ICONS.trash}</button>
      </div>
    `).join("");
  }

  function getReportRange() {
    const type = $("#report-period-type").value;
    const reference = parseISO($("#report-date").value || state.anchorDate);
    let start;
    let end;
    let label;

    if (type === "day") {
      start = reference;
      end = reference;
      label = capitalize(formatLongDate(toISO(start)));
    } else if (type === "week") {
      start = startOfWeek(reference);
      end = addDays(start, 6);
      label = capitalize(formatWeekRange(start));
    } else if (type === "month") {
      start = startOfMonth(reference);
      end = endOfMonth(reference);
      label = capitalize(formatMonthYear(start));
    } else {
      const first = parseISO($("#report-start").value || toISO(startOfMonth(reference)));
      const second = parseISO($("#report-end").value || toISO(reference));
      start = first <= second ? first : second;
      end = first <= second ? second : first;
      label = `${formatDateBR(toISO(start))} a ${formatDateBR(toISO(end))}`;
    }

    return {
      type,
      startDate: toISO(start),
      endDate: toISO(end),
      periodLabel: label
    };
  }

  function updateReportFields() {
    const type = $("#report-period-type").value;
    const isRange = type === "range";
    $("#report-date-field").hidden = isRange;
    $("#report-start-field").hidden = !isRange;
    $("#report-end-field").hidden = !isRange;
    renderReportPreview();
  }

  function renderReportPreview() {
    const report = getReportRange();
    const entries = state.entries.filter((entry) => entry.date >= report.startDate && entry.date <= report.endDate);
    const photoCount = entries.reduce((total, entry) => total + (state.photoCountByEntry.get(entry.id) || 0), 0);
    $("#report-count").textContent = `${entries.length} ${entries.length === 1 ? "serviço" : "serviços"}`;
    $("#report-period-text").textContent = `${report.periodLabel} • ${photoCount} ${photoCount === 1 ? "foto" : "fotos"}`;
    $("#preview-period").textContent = report.periodLabel;
    $("#export-pdf").disabled = entries.length === 0;
    $("#export-xlsx").disabled = entries.length === 0;

    if (!entries.length) {
      $("#report-preview").innerHTML = `
        <div class="empty-state compact">
          <div><span class="empty-state-icon">${ICONS.calendar}</span><h3>Sem serviços no período</h3><p>Escolha outro intervalo para visualizar a escala.</p></div>
        </div>
      `;
      return;
    }

    $("#report-preview").innerHTML = entries.map((entry) => {
      const project = projectById(entry.projectId);
      const photos = state.photoCountByEntry.get(entry.id) || 0;
      const [year, month, day] = entry.date.split("-");
      return `
        <div class="preview-entry" style="--project-color:${safeColor(project.color)}">
          <div class="preview-date"><strong>${day}</strong><span>${new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(parseISO(entry.date)).replace(".", "")}</span></div>
          <div class="preview-copy"><strong>${escapeHtml(project.name)}</strong><span>${escapeHtml(entry.shift || "Horário a definir")} • ${escapeHtml(entry.notes || "Sem observações")}</span></div>
          <span class="preview-photos">${photos ? `${photos} foto${photos > 1 ? "s" : ""}` : "—"}</span>
        </div>
      `;
    }).join("");
  }

  async function getReportData() {
    const range = getReportRange();
    const entries = await api.listEntriesInRange(range.startDate, range.endDate);
    const allPhotos = [];
    const entryIds = new Set(entries.map((entry) => entry.id));
    for (const entryId of entryIds) {
      try {
        const photos = await api.listPhotosForEntry(entryId);
        allPhotos.push(...photos);
      } catch (_) {}
    }
    const now = new Date();
    return {
      ...range,
      generatedDate: toISO(now),
      generatedTime: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
      entries,
      photos: allPhotos
    };
  }

  async function exportPdfReport() {
    const button = $("#export-pdf");
    if (!button || state.pdfExporting) return;

    const originalLabel = button.innerHTML;
    state.pdfExporting = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.innerHTML = `<span class="spinner"></span> Gerando PDF...`;

    // Rede de segurança: se algo travar (ex.: fetch de foto sem resposta),
    // libera a interface mesmo que a promise nunca resolva.
    let watchdog = null;
    const liberarInterface = () => {
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      state.pdfExporting = false;
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.innerHTML = originalLabel;
      // Garante que nenhum estado visual de bloqueio permaneça
      document.body.classList.remove("is-exporting");
      document.documentElement.classList.remove("is-exporting");
    };
    watchdog = setTimeout(liberarInterface, 120000);

    try {
      const report = await getReportData();
      const includePhotos = $("#include-photos-pdf").checked;
      await window.AGXExport.exportPdf(report, state.projects, report.entries, report.photos, includePhotos, state.funcionario);
      showToast("PDF gerado", `O relatório de ${report.periodLabel.toLowerCase()} foi baixado.`);
    } catch (error) {
      console.error(error);
      showToast("Não foi possível gerar o PDF", error.message, "error");
    } finally {
      // Sempre executa: DOWNLOAD, erro, exceção ou bloqueio do navegador.
      liberarInterface();
    }
  }

  async function exportExcelReport() {
    const button = $("#export-xlsx");
    button.disabled = true;
    try {
      const report = await getReportData();
      await window.AGXExport.exportExcel(report, state.projects, report.entries, report.photos);
      showToast("Excel gerado", "A planilha estruturada foi baixada.");
    } catch (error) {
      console.error(error);
      showToast("Não foi possível gerar o Excel", error.message, "error");
    } finally {
      button.disabled = false;
    }
  }

  function renderDataStats() {
    const serverStats = state.health && state.health.stats;
    $("#data-project-count").textContent = serverStats ? serverStats.projects : state.projects.length;
    $("#data-entry-count").textContent = serverStats ? serverStats.entries : state.entries.length;
    $("#data-photo-count").textContent = serverStats ? serverStats.photos : state.photoMeta.length;
  }

  // ---------- Fase 1: versões, saúde e backups ----------
  function readMetaContent(name) {
    const element = document.querySelector(`meta[name="${name}"]`);
    const value = element ? String(element.getAttribute("content") || "").trim() : "";
    return value.startsWith("__AGX_") ? "" : value;
  }

  function compareAppVersions(a, b) {
    const pa = String(a || "0.0.0").split(".").map((part) => parseInt(part, 10) || 0);
    const pb = String(b || "0.0.0").split(".").map((part) => parseInt(part, 10) || 0);
    for (let i = 0; i < 3; i += 1) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let size = value / 1024;
    let index = 0;
    while (size >= 1024 && index < units.length - 1) {
      size /= 1024;
      index += 1;
    }
    return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[index]}`;
  }

  function formatDateTime(isoDate) {
    if (!isoDate) return "—";
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date);
  }

  function backupKindLabel(kind) {
    return {
      manual: "Manual",
      scheduled: "Automático",
      "pre-migration": "Pré-migração",
      "pre-restore": "Pré-restauração"
    }[kind] || kind || "Backup";
  }

  function backupStatsLabel(stats) {
    if (!stats) return "";
    return `${stats.projects || 0} obras · ${stats.entries || 0} lançamentos · ${stats.photos || 0} fotos`;
  }

  function showHealthAlert(kind, message) {
    const container = $("#health-alerts");
    if (!container) return;
    const alert = document.createElement("div");
    alert.className = `health-alert ${kind || ""}`.trim();
    alert.textContent = message;
    container.appendChild(alert);
    container.hidden = false;
  }

  function renderHealthUnavailable(message) {
    state.health = null;
    $("#health-app-version").textContent = "—";
    $("#health-schema-version").textContent = "—";
    $("#health-last-backup").textContent = "—";
    $("#health-last-backup-detail").textContent = "—";
    $("#health-db-size").textContent = "—";
    $("#health-db-counts").textContent = "0 obras · 0 lançamentos · 0 fotos";
    $("#health-device-version").textContent = `neste aparelho: ${state.deviceVersion || "desconhecida"}`;
    $("#health-schema-detail").textContent = state.deviceSchema ? `neste aparelho: ${state.deviceSchema}` : "—";
    const alerts = $("#health-alerts");
    if (alerts) {
      alerts.innerHTML = "";
      alerts.hidden = true;
    }
    showHealthAlert("danger", message || "Não foi possível consultar a saúde do servidor.");
    const list = $("#backup-list");
    if (list) list.innerHTML = '<p class="backup-list-empty">Não foi possível listar os backups.</p>';
    $("#health-download-latest").disabled = true;
  }

  function renderHealth() {
    const health = state.health;
    if (!health) return;

    $("#health-app-version").textContent = health.appVersion || "—";
    $("#health-device-version").textContent = `neste aparelho: ${state.deviceVersion || "desconhecida"}`;
    $("#health-schema-version").textContent = health.schemaVersion != null ? String(health.schemaVersion) : "—";
    $("#health-schema-detail").textContent = state.deviceSchema
      ? `neste aparelho: ${state.deviceSchema} · esperado: ${health.schemaTargetVersion ?? "—"}`
      : `esperado: ${health.schemaTargetVersion ?? "—"}`;
    $("#health-db-size").textContent = formatBytes(health.dbSizeBytes);
    $("#health-db-counts").textContent = backupStatsLabel(health.stats) || "0 obras · 0 lançamentos · 0 fotos";

    const backup = health.backup || {};
    const lastSuccess = backup.lastSuccess || null;
    const lastAttempt = backup.lastAttempt || null;
    if (lastSuccess) {
      $("#health-last-backup").textContent = formatDateTime(lastSuccess.createdAt);
      $("#health-last-backup-detail").textContent = `${backupKindLabel(lastSuccess.kind)} · ${formatBytes(lastSuccess.totalSizeBytes)} · ${backupStatsLabel(lastSuccess.stats)}`;
    } else {
      $("#health-last-backup").textContent = "Nenhum";
      $("#health-last-backup-detail").textContent = "Nenhum backup concluído ainda.";
    }

    const alerts = $("#health-alerts");
    if (alerts) {
      alerts.innerHTML = "";
      alerts.hidden = true;
    }

    const failedAfterSuccess = lastAttempt && lastAttempt.ok === false &&
      (!lastSuccess || new Date(lastAttempt.at).getTime() > new Date(lastSuccess.createdAt).getTime());
    if (failedAfterSuccess) {
      showHealthAlert("danger", `O último backup falhou em ${formatDateTime(lastAttempt.at)}: ${lastAttempt.error || "erro desconhecido"}. Os dados atuais não foram afetados.`);
    }
    if (!lastSuccess) {
      showHealthAlert("", "Nenhum backup concluído ainda. Faça um backup agora para proteger os dados.");
    } else {
      const ageHours = (Date.now() - new Date(lastSuccess.createdAt).getTime()) / 3600000;
      if (ageHours > 48) {
        showHealthAlert("", `O último backup bom tem mais de 48 horas (${formatDateTime(lastSuccess.createdAt)}). Faça um backup agora.`);
      }
    }
    if (health.schemaVersion != null && health.schemaTargetVersion != null && health.schemaVersion > health.schemaTargetVersion) {
      showHealthAlert("danger", `O banco está no esquema ${health.schemaVersion}, mais novo que o esperado por este servidor (${health.schemaTargetVersion}). Não salve dados até atualizar o AGX.`);
    }
    if (state.deviceSchema && health.schemaVersion != null && state.deviceSchema !== health.schemaVersion) {
      showHealthAlert("", `Este aparelho espera o esquema ${state.deviceSchema}, mas o servidor está no esquema ${health.schemaVersion}. Atualize o aplicativo para evitar falhas ao salvar.`);
    }
    if (lastAttempt && lastAttempt.ok === false && lastAttempt.error) {
      // Falha visível mesmo que já exista um sucesso anterior: fica até um novo sucesso.
      const existing = $$("#health-alerts .health-alert").some((node) => node.textContent.includes(lastAttempt.error));
      if (!existing) {
        showHealthAlert("", `Atenção: a última tentativa de backup (${formatDateTime(lastAttempt.at)}) falhou.`);
      }
    }
    const lastRestore = backup.lastRestore;
    if (lastRestore && lastRestore.at) {
      showHealthAlert("success", `Última restauração em ${formatDateTime(lastRestore.at)} a partir do backup de ${formatDateTime(lastRestore.backupCreatedAt)}.`);
    }

    $("#health-download-latest").disabled = !lastSuccess;

    maybeShowUpdateBanner(health);
    renderBackupList();
    renderDataStats();
  }

  function maybeShowUpdateBanner(health) {
    const banner = $("#update-banner");
    if (!banner || !health || !state.deviceVersion) return;
    let message = "";
    if (compareAppVersions(health.appVersion, state.deviceVersion) > 0) {
      message = `O servidor está na versão ${health.appVersion}; este aparelho está na ${state.deviceVersion}.`;
    } else if (state.deviceSchema && health.schemaVersion != null && compareAppVersions(state.deviceSchema, health.schemaVersion) < 0) {
      message = `O servidor usa o esquema ${health.schemaVersion}, mais novo que o esperado por este aparelho (${state.deviceSchema}).`;
    }
    if (!message) {
      banner.hidden = true;
      return;
    }
    $("#update-banner-text").textContent = message;
    banner.hidden = false;
  }

  function renderBackupList() {
    const list = $("#backup-list");
    if (!list) return;
    const backups = state.backups || [];
    if (!backups.length) {
      list.innerHTML = '<p class="backup-list-empty">Nenhum backup no servidor ainda.</p>';
      return;
    }
    list.innerHTML = backups.slice(0, 50).map((backup) => {
      const title = `${backupKindLabel(backup.kind)} · ${formatDateTime(backup.createdAt)}`;
      const detail = backup.valid
        ? `v${backup.appVersion || "?"} · esquema ${backup.schemaVersion ?? "?"} · ${formatBytes(backup.totalSizeBytes)} · ${backupStatsLabel(backup.stats)}`
        : `Inválido: ${backup.problem || "pacote com problema"}`;
      return `
        <div class="backup-row" data-backup-id="${escapeHtml(backup.id)}">
          <div class="backup-row-info">
            <strong>${escapeHtml(title)}</strong>
            <span>${escapeHtml(detail)}</span>
          </div>
          <button class="ghost-button" type="button" data-backup-download ${backup.valid ? "" : "disabled"}>Baixar</button>
          <button class="secondary-button" type="button" data-backup-restore ${backup.valid ? "" : "disabled"}>Restaurar</button>
        </div>
      `;
    }).join("");

    $$("[data-backup-download]", list).forEach((button) => {
      button.addEventListener("click", () => {
        const row = button.closest("[data-backup-id]");
        if (row) downloadBackupById(row.dataset.backupId);
      });
    });
    $$("[data-backup-restore]", list).forEach((button) => {
      button.addEventListener("click", () => {
        const row = button.closest("[data-backup-id]");
        const backup = backups.find((item) => item.id === row.dataset.backupId);
        if (backup) restoreBackupById(backup);
      });
    });
  }

  async function loadHealth() {
    if (state.serverOnline === false) {
      renderHealthUnavailable("Servidor offline. Não foi possível consultar versões e backups.");
      return;
    }
    try {
      const health = await api.getHealth();
      state.health = health;
      let list = null;
      try { list = await api.listBackups(); } catch (_) {}
      state.backups = list && Array.isArray(list.backups) ? list.backups : [];
      renderHealth();
    } catch (error) {
      console.error(error);
      renderHealthUnavailable(error.message);
    }
  }

  async function createBackupNow() {
    const button = $("#health-backup-now");
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "Criando backup...";
    try {
      const backup = await api.createBackup();
      showToast("Backup concluído", `${backupKindLabel(backup.kind)} de ${formatDateTime(backup.createdAt)} · ${backupStatsLabel(backup.stats)}.`);
      await loadHealth();
    } catch (error) {
      console.error(error);
      showToast("Falha no backup", error.message, "error");
      await loadHealth();
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  async function downloadBackupById(id) {
    if (!id) return;
    try {
      const { blob, filename } = await api.downloadBackup(id);
      window.AGXExport.downloadBlob(blob, filename);
      showToast("Backup baixado", "Guarde o arquivo .zip em local seguro.");
    } catch (error) {
      console.error(error);
      showToast("Não foi possível baixar o backup", error.message, "error");
    }
  }

  async function downloadLatestBackup() {
    const last = state.health && state.health.backup && state.health.backup.lastSuccess;
    if (!last || !last.id) {
      showToast("Nenhum backup disponível", "Faça um backup agora.", "warning");
      return;
    }
    await downloadBackupById(last.id);
  }

  async function restoreBackupById(backup) {
    const stats = state.health && state.health.stats;
    const current = stats
      ? `${stats.projects} obras, ${stats.entries} lançamentos e ${stats.photos} fotos atuais`
      : "os dados atuais";
    const confirmed = await confirmAction({
      title: "Restaurar este backup?",
      message: `Backup de ${formatDateTime(backup.createdAt)} (esquema ${backup.schemaVersion ?? "?"}). ${current} serão substituídos. Um backup pré-restauração será criado automaticamente antes da troca.`,
      confirmText: "Restaurar backup",
      danger: true
    });
    if (!confirmed) return;
    if (state.restoring) return;

    state.restoring = true;
    try {
      const result = await api.restoreBackup(backup.id);
      await afterRestore(result);
    } catch (error) {
      console.error(error);
      showToast("Restauração recusada", error.message, "error");
      await loadHealth();
    } finally {
      state.restoring = false;
    }
  }

  async function restoreBackupFromFile(file) {
    const confirmed = await confirmAction({
      title: "Restaurar arquivo de backup?",
      message: `O arquivo "${file.name}" será validado (manifesto, hash e integridade) antes de qualquer troca. Se for válido, os dados atuais serão substituídos e um backup pré-restauração será criado.`,
      confirmText: "Validar e restaurar",
      danger: true
    });
    if (!confirmed) return;
    if (state.restoring) return;

    const button = $("#health-restore-file");
    state.restoring = true;
    button.disabled = true;
    button.textContent = "Restaurando...";
    try {
      const result = await api.restoreUpload(file);
      await afterRestore(result);
    } catch (error) {
      console.error(error);
      showToast("Restauração recusada", error.message, "error");
      await loadHealth();
    } finally {
      state.restoring = false;
      button.disabled = false;
      button.textContent = "Restaurar backup...";
    }
  }

  async function afterRestore(result) {
    await loadData();
    await loadHealth();
    const versions = `app ${result.appVersion} (backup v${result.backupAppVersion || "?"}) · esquema ${result.schemaVersion}`;
    showToast(
      "Backup restaurado",
      `Backup de ${formatDateTime(result.backupCreatedAt)} restaurado · ${versions} · ${backupStatsLabel(result.stats)}.`
    );
  }

  async function updateApp() {
    try {
      if (navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === "function") {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
      if (window.caches && typeof window.caches.keys === "function") {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((key) => window.caches.delete(key)));
      }
    } catch (error) {
      console.warn("[AGX] Falha ao limpar cache do app:", error);
    }
    window.location.reload();
  }

  async function exportBackup() {
    const button = $("#export-backup");
    button.disabled = true;
    const original = button.textContent;
    button.textContent = "Preparando backup...";
    try {
      const backup = await api.createBackup();
      const { blob, filename } = await api.downloadBackup(backup.id);
      window.AGXExport.downloadBlob(blob, filename);
      showToast("Backup criado", `Pacote ${filename} com banco, fotos e manifesto. Guarde em local seguro.`);
      await loadHealth();
    } catch (error) {
      console.error(error);
      showToast("Não foi possível criar o backup", error.message, "error");
      await loadHealth();
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  function importBackup(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    restoreBackupFromFile(file);
  }

  async function clearAllData() {
    const confirmed = await confirmAction({
      title: "Apagar todos os dados?",
      message: "Todas as obras, entradas e fotos serão removidas do servidor. Exporte um backup antes se precisar guardá-los.",
      confirmText: "Apagar tudo"
    });
    if (!confirmed) return;

    try {
      throw new Error("Limpeza total de dados requer endpoint dedicado no backend.");
    } catch (error) {
      showToast("Não foi possível apagar", error.message, "error");
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
