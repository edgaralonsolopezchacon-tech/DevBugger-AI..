/**
 * DevBugger AI v3.0 — Motor de diagnóstico heurístico y gestión de bitácora
 * Autor: Edgar Alonso López Chacón · UNITEC / CODEPEQUES
 *
 * Arquitectura en 3 capas (módulos como objetos congelados, sin bundlers, para
 * que funcione también abriendo index.html directamente desde el disco):
 *
 *   1. Persistencia   → Almacen   (data.json + localStorage)
 *   2. Lógica         → Motor     (heurística, filtros, KPIs, exportación)
 *   3. Presentación   → UI        (render, eventos, toasts, diálogos)
 */
'use strict';

/* ==========================================================================
   CONFIGURACIÓN Y DATOS DE RESPALDO
   (se usan si data.json no puede leerse, p. ej. al abrir con file://)
   ========================================================================== */
const CONFIG = Object.freeze({
  STORAGE_KEY: 'devbugger_store_v2',
  THEME_KEY: 'devbugger_theme',
  DATA_URL: './data.json',
  VERSION: '3.0.0',
  MAX_TRAZA: 5000,
  MIN_TRAZA: 10,
  MIN_TITULO: 5,
  MAX_TITULO: 120,
  HORAS_POR_RESOLUCION: 1.25,
  LINEAS_COLAPSADAS: 3
});

const PRESETS_EJEMPLO = Object.freeze({
  typeerror: {
    titulo: 'TypeError al leer propiedad length en renderizado de tabla',
    lenguaje: 'JavaScript',
    severidad: 'Alta',
    traza: [
      "TypeError: Cannot read properties of null (reading 'length')",
      '    at renderizarTabla (app.js:142:28)',
      '    at HTMLDocument.<anonymous> (app.js:215:5)'
    ].join('\n')
  },
  syntaxerror: {
    titulo: 'Fallo de deserialización JSON en archivo de reglas',
    lenguaje: 'JavaScript',
    severidad: 'Crítica',
    traza: [
      "SyntaxError: Unexpected token '}' in JSON at position 184",
      '    at JSON.parse (<anonymous>)',
      '    at inicializarAlmacenamiento (app.js:64:31)'
    ].join('\n')
  },
  networkerror: {
    titulo: 'Bloqueo CORS y estado HTTP 500 en endpoint de auditoría',
    lenguaje: 'JavaScript',
    severidad: 'Crítica',
    traza: [
      'FetchError: request to https://api.devbugger.local/v1/logs failed',
      '  reason: blocked by CORS policy / HTTP 500 Internal Server Error',
      '    at fetchLogs (api.js:31:11)'
    ].join('\n')
  }
});

const REGLAS_RESPALDO = Object.freeze([
  {
    id_regla: 'REG-01',
    categoria: 'Error de Referencia / Tipo',
    palabras_clave: ['TypeError', 'Cannot read properties of null', 'undefined', 'ReferenceError'],
    solucion_recomendada: 'Validar la existencia del objeto o nodo del DOM antes de acceder a sus propiedades mediante encadenamiento opcional (?.) o bloques async/await.'
  },
  {
    id_regla: 'REG-02',
    categoria: 'Error de Sintaxis / Parseo',
    palabras_clave: ['SyntaxError', 'Unexpected token', 'JSON.parse'],
    solucion_recomendada: 'Verificar cierre de llaves, comas finales en estructuras JSON y envolver la deserialización en un bloque try/catch.'
  },
  {
    id_regla: 'REG-03',
    categoria: 'Error de Red / API',
    palabras_clave: ['FetchError', '404', '500', 'NetworkError', 'CORS'],
    solucion_recomendada: 'Comprobar la URL del endpoint, cabeceras CORS del servidor y manejar códigos de estado HTTP con response.ok.'
  },
  {
    id_regla: 'REG-04',
    categoria: 'Error de Consulta / Base de Datos',
    palabras_clave: ['SQL', 'Syntax error', 'constraint', 'foreign key', 'deadlock'],
    solucion_recomendada: 'Revisar integridad referencial, nombres de columnas y uso de consultas parametrizadas.'
  }
]);

