/* global jspdf, XLSX */
(function (global) {
  "use strict";

  const MONTHS = [
    "janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"
  ];

  const CDN = {
    jspdf: "https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js",
    autoTable: "https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js",
    xlsx: "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"
  };

  const LOCAL = {
    jspdf: "vendor/jspdf.umd.min.js",
    autoTable: "vendor/jspdf.plugin.autotable.min.js",
    xlsx: "vendor/xlsx.full.min.js"
  };

  const scriptPromises = new Map();

  function loadScriptTag(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.crossOrigin = "anonymous";
      const timeout = setTimeout(() => {
        script.remove();
        reject(new Error("Tempo esgotado ao carregar " + src));
      }, 20000);
      script.onload = () => {
        clearTimeout(timeout);
        resolve();
      };
      script.onerror = () => {
        clearTimeout(timeout);
        script.remove();
        reject(new Error("Falha ao carregar " + src));
      };
      document.head.appendChild(script);
    });
  }

  /**
   * Tenta carregar um script de um caminho local relativo à raiz do app.
   * Se o arquivo não existir (404) ou falhar, rejeita para permitir fallback ao CDN.
   */
  function loadLocalScript(src) {
    return new Promise((resolve, reject) => {
      fetch(src)
        .then((resp) => {
          if (!resp.ok) throw new Error("HTTP " + resp.status + " para " + src);
          return resp.text();
        })
        .then((code) => {
          if (!code || !code.trim()) throw new Error("Arquivo local vazio: " + src);
          const script = document.createElement("script");
          script.textContent = code;
          const timeout = setTimeout(() => reject(new Error("Tempo esgotado ao avaliar " + src)), 20000);
          script.onload = () => { clearTimeout(timeout); resolve(); };
          script.onerror = () => { clearTimeout(timeout); reject(new Error("Erro ao avaliar " + src)); };
          document.head.appendChild(script);
        })
        .catch(reject);
    });
  }

  function loadExternalScript(source) {
    if (scriptPromises.has(source)) return scriptPromises.get(source);
    const promise = loadScriptTag(source);
    scriptPromises.set(source, promise);
    return promise;
  }

  async function ensurePdfLibraries() {
    // 1. Tenta jsPDF local
    let jspdfReady = false;
    try {
      await loadLocalScript(LOCAL.jspdf);
      if (global.jspdf && global.jspdf.jsPDF) jspdfReady = true;
    } catch (_) {
      // ignora, tenta CDN abaixo
    }

    // 2. Tenta jsPDF via CDN
    if (!jspdfReady) {
      try {
        await loadExternalScript(CDN.jspdf);
        if (global.jspdf && global.jspdf.jsPDF) jspdfReady = true;
      } catch (_) {
        // ignora, erro final abaixo
      }
    }

    if (!jspdfReady) {
      throw new Error("Não foi possível carregar a biblioteca jsPDF (nem local nem via CDN). Verifique sua conexão ou rode install-vendor.ps1.");
    }

    // AutoTable (depende do jsPDF)
    let autoTableReady = false;
    try {
      await loadLocalScript(LOCAL.autoTable);
      if (global.jspdf && global.jspdf.jsPDF && global.jspdf.jsPDF.API && global.jspdf.jsPDF.API.autoTable) autoTableReady = true;
    } catch (_) {
      // ignora
    }

    if (!autoTableReady) {
      try {
        await loadExternalScript(CDN.autoTable);
        if (global.jspdf && global.jspdf.jsPDF && global.jspdf.jsPDF.API && global.jspdf.jsPDF.API.autoTable) autoTableReady = true;
      } catch (_) {
        // ignora
      }
    }

    if (!autoTableReady) {
      throw new Error("Não foi possível carregar o plugin jspdf-autotable (nem local nem via CDN).");
    }
  }

  async function ensureSpreadsheetLibrary() {
    let xlsxReady = false;
    try {
      await loadLocalScript(LOCAL.xlsx);
      if (global.XLSX) xlsxReady = true;
    } catch (_) {
      // ignora
    }

    if (!xlsxReady) {
      try {
        await loadExternalScript(CDN.xlsx);
        if (global.XLSX) xlsxReady = true;
      } catch (_) {
        // ignora
      }
    }

    if (!xlsxReady) {
      throw new Error("Não foi possível carregar a biblioteca SheetJS/xlsx (nem local nem via CDN).");
    }
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function formatDateBR(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "";
    const [year, month, day] = isoDate.split("-");
    return `${day}/${month}/${year}`;
  }

  function formatLongDateBR(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || "";
    const [year, month, day] = isoDate.split("-").map(Number);
    const date = new Date(year, month - 1, day, 12);
    return `${day} de ${MONTHS[month - 1]} de ${year}`;
  }

  function safeFileDate(value) {
    return String(value || new Date().toISOString().slice(0, 10)).replace(/-/g, "");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /**
   * fetch com timeout: evita que uma foto travada deixe a geração do PDF
   * pendurada para sempre (o que manteria a interface bloqueada).
   */
  function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
    if (typeof AbortController !== "function") return fetch(url, options);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { ...options, signal: controller.signal })
      .finally(() => clearTimeout(timer));
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const commaIndex = result.indexOf(",");
        resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Não foi possível ler um dos anexos."));
      reader.readAsDataURL(blob);
    });
  }

  function base64ToBlob(base64, type) {
    const clean = String(base64 || "").replace(/^data:[^;]+;base64,/, "");
    const binary = global.atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: type || "image/jpeg" });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("Não foi possível preparar a foto para o PDF."));
      reader.readAsDataURL(blob);
    });
  }

  function getImageSize(dataUrl) {
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
      image.onerror = () => resolve({ width: 1, height: 1 });
      image.src = dataUrl;
    });
  }

  /**
   * Dimensões da imagem sem criar <img> no DOM: muito mais rápido que getImageSize.
   * Usado apenas no caminho de inclusão de fotos no PDF.
   */
  async function getImageSizeFast(blob) {
    try {
      const bitmap = await createImageBitmap(blob);
      return { width: bitmap.width || 1, height: bitmap.height || 1 };
    } catch (_) {
      return { width: 1, height: 1 };
    }
  }

  function buildPdfRows(entries, projectMap, photoMap) {
    return entries.map((entry) => {
      const project = projectMap.get(entry.projectId) || { name: "Obra não encontrada", address: "", color: "#4f8cff" };
      const photos = photoMap.get(entry.id) || [];
      const address = [project.address, project.notes].filter(Boolean).join(" • ");
      return [
        formatDateBR(entry.date),
        entry.shift || "—",
        project.name,
        address || "—",
        entry.notes || "—",
        photos.length ? `${photos.length} foto(s)` : "—"
      ];
    });
  }

  async function exportPdf(report, projects, entries, photos, includePhotos = true, funcionario = null) {
    await ensurePdfLibraries();
    const jsPDFConstructor = global.jspdf && global.jspdf.jsPDF;
    if (!jsPDFConstructor) {
      throw new Error("A biblioteca de PDF não está disponível. Verifique sua conexão e tente novamente.");
    }

    const doc = new jsPDFConstructor({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const projectMap = new Map(projects.map((project) => [project.id, project]));
    const photoMap = new Map();
    photos.forEach((photo) => {
      if (!photoMap.has(photo.entryId)) photoMap.set(photo.entryId, []);
      photoMap.get(photo.entryId).push(photo);
    });

    doc.setFillColor(14, 17, 30);
    doc.rect(0, 0, pageWidth, 36, "F");
    doc.setFillColor(79, 140, 255);
    doc.roundedRect(margin, 9, 17, 17, 4, 4, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("A", margin + 8.5, 20, { align: "center" });
    doc.setFontSize(19);
    doc.text("AGX", margin + 22, 16);
    doc.setFontSize(8);
    doc.setTextColor(161, 170, 191);
    doc.text("CONTROLE DE ESCALA DE OBRAS", margin + 22, 22);
    doc.setFontSize(8);
    doc.text("Emitido em", pageWidth - margin, 13, { align: "right" });
    doc.setTextColor(255, 255, 255);
    doc.text(formatDateBR(report.generatedDate), pageWidth - margin, 19, { align: "right" });

    doc.setTextColor(31, 37, 55);
    doc.setFontSize(15);
    doc.text("Relatório de escala", margin, 50);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(103, 112, 133);
    doc.text(report.periodLabel, margin, 57);

    // Dados do funcionário no cabeçalho
    let yResumo = 63;
    if (funcionario && funcionario.nome) {
      const funcionarioLinhas = [];
      funcionarioLinhas.push(`Profissional: ${funcionario.nome}`);
      const detalhes = [];
      if (funcionario.cargo) detalhes.push(`Cargo: ${funcionario.cargo}`);
      if (funcionario.data_admissao) detalhes.push(`Admissão: ${formatDateBR(funcionario.data_admissao)}`);
      if (funcionario.matricula) detalhes.push(`Matrícula: ${funcionario.matricula}`);
      if (funcionario.documento) detalhes.push(`Documento: ${funcionario.documento}`);
      if (funcionario.telefone) detalhes.push(`Telefone: ${funcionario.telefone}`);
      if (funcionario.empresa) detalhes.push(`Empresa: ${funcionario.empresa}`);
      if (detalhes.length) funcionarioLinhas.push(detalhes.join("  •  "));
      const larguraTexto = pageWidth - margin * 2;
      let yFunc = 63;
      funcionarioLinhas.forEach((linha, idx) => {
        doc.setFontSize(8.5);
        doc.setFont("helvetica", idx === 0 ? "bold" : "normal");
        doc.setTextColor(idx === 0 ? 31 : 64, idx === 0 ? 37 : 74, idx === 0 ? 55 : 94);
        // Quebra o texto para nunca ultrapassar a margem da página.
        doc.splitTextToSize(linha, larguraTexto).forEach((parte) => {
          doc.text(parte, margin, yFunc);
          yFunc += 4.8;
        });
      });
      yResumo = Math.max(77, yFunc + 3.2);
    }

    // Posição do resumo: abaixo do funcionário se houver, senão na posição padrão
    const yResumoTexto = yResumo + 10.5;

    doc.setFillColor(244, 247, 253);
    doc.roundedRect(margin, yResumo, pageWidth - margin * 2, 17, 3, 3, "F");
    doc.setTextColor(31, 37, 55);
    doc.setFont("helvetica", "bold");
    doc.text(`${entries.length}`, margin + 8, yResumoTexto);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(103, 112, 133);
    doc.text(entries.length === 1 ? "serviço no período" : "serviços no período", margin + 15, yResumoTexto);
    const worksCount = new Set(entries.map((entry) => entry.projectId)).size;
    doc.setFont("helvetica", "bold");
    doc.setTextColor(31, 37, 55);
    doc.text(`${worksCount}`, pageWidth / 2, yResumoTexto);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(103, 112, 133);
    doc.text(worksCount === 1 ? "obra" : "obras", pageWidth / 2 + 7, yResumoTexto);
    const photoCount = photos.length;
    doc.setFont("helvetica", "bold");
    doc.setTextColor(31, 37, 55);
    doc.text(`${photoCount}`, pageWidth - margin - 8, yResumoTexto, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setTextColor(103, 112, 133);
    doc.text(photoCount === 1 ? "foto" : "fotos", pageWidth - margin - 8, yResumoTexto, { align: "right" });

    const rows = buildPdfRows(entries, projectMap, photoMap);
    const head = [["Data", "Horário", "Obra", "Endereço / contato", "Serviço", "Fotos"]];
    // Mantém o mesmo espaçamento do layout original (84 / 98) e cresce se o
    // texto do profissional ocupar mais linhas.
    const tableStartY = yResumo + 21;

    const tableOptions = {
      head,
      body: rows,
      startY: tableStartY,
      margin: { left: margin, right: margin, top: 18, bottom: 17 },
      tableWidth: pageWidth - margin * 2,
      horizontalPageBreak: false,
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 7.2,
        cellPadding: 2,
        lineColor: [225, 230, 240],
        lineWidth: 0.2,
        textColor: [45, 51, 68],
        valign: "middle",
        overflow: "linebreak"
      },
      headStyles: {
        fillColor: [31, 42, 68],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7.2,
        cellPadding: 2.5
      },
      alternateRowStyles: { fillColor: [247, 249, 253] },
      // O autoTable exige que a soma das cellWidth seja IGUAL à largura útil
      // (210mm - 2 x 14mm = 182mm). Qualquer diferença gera o aviso
      // "Of the table content, N units width could not fit page".
      // 18 + 20 + 32 + 48 + 48 + 16 = 182.
      columnStyles: {
        0: { cellWidth: 18 },
        1: { cellWidth: 20 },
        2: { cellWidth: 32 },
        3: { cellWidth: 48 },
        4: { cellWidth: 48 },
        5: { cellWidth: 16 }
      },
      didDrawPage: () => {
        doc.setDrawColor(228, 232, 240);
        doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(145, 152, 168);
        doc.text(`AGX • Relatório gerado em ${formatDateBR(report.generatedDate)}`, margin, pageHeight - 7);
        doc.text(`© Elus-Tech. Todos os direitos reservados.`, pageWidth / 2, pageHeight - 7, { align: "center" });
      }
    };

    if (typeof doc.autoTable === "function") {
      doc.autoTable(tableOptions);
    } else {
      let y = tableOptions.startY;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      doc.setFillColor(31, 42, 68);
      doc.rect(margin, y - 5, pageWidth - margin * 2, 8, "F");
      head[0].forEach((title, index) => doc.text(title, margin + 2 + index * 25, y, { align: "left" }));
      y += 8;
      doc.setFont("helvetica", "normal");
      doc.setTextColor(45, 51, 68);
      rows.forEach((row) => {
        doc.text(String(row[0]), margin + 2, y);
        doc.text(String(row[2]), margin + 45, y);
        doc.text(String(row[4]).slice(0, 65), margin + 95, y);
        y += 9;
        if (y > pageHeight - 20) {
          doc.addPage();
          y = 18;
        }
      });
    }

    const entriesWithPhotos = includePhotos ? entries.filter((entry) => (photoMap.get(entry.id) || []).length > 0) : [];
    if (entriesWithPhotos.length) {
      let y = (doc.lastAutoTable && doc.lastAutoTable.finalY ? doc.lastAutoTable.finalY : 110) + 10;
      if (y > pageHeight - 35) {
        doc.addPage();
        y = 18;
      }
      doc.setTextColor(31, 37, 55);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.text("Fotos dos serviços", margin, y);
      y += 8;

      for (const entry of entriesWithPhotos) {
        const project = projectMap.get(entry.projectId) || { name: "Obra" };
        const entryPhotos = photoMap.get(entry.id) || [];
        if (y > pageHeight - 36) {
          doc.addPage();
          y = 18;
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(56, 64, 84);
        doc.text(`${formatDateBR(entry.date)} • ${project.name}`, margin, y);
        y += 5;

        for (const photo of entryPhotos) {
          try {
            let blob;
            if (photo.url && !photo.blob) {
              // Foto do servidor: carrega via fetch (sem converter para base64 até o addImage)
              const resp = await fetchWithTimeout(photo.url, {}, 12000);
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
              blob = await resp.blob();
            } else if (photo.blob) {
              blob = photo.blob;
            } else {
              throw new Error("Foto sem dados disponíveis.");
            }
            const size = await getImageSizeFast(blob);
            const dataUrl = await blobToDataUrl(blob);
            const maxWidth = pageWidth - margin * 2;
            const maxHeight = 92;
            let width = maxWidth;
            let height = width * (size.height / size.width);
            if (height > maxHeight) {
              height = maxHeight;
              width = height * (size.width / size.height);
            }
            if (y + height + 8 > pageHeight - 15) {
              doc.addPage();
              y = 18;
            }
            doc.setFillColor(243, 246, 252);
            doc.roundedRect(margin, y, maxWidth, height + 4, 2, 2, "F");
            doc.addImage(dataUrl, "JPEG", margin + (maxWidth - width) / 2, y + 2, width, height, undefined, "FAST");
            y += height + 8;
            doc.setFont("helvetica", "normal");
            doc.setFontSize(6.8);
            doc.setTextColor(130, 138, 154);
            doc.text(photo.name || "Anexo", margin, y - 2);
          } catch (error) {
            console.warn("Não foi possível incluir a foto no PDF:", error);
          }
        }
        y += 5;
      }
    }

    const totalPages = doc.getNumberOfPages();
    for (let page = 1; page <= totalPages; page += 1) {
      doc.setPage(page);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(145, 152, 168);
      doc.text(`Página ${page} de ${totalPages}`, pageWidth - margin, pageHeight - 7, { align: "right" });
    }

    const pdfFilename = `agx-relatorio-${safeFileDate(report.startDate)}-${safeFileDate(report.endDate)}.pdf`;
    try {
      doc.save(pdfFilename);
    } catch (error) {
      // Em HTTP alguns navegadores bloqueiam o download interno do jsPDF.
      // Fallback: gera o blob e dispara o download por link âncora.
      console.warn("doc.save() falhou, usando fallback por blob:", error);
      downloadBlob(doc.output("blob"), pdfFilename);
    }
  }

  async function exportExcel(report, projects, entries, photos) {
    await ensureSpreadsheetLibrary();
    if (!global.XLSX) {
      throw new Error("A biblioteca de Excel não está disponível. Verifique sua conexão e tente novamente.");
    }

    const projectMap = new Map(projects.map((project) => [project.id, project]));
    const photoMap = new Map();
    photos.forEach((photo) => {
      if (!photoMap.has(photo.entryId)) photoMap.set(photo.entryId, []);
      photoMap.get(photo.entryId).push(photo);
    });

    const data = [
      ["AGX — RELATÓRIO DE ESCALA DE OBRAS"],
      ["Período", report.periodLabel],
      ["Gerado em", `${formatDateBR(report.generatedDate)} às ${report.generatedTime}`],
      [],
      ["Data", "Horário / Turno", "Obra", "Endereço", "Contato / Observação da obra", "Observação do serviço", "Fotos", "Nomes dos anexos"]
    ];

    entries.forEach((entry) => {
      const project = projectMap.get(entry.projectId) || { name: "Obra não encontrada", address: "", notes: "" };
      const entryPhotos = photoMap.get(entry.id) || [];
      data.push([
        formatDateBR(entry.date),
        entry.shift || "",
        project.name,
        project.address || "",
        project.notes || "",
        entry.notes || "",
        entryPhotos.length,
        entryPhotos.map((photo) => photo.name).join(" | ")
      ]);
    });

    const worksheet = global.XLSX.utils.aoa_to_sheet(data);
    worksheet["!cols"] = [
      { wch: 12 },
      { wch: 22 },
      { wch: 28 },
      { wch: 36 },
      { wch: 42 },
      { wch: 48 },
      { wch: 9 },
      { wch: 35 }
    ];
    worksheet["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
      { s: { r: 1, c: 1 }, e: { r: 1, c: 7 } },
      { s: { r: 2, c: 1 }, e: { r: 2, c: 7 } }
    ];
    worksheet["!autofilter"] = { ref: `A4:H${Math.max(4, data.length)}` };
    worksheet["!freeze"] = { xSplit: 0, ySplit: 4 };

    const photoRows = [["Anexo", "Entrada", "Data", "Obra", "Arquivo", "Tipo", "Tamanho (bytes)"]];
    entries.forEach((entry) => {
      const project = projectMap.get(entry.projectId) || { name: "Obra não encontrada" };
      (photoMap.get(entry.id) || []).forEach((photo) => {
        photoRows.push([
          photo.id,
          entry.id,
          formatDateBR(entry.date),
          project.name,
          photo.name || "foto.jpg",
          photo.type || "image/jpeg",
          photo.size || 0
        ]);
      });
    });
    const photoSheet = global.XLSX.utils.aoa_to_sheet(photoRows);
    photoSheet["!cols"] = [
      { wch: 30 }, { wch: 30 }, { wch: 12 }, { wch: 28 }, { wch: 32 }, { wch: 16 }, { wch: 16 }
    ];
    photoSheet["!autofilter"] = { ref: `A1:G${Math.max(1, photoRows.length)}` };

    const workbook = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(workbook, worksheet, "Escala");
    global.XLSX.utils.book_append_sheet(workbook, photoSheet, "Anexos");
    global.XLSX.writeFile(workbook, `agx-escala-${safeFileDate(report.startDate)}-${safeFileDate(report.endDate)}.xlsx`, { compression: true });
  }

  async function createBackup(payload) {
    const photos = [];
    for (const photo of payload.photos || []) {
      photos.push({
        id: photo.id,
        entryId: photo.entryId,
        name: photo.name,
        type: photo.type,
        size: photo.size,
        createdAt: photo.createdAt,
        data: await blobToBase64(photo.blob)
      });
    }

    return {
      app: "AGX",
      format: "agx-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      projects: payload.projects || [],
      entries: payload.entries || [],
      photos
    };
  }

  async function parseBackup(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error("O arquivo selecionado não contém um JSON válido.");
    }

    if (!parsed || parsed.format !== "agx-backup" || !Array.isArray(parsed.projects) || !Array.isArray(parsed.entries)) {
      throw new Error("Este arquivo não é um backup válido do AGX.");
    }

    const photos = (Array.isArray(parsed.photos) ? parsed.photos : []).map((photo) => ({
      id: String(photo.id || ""),
      entryId: String(photo.entryId || ""),
      name: String(photo.name || "foto.jpg"),
      type: String(photo.type || "image/jpeg"),
      size: Number(photo.size || 0),
      createdAt: photo.createdAt || new Date().toISOString(),
      blob: base64ToBlob(photo.data, photo.type || "image/jpeg")
    }));

    return {
      projects: parsed.projects.filter((project) => project && project.id && project.name),
      entries: parsed.entries.filter((entry) => entry && entry.id && entry.date && entry.projectId),
      photos: photos.filter((photo) => photo.id && photo.entryId)
    };
  }

  global.AGXExport = {
    formatDateBR,
    formatLongDateBR,
    downloadBlob,
    exportPdf,
    exportExcel,
    createBackup,
    parseBackup
  };
})(window);