const INCIDENCIAS_RESPALDO = Object.freeze([
  {
    id: 'INC-1001',
    titulo: 'Fallo de hidratación asíncrona en carga inicial',
    lenguaje: 'JavaScript',
    severidad: 'Alta',
    estado: 'Resuelto',
    traza_error: "TypeError: Cannot read properties of null (reading 'length') at renderizarTabla",
    diagnostico_ia: '[Error de Referencia / Tipo] Validar la existencia del objeto o nodo del DOM antes de acceder a sus propiedades mediante encadenamiento opcional (?.) o bloques async/await.',
    fecha_registro: '2026-11-19'
  },
  {
    id: 'INC-1002',
    titulo: 'Error de parseo JSON en respuesta de configuración',
    lenguaje: 'JavaScript',
    severidad: 'Crítica',
    estado: 'Pendiente',
    traza_error: 'SyntaxError: Unexpected token } in JSON at position 142',
    diagnostico_ia: '[Error de Sintaxis / Parseo] Verificar cierre de llaves, comas finales en estructuras JSON y envolver la deserialización en un bloque try/catch.',
    fecha_registro: '2026-11-21'
  }
]);

const DIAGNOSTICO_GENERAL = Object.freeze({
  categoria: 'Lógica / Ejecución General',
  recomendacion: 'Verificar tipos de datos de entrada, validar valores nulos y aislar el bloque con manejo de excepciones.'
});

/* ==========================================================================
   UTILIDADES
   ========================================================================== */
const $ = (id) => document.getElementById(id);
const clonar = (obj) => JSON.parse(JSON.stringify(obj));

/** Escapa caracteres HTML para evitar XSS al inyectar contenido dinámico. */
function sanitizarHTML(texto) {
  const mapa = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(texto ?? '').replace(/[&<>"']/g, (c) => mapa[c]);
}

/** Escapa una cadena para usarla dentro de una RegExp. */
const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Valida que un objeto leído de storage/JSON tenga la forma esperada de incidencia. */
function esIncidenciaValida(i) {
  return i && typeof i === 'object' &&
    ['id', 'titulo', 'lenguaje', 'severidad', 'estado', 'traza_error', 'diagnostico_ia', 'fecha_registro']
      .every((k) => typeof i[k] === 'string');
}

/** Valida una regla heurística. */
function esReglaValida(r) {
  return r && typeof r.categoria === 'string' && typeof r.solucion_recomendada === 'string' &&
    Array.isArray(r.palabras_clave) && r.palabras_clave.every((k) => typeof k === 'string');
}

/* ==========================================================================
   CAPA 1 — PERSISTENCIA (data.json + localStorage)
   ========================================================================== */
const Almacen = {
  estado: {
    incidencias: [],
    reglas: [],
    ultimaActualizacion: null,
    origen: 'base',          // 'base' = data.json / respaldo · 'local' = localStorage
    almacenamientoOk: true   // false si localStorage no está disponible
  },

  async leerDataJson() {
    const resp = await fetch(CONFIG.DATA_URL, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} al leer data.json`);
    return resp.json();
  },

  /** Carga datos base (data.json → respaldo embebido). */
  async cargarBase() {
    let datos = null;
    try { datos = await this.leerDataJson(); } catch (_) { /* usa respaldo */ }

    const incidencias = (datos?.registros_incidencias ?? []).filter(esIncidenciaValida);
    const reglas = (datos?.reglas_diagnostico ?? []).filter(esReglaValida);

    this.estado.incidencias = incidencias.length ? incidencias : clonar(INCIDENCIAS_RESPALDO);
    this.estado.reglas = reglas.length ? reglas : clonar(REGLAS_RESPALDO);
    this.estado.origen = 'base';
  },

  /** Intenta restaurar desde localStorage; devuelve true si lo logró. */
  cargarLocal() {
    try {
      const crudo = localStorage.getItem(CONFIG.STORAGE_KEY);
      if (!crudo) return false;
      const parsed = JSON.parse(crudo);
      const incidencias = (parsed.registros_incidencias ?? []).filter(esIncidenciaValida);
      const reglas = (parsed.reglas_diagnostico ?? []).filter(esReglaValida);
      if (!Array.isArray(parsed.registros_incidencias)) throw new Error('Formato inválido');
      this.estado.incidencias = incidencias;
      this.estado.reglas = reglas.length ? reglas : clonar(REGLAS_RESPALDO);
      this.estado.ultimaActualizacion = parsed.metadatos?.ultima_actualizacion ?? null;
      this.estado.origen = 'local';
      return true;
    } catch (_) {
      try { localStorage.removeItem(CONFIG.STORAGE_KEY); } catch (__) { /* ignora */ }
      return false;
    }
  },

  async inicializar() {
    if (!this.cargarLocal()) {
      await this.cargarBase();
      this.guardar();
    }
  },

  guardar() {
    const ahora = new Date().toISOString();
    const payload = {
      metadatos: {
        version: CONFIG.VERSION,
        institucion: 'UNITEC - CODEPEQUES',
        autor: 'Edgar Alonso López Chacón',
        ultima_actualizacion: ahora
      },
      reglas_diagnostico: this.estado.reglas,
      registros_incidencias: this.estado.incidencias
    };
    try {
      localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(payload));
      this.estado.ultimaActualizacion = ahora;
      this.estado.almacenamientoOk = true;
      this.estado.origen = 'local';
    } catch (_) {
      this.estado.almacenamientoOk = false; // modo privado / cuota excedida
    }
  },

  /** Descarta cambios locales y recarga data.json. */
  async restaurarBase() {
    try { localStorage.removeItem(CONFIG.STORAGE_KEY); } catch (_) { /* ignora */ }
    await this.cargarBase();
    this.guardar();
  }
};

/* ==========================================================================
   CAPA 2 — LÓGICA DE NEGOCIO
   ========================================================================== */
const Motor = {
  /**
   * Evalúa una traza contra las reglas. Puntúa cada regla por número de
   * palabras clave encontradas y devuelve la de mayor puntaje (más preciso que
   * "la primera que coincide"). Las claves numéricas (404, 500) exigen límites
   * de palabra para no coincidir con «app.js:1500».
   */
  evaluarHeuristica(traza) {
    const texto = String(traza);
    let mejor = null;
    let mejorPuntaje = 0;

    for (const regla of Almacen.estado.reglas) {
      const puntaje = regla.palabras_clave.reduce((acc, kw) => {
        const patron = /^\d+$/.test(kw) ? `\\b${escaparRegex(kw)}\\b` : escaparRegex(kw);
        return acc + (new RegExp(patron, 'i').test(texto) ? 1 : 0);
      }, 0);
      if (puntaje > mejorPuntaje) { mejor = regla; mejorPuntaje = puntaje; }
    }

    if (mejor) {
      return {
        detectada: true,
        categoria: mejor.categoria,
        recomendacion: mejor.solucion_recomendada,
        completo: `[${mejor.categoria}] ${mejor.solucion_recomendada}`
      };
    }
    return {
      detectada: false,
      categoria: DIAGNOSTICO_GENERAL.categoria,
      recomendacion: DIAGNOSTICO_GENERAL.recomendacion,
      completo: `[${DIAGNOSTICO_GENERAL.categoria}] ${DIAGNOSTICO_GENERAL.recomendacion}`
    };
  },

  /** Valida los campos del formulario. Devuelve un objeto de errores (vacío si todo OK). */
  validar({ titulo, traza }) {
    const errores = {};
    if (titulo.length < CONFIG.MIN_TITULO || titulo.length > CONFIG.MAX_TITULO) {
      errores.titulo = `El título debe tener entre ${CONFIG.MIN_TITULO} y ${CONFIG.MAX_TITULO} caracteres.`;
    }
    if (traza.length < CONFIG.MIN_TRAZA || traza.length > CONFIG.MAX_TRAZA) {
      errores.traza = `La traza debe tener entre ${CONFIG.MIN_TRAZA} y ${CONFIG.MAX_TRAZA} caracteres.`;
    }
    return errores;
  },

  /** Genera un ID consecutivo único (INC-1003, INC-1004…). */
  siguienteId() {
    const max = Almacen.estado.incidencias.reduce((m, i) => {
      const n = parseInt(String(i.id).replace(/\D/g, ''), 10);
      return Number.isFinite(n) && n > m ? n : m;
    }, 1000);
    return `INC-${max + 1}`;
  },

  crearIncidencia({ titulo, lenguaje, severidad, traza }) {
    const analisis = this.evaluarHeuristica(traza);
    const registro = {
      id: this.siguienteId(),
      titulo, lenguaje, severidad,
      estado: 'Pendiente',
      traza_error: traza,
      diagnostico_ia: analisis.completo,
      fecha_registro: new Date().toISOString().slice(0, 10)
    };
    Almacen.estado.incidencias.unshift(registro);
    Almacen.guardar();
    return registro;
  },

  alternarEstado(id) {
    const inc = Almacen.estado.incidencias.find((i) => i.id === id);
    if (!inc) return null;
    inc.estado = inc.estado === 'Resuelto' ? 'Pendiente' : 'Resuelto';
    Almacen.guardar();
    return inc;
  },

  eliminar(id) {
    const idx = Almacen.estado.incidencias.findIndex((i) => i.id === id);
    if (idx === -1) return false;
    Almacen.estado.incidencias.splice(idx, 1);
    Almacen.guardar();
    return true;
  },

  filtrar(lista, { texto, severidad, estado }) {
    const q = texto.trim().toLowerCase();
    return lista.filter((i) =>
      (!q || i.titulo.toLowerCase().includes(q) ||
             i.traza_error.toLowerCase().includes(q) ||
             i.id.toLowerCase().includes(q)) &&
      (severidad === 'Todas' || i.severidad === severidad) &&
      (estado === 'Todos' || i.estado === estado)
    );
  },

  calcularKPIs(lista) {
    const total = lista.length;
    const resueltas = lista.filter((i) => i.estado === 'Resuelto').length;
    const criticas = lista.filter((i) => i.severidad === 'Crítica' && i.estado !== 'Resuelto').length;
    return {
      total, resueltas, criticas,
      tasa: total === 0 ? 0 : Math.round((resueltas / total) * 100),
      horas: (resueltas * CONFIG.HORAS_POR_RESOLUCION).toFixed(1)
    };
  },

  /** Neutraliza inyección de fórmulas en Excel/Sheets (=, +, -, @) y escapa comillas. */
  celdaCSV(valor) {
    let s = String(valor ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  },

  generarCSV(lista) {
    const cab = ['ID', 'Titulo', 'Lenguaje', 'Severidad', 'Estado', 'Fecha', 'Traza', 'Diagnostico'];
    const filas = lista.map((i) =>
      [i.id, i.titulo, i.lenguaje, i.severidad, i.estado, i.fecha_registro, i.traza_error, i.diagnostico_ia]
        .map((c) => this.celdaCSV(c)).join(',')
    );
    // BOM para que Excel interprete correctamente los acentos.
    return '\ufeff' + [cab.join(','), ...filas].join('\r\n');
  }
};

/* ==========================================================================
   CAPA 3 — PRESENTACIÓN
   ========================================================================== */
const UI = {
  toastTimer: null,
  expandidos: new Set(),   // IDs con traza expandida
  resolverDialogo: null,

  /* ---------- Feedback ---------- */
  toast(mensaje) {
    const el = $('toast');
    el.textContent = mensaje;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  },

  /** Diálogo de confirmación basado en <dialog>; devuelve Promise<boolean>. */
  confirmar({ titulo, mensaje, textoOk = 'Confirmar' }) {
    const dlg = $('confirm-dialog');
    $('dialog-title').textContent = titulo;
    $('dialog-message').textContent = mensaje;
    $('dialog-ok').textContent = textoOk;

    // Respaldo para navegadores sin <dialog>
    if (typeof dlg.showModal !== 'function') return Promise.resolve(window.confirm(mensaje));

    return new Promise((resolve) => {
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
      dlg.showModal();
    });
  },

  /** Marca un botón como "hecho" temporalmente (confirmación visual). */
  marcarBoton(btn, textoTemporal) {
    const original = btn.dataset.originalText ?? btn.textContent;
    btn.dataset.originalText = original;
    btn.textContent = textoTemporal;
    btn.classList.add('is-done');
    clearTimeout(btn._timer);
    btn._timer = setTimeout(() => {
      btn.textContent = original;
      btn.classList.remove('is-done');
    }, 1800);
  },

  async copiarAlPortapapeles(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch (_) {
      // Respaldo para contextos no seguros (http / file://)
      const ta = document.createElement('textarea');
      ta.value = texto;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (__) { /* ignora */ }
      ta.remove();
      return ok;
    }
  },

  /* ---------- Estado de filtros ---------- */
  leerFiltros() {
    return {
      texto: $('filtro-texto').value,
      severidad: $('filtro-severidad').value,
      estado: $('filtro-estado').value
    };
  },

  contarFiltrosActivos(f) {
    return (f.texto.trim() !== '') + (f.severidad !== 'Todas') + (f.estado !== 'Todos');
  },

  restablecerFiltros() {
    $('filtro-texto').value = '';
    $('filtro-severidad').value = 'Todas';
    $('filtro-estado').value = 'Todos';
    this.renderizarTabla();
  },

  /* ---------- Render: KPIs y barra de estado ---------- */
  renderizarKPIs() {
    const k = Motor.calcularKPIs(Almacen.estado.incidencias);
    $('kpi-total').textContent = k.total;
    $('kpi-tasa').textContent = `${k.tasa}%`;
    $('kpi-resueltas-sub').textContent = `${k.resueltas} de ${k.total} resueltas`;
    $('kpi-criticas').textContent = k.criticas;
    $('kpi-horas').textContent = `${k.horas} h`;
  },

  renderizarEstado(filtradas, filtros) {
    const { almacenamientoOk, ultimaActualizacion, origen } = Almacen.estado;
    const total = Almacen.estado.incidencias.length;
    const nFiltros = this.contarFiltrosActivos(filtros);

    // Almacenamiento
    const dot = $('storage-dot');
    dot.className = `dot ${almacenamientoOk ? 'dot-ok' : 'dot-warn'}`;
    if (!almacenamientoOk) {
      $('storage-text').textContent = 'Sin almacenamiento local: los cambios se perderán al cerrar';
    } else {
      const hora = ultimaActualizacion
        ? new Date(ultimaActualizacion).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
        : '—';
      $('storage-text').textContent = origen === 'local'
        ? `Datos guardados localmente · ${hora}`
        : 'Datos base cargados';
    }

    $('status-count').textContent = `${total} ${total === 1 ? 'registro' : 'registros'}`;

    // Filtros
    $('status-filters').hidden = nFiltros === 0;
    $('status-filters-text').textContent =
      `${nFiltros} ${nFiltros === 1 ? 'filtro activo' : 'filtros activos'} · ${filtradas.length} de ${total}`;
    $('btn-reset-filters').hidden = nFiltros === 0;

    $('filter-status-text').textContent = nFiltros > 0
      ? `Mostrando ${filtradas.length} de ${total} incidencias`
      : `Mostrando todas las incidencias (${total})`;
  },

  /* ---------- Render: bitácora ---------- */
  claseSeveridad(sev) {
    return { 'Crítica': 'sev-critica', 'Alta': 'sev-alta', 'Media': 'sev-media', 'Baja': 'sev-baja' }[sev] || 'sev-baja';
  },

  esTrazaLarga(traza) {
    return traza.split('\n').length > CONFIG.LINEAS_COLAPSADAS || traza.length > 160;
  },

  /** Estado vacío: distingue "sin datos" de "sin coincidencias". */
  htmlEstadoVacio(hayFiltros) {
    const icono = `<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;
    const titulo = hayFiltros ? 'Sin coincidencias' : 'La bitácora está vacía';
    const texto = hayFiltros
      ? 'Ninguna incidencia cumple los filtros actuales. Ajusta la búsqueda o restablece los filtros.'
      : 'Registra tu primer diagnóstico con el formulario o restaura las incidencias de ejemplo.';
    const accion = hayFiltros
      ? `<button type="button" class="btn btn-secondary btn-sm" data-action="reset-filters">Restablecer filtros</button>`
      : '';
    return `
      <tr class="empty-row">
        <td colspan="6" class="empty-cell">
          <div class="empty-state">
            ${icono}
            <strong>${titulo}</strong>
            <span>${texto}</span>
            <div class="empty-actions">
              ${accion}
              <button type="button" class="btn btn-ghost btn-sm" data-action="restore-base">Restaurar datos base</button>
            </div>
          </div>
        </td>
      </tr>`;
  },

  htmlFila(item) {
    const id = sanitizarHTML(item.id);
    const resuelto = item.estado === 'Resuelto';
    const larga = this.esTrazaLarga(item.traza_error);
    const expandida = this.expandidos.has(item.id);
    const colapsada = larga && !expandida;

    return `
      <tr data-row-id="${id}">
        <td class="cell-id" data-label="ID / Fecha">
          <strong>${id}</strong>
          <span class="cell-date">${sanitizarHTML(item.fecha_registro)}</span>
        </td>
        <td class="cell-main" data-label="Incidencia">
          <div class="incident-title">${sanitizarHTML(item.titulo)}</div>
          <div class="log-box">
            <code class="log-snippet${colapsada ? ' collapsed' : ''}" id="log-${id}">${sanitizarHTML(item.traza_error)}</code>
            <div class="log-tools">
              <button type="button" class="mini-btn" data-action="copy" data-id="${id}">Copiar traza</button>
              ${larga ? `<button type="button" class="mini-btn" data-action="expand" data-id="${id}" aria-expanded="${expandida}" aria-controls="log-${id}">${expandida ? 'Colapsar' : 'Ver completa'}</button>` : ''}
            </div>
          </div>
          <p class="ai-hint"><strong>Diagnóstico:</strong> ${sanitizarHTML(item.diagnostico_ia)}</p>
        </td>
        <td data-label="Entorno">${sanitizarHTML(item.lenguaje)}</td>
        <td data-label="Severidad"><span class="badge ${this.claseSeveridad(item.severidad)}">${sanitizarHTML(item.severidad)}</span></td>
        <td data-label="Estado"><span class="badge ${resuelto ? 'est-resuelto' : 'est-pendiente'}">${sanitizarHTML(item.estado)}</span></td>
        <td class="actions-cell" data-label="Acciones">
          <button type="button" class="btn btn-secondary btn-xs" data-action="toggle" data-id="${id}">${resuelto ? 'Reabrir' : 'Resolver'}</button>
          <button type="button" class="btn btn-ghost btn-xs is-danger" data-action="delete" data-id="${id}">Eliminar</button>
        </td>
      </tr>`;
  },

  renderizarTabla() {
    const filtros = this.leerFiltros();
    const filtradas = Motor.filtrar(Almacen.estado.incidencias, filtros);
    const hayFiltros = this.contarFiltrosActivos(filtros) > 0;

    $('incidents-tbody').innerHTML = filtradas.length
      ? filtradas.map((i) => this.htmlFila(i)).join('')
      : this.htmlEstadoVacio(hayFiltros);

    this.renderizarEstado(filtradas, filtros);
  },

  refrescar() {
    this.renderizarKPIs();
    this.renderizarTabla();
  },

  /* ---------- Formulario ---------- */
  actualizarVistaPrevia() {
    const texto = $('traza').value;
    const largo = texto.length;
    const contador = $('char-counter');
    contador.textContent = `${largo} / ${CONFIG.MAX_TRAZA}`;
    contador.classList.toggle('is-near', largo > CONFIG.MAX_TRAZA * 0.9);

    const caja = $('live-preview');
    const badge = $('preview-category');
    const consejo = $('preview-advice');

    if (texto.trim().length < CONFIG.MIN_TRAZA) {
      caja.classList.remove('is-active');
      badge.textContent = 'En espera…';
      consejo.textContent = `Escribe o pega al menos ${CONFIG.MIN_TRAZA} caracteres para identificar patrones automáticamente.`;
      return;
    }
    const r = Motor.evaluarHeuristica(texto);
    caja.classList.add('is-active');
    badge.textContent = r.categoria;
    consejo.textContent = r.recomendacion;
  },

  mostrarErrores(errores = {}) {
    for (const campo of ['titulo', 'traza']) {
      const input = $(campo);
      const msg = $(`err-${campo}`);
      msg.textContent = errores[campo] ?? '';
      if (errores[campo]) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  },

  limpiarFormulario() {
    $('incident-form').reset();
    this.mostrarErrores();
    this.actualizarVistaPrevia();
  },

  cargarPreset(clave) {
    const p = PRESETS_EJEMPLO[clave];
    if (!p) return;
    $('titulo').value = p.titulo;
    $('lenguaje').value = p.lenguaje;
    $('severidad').value = p.severidad;
    $('traza').value = p.traza;
    this.mostrarErrores();
    this.actualizarVistaPrevia();
    this.toast('Ejemplo cargado: pulsa «Analizar» para registrarlo.');
  },

  enviarFormulario(evento) {
    evento.preventDefault();
    const datos = {
      titulo: $('titulo').value.trim(),
      lenguaje: $('lenguaje').value,
      severidad: $('severidad').value,
      traza: $('traza').value.trim()
    };
    const errores = Motor.validar(datos);
    this.mostrarErrores(errores);
    if (Object.keys(errores).length) {
      $(Object.keys(errores)[0]).focus();
      return;
    }
    const nuevo = Motor.crearIncidencia(datos);
    this.limpiarFormulario();
    this.refrescar();
    this.toast(`Incidencia ${nuevo.id} diagnosticada y registrada.`);
  },

  /* ---------- Acciones en la bitácora (delegación de eventos) ---------- */
  async manejarAccionTabla(evento) {
    const btn = evento.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;

    switch (action) {
      case 'toggle': {
        const inc = Motor.alternarEstado(id);
        if (inc) { this.refrescar(); this.toast(`${id} marcada como ${inc.estado.toLowerCase()}.`); }
        break;
      }
      case 'delete': {
        const ok = await this.confirmar({
          titulo: 'Eliminar incidencia',
          mensaje: `¿Eliminar ${id} de la bitácora? Esta acción no se puede deshacer.`,
          textoOk: 'Eliminar'
        });
        if (ok && Motor.eliminar(id)) {
          this.expandidos.delete(id);
          this.refrescar();
          this.toast(`Incidencia ${id} eliminada.`);
        }
        break;
      }
      case 'expand': {
        // Se alterna en el DOM sin re-renderizar para conservar el foco.
        const abierta = !this.expandidos.has(id);
        if (abierta) this.expandidos.add(id); else this.expandidos.delete(id);
        btn.closest('.log-box').querySelector('.log-snippet').classList.toggle('collapsed', !abierta);
        btn.textContent = abierta ? 'Colapsar' : 'Ver completa';
        btn.setAttribute('aria-expanded', String(abierta));
        break;
      }
      case 'copy': {
        const inc = Almacen.estado.incidencias.find((i) => i.id === id);
        if (!inc) return;
        const ok = await this.copiarAlPortapapeles(inc.traza_error);
        if (ok) { this.marcarBoton(btn, '¡Copiado!'); this.toast(`Traza de ${id} copiada al portapapeles.`); }
        else this.toast('No se pudo copiar. Selecciona el texto manualmente.');
        break;
      }
      case 'reset-filters': this.restablecerFiltros(); break;
      case 'restore-base': await this.restaurarBase(); break;
      default: break;
    }
  },

  async restaurarBase() {
    const ok = await this.confirmar({
      titulo: 'Restaurar datos base',
      mensaje: 'Se descartarán las incidencias registradas localmente y se recargarán las de data.json.',
      textoOk: 'Restaurar'
    });
    if (!ok) return;
    await Almacen.restaurarBase();
    this.expandidos.clear();
    this.restablecerFiltros();
    this.renderizarKPIs();
    this.toast('Datos base restaurados.');
  },

  /* ---------- Exportación ---------- */
  descargar(contenido, nombre, mime) {
    const url = URL.createObjectURL(new Blob([contenido], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  exportarJSON() {
    this.descargar(JSON.stringify(Almacen.estado.incidencias, null, 2), 'reporte_devbugger_ai.json', 'application/json');
    this.toast('Reporte JSON descargado.');
  },

  exportarCSV() {
    this.descargar(Motor.generarCSV(Almacen.estado.incidencias), 'reporte_devbugger_ai.csv', 'text/csv;charset=utf-8;');
    this.toast('Reporte CSV descargado.');
  },

  /* ---------- Tema ---------- */
  aplicarTema(tema) {
    document.documentElement.dataset.theme = tema;
    $('theme-icon').textContent = tema === 'dark' ? '☾' : '☀';
  },

  alternarTema() {
    const nuevo = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    this.aplicarTema(nuevo);
    try { localStorage.setItem(CONFIG.THEME_KEY, nuevo); } catch (_) { /* ignora */ }
  },

  /* ---------- Enlace de eventos ---------- */
  enlazarEventos() {
    const form = $('incident-form');
    form.addEventListener('submit', (e) => this.enviarFormulario(e));
    $('traza').addEventListener('input', () => this.actualizarVistaPrevia());
    $('traza').addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') form.requestSubmit();
    });
    // Limpia el error de un campo en cuanto el usuario lo corrige
    ['titulo', 'traza'].forEach((c) => $(c).addEventListener('input', () => {
      if ($(c).getAttribute('aria-invalid')) {
        $(c).removeAttribute('aria-invalid');
        $(`err-${c}`).textContent = '';
      }
    }));

    $('btn-clear-form').addEventListener('click', () => this.limpiarFormulario());
    document.querySelectorAll('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => this.cargarPreset(b.dataset.preset)));

    $('filtro-texto').addEventListener('input', () => this.renderizarTabla());
    $('filtro-severidad').addEventListener('change', () => this.renderizarTabla());
    $('filtro-estado').addEventListener('change', () => this.renderizarTabla());
    $('btn-reset-filters').addEventListener('click', () => this.restablecerFiltros());
    $('btn-status-reset').addEventListener('click', () => this.restablecerFiltros());

    $('btn-export-json').addEventListener('click', () => this.exportarJSON());
    $('btn-export-csv').addEventListener('click', () => this.exportarCSV());
    $('btn-restore-base').addEventListener('click', () => this.restaurarBase());
    $('btn-theme').addEventListener('click', () => this.alternarTema());

    $('incidents-tbody').addEventListener('click', (e) => this.manejarAccionTabla(e));
  },

  iniciar() {
    this.aplicarTema(document.documentElement.dataset.theme || 'light');
    this.enlazarEventos();
    this.actualizarVistaPrevia();
    this.refrescar();
  }
};

/* ==========================================================================
   ARRANQUE
   ========================================================================== */
document.addEventListener('DOMContentLoaded', async () => {
  await Almacen.inicializar();
  UI.iniciar();
});
