/**
 * app.js — DAA LOGISTICS / bilo-pos (Interfaz Táctil estilo Loyverse POS)
 * Mantiene compatibilidad total con StoreData (Neon PostgreSQL), entregas.html,
 * preventa.html, autenticación actual y archivos offline (.json).
 */

// =========================================================================
// 1. UTILIDADES GENERALES Y EQUIVALENCIAS DE INVENTARIO
//    1 Cajetilla (Pack)    = 1 cajetilla  (20 cigarrillos)
//    1 Cartón (Paquete)    = 10 cajetillas (200 cigarrillos)
//    1 Caja (Cajón)        = 500 cajetillas (50 cartones / 10,000 cigarrillos)
// =========================================================================

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(val) {
  const n = Number(val) || 0;
  return `S/ ${n.toFixed(2)}`;
}

function inferProductType(prod) {
  const tp = prod?.tipo_producto;
  if (tp === 'cigarro' || tp === 'chicle' || tp === 'cuete' || tp === 'general') return tp;
  const cat = String(prod?.categoria || '').toLowerCase();
  if (cat.includes('chicle') || cat.includes('golosina')) return 'chicle';
  if (cat.includes('cuete') || cat.includes('pirotecn')) return 'cuete';
  const txt = `${prod?.nombre || ''} ${prod?.descripcion || ''}`.toLowerCase();
  if (/\b(chicle|chicles|trident|boomer|clorets|chupet[ií]n|caramelo|golosina)\b/.test(txt)) return 'chicle';
  if (/\b(cuete|cuetes|cohete|cohetecillo|rascapie|pirotecn|silbador|chispita)\b/.test(txt)) return 'cuete';
  return 'cigarro';
}

function getProductTypeEmoji(prod) {
  const t = inferProductType(prod);
  if (t === 'chicle') return '🍬';
  if (t === 'cuete') return '🧨';
  if (t === 'general') return '📦';
  return '🚬';
}

function getProductRates(prod) {
  const tipo = inferProductType(prod);
  if (tipo === 'cigarro') {
    return { packMult: 10, boxMult: 500, useBoxWrap: true };
  }
  const udsPorCaja = Math.max(1, parseInt(prod?.uds_por_paquete, 10) || 10);
  const cajasPorCajon = Math.max(0, parseInt(prod?.paquetes_por_cajon, 10) || 0);
  const hasBox = cajasPorCajon > 0 || (Number(prod?.precio_cajon) || 0) > 0 || (parseInt(prod?.stock_cajon, 10) || 0) > 0;
  const effCajas = hasBox ? (cajasPorCajon > 0 ? cajasPorCajon : 20) : 0;
  const useBoxWrap = effCajas > 0;
  return {
    packMult: udsPorCaja,
    boxMult: useBoxWrap ? udsPorCaja * effCajas : udsPorCaja * 1000000,
    useBoxWrap,
    effCajas,
  };
}

function getPresentationMultiplier(presentation, prod = null) {
  const p = String(presentation || '').toLowerCase();
  const r = getProductRates(prod);
  if (p === 'cajon' || p === 'caja') return r.boxMult;
  if (p === 'paquete' || p === 'carton' || p === 'cartón') return r.packMult;
  return 1;
}

function getPresentationLabel(presentation, prodOrItem = null) {
  if (prodOrItem?.presentacion_label) return prodOrItem.presentacion_label;
  let ref = prodOrItem;
  if (ref && !ref.tipo_producto && !ref.categoria && ref.id && typeof AppState !== 'undefined') {
    ref = AppState.products?.find((x) => String(x.id) === String(ref.id)) || ref;
  }
  const tipo = inferProductType(ref);
  const p = String(presentation || '').toLowerCase();

  if (tipo === 'chicle') {
    if (p === 'cajon' || p === 'caja') return 'Cajón Master';
    if (p === 'paquete' || p === 'carton' || p === 'cartón') return 'Caja de Chicle';
    return 'Unidad / Tira';
  }
  if (tipo === 'cuete') {
    if (p === 'cajon' || p === 'caja') return 'Cajón / Bulto';
    if (p === 'paquete' || p === 'carton' || p === 'cartón') return 'Caja de Cuete';
    return 'Unidad / Paq.';
  }
  if (tipo === 'general') {
    if (p === 'cajon' || p === 'caja') return 'Cajón';
    if (p === 'paquete' || p === 'carton' || p === 'cartón') return 'Caja / Paquete';
    return 'Unidad';
  }

  if (p === 'cajon' || p === 'caja') return 'Caja';
  if (p === 'paquete' || p === 'carton' || p === 'cartón') return 'Cartón';
  return 'Cajetilla';
}

function getProductTotalUnits(prod) {
  const r = getProductRates(prod);
  return (parseInt(prod.stock_cajetilla, 10) || 0) +
         ((parseInt(prod.stock_paquete, 10) || 0) * r.packMult) +
         ((parseInt(prod.stock_cajon, 10) || 0) * r.boxMult);
}

function updateProductStockFromTotal(prod, totalUnits) {
  const r = getProductRates(prod);
  const safe = Math.max(0, Math.floor(Number(totalUnits) || 0));
  if (r.useBoxWrap) {
    prod.stock_cajon = Math.floor(safe / r.boxMult);
    const rem = safe % r.boxMult;
    prod.stock_paquete = Math.floor(rem / r.packMult);
    prod.stock_cajetilla = rem % r.packMult;
  } else {
    prod.stock_cajon = 0;
    prod.stock_paquete = Math.floor(safe / r.packMult);
    prod.stock_cajetilla = safe % r.packMult;
  }
}

function formatStockReadable(prod) {
  const total = getProductTotalUnits(prod);
  if (total <= 0) return 'Agotado';
  const tipo = inferProductType(prod);
  const r = getProductRates(prod);

  const cajones = r.useBoxWrap ? Math.floor(total / r.boxMult) : 0;
  const rem = r.useBoxWrap ? (total % r.boxMult) : total;
  const paquetes = Math.floor(rem / r.packMult);
  const sueltos = rem % r.packMult;

  const parts = [];
  if (tipo === 'cigarro') {
    if (cajones > 0) parts.push(`${cajones} ${cajones === 1 ? 'caja' : 'cajas'}`);
    if (paquetes > 0) parts.push(`${paquetes} ${paquetes === 1 ? 'cartón' : 'cartones'}`);
    if (sueltos > 0) parts.push(`${sueltos} ${sueltos === 1 ? 'cajetilla' : 'cajetillas'}`);
  } else {
    if (cajones > 0) parts.push(`${cajones} ${cajones === 1 ? 'cajón' : 'cajones'}`);
    if (paquetes > 0) parts.push(`${paquetes} ${paquetes === 1 ? 'caja' : 'cajas'}`);
    if (sueltos > 0) parts.push(`${sueltos} ${sueltos === 1 ? 'und.' : 'uds.'}`);
  }
  return parts.join(' + ');
}

function inferCategory(prod) {
  if (prod.categoria) return prod.categoria;
  const tipo = inferProductType(prod);
  if (tipo === 'chicle') return 'Chicles / Golosinas';
  if (tipo === 'cuete') return 'Cuetes / Pirotecnia';
  const txt = `${prod.nombre || ''} ${prod.descripcion || ''} ${prod.marca || ''}`.toLowerCase();
  if (/menta|c[aá]psula|click|mora|sand[ií]a|ice|fresh|florcita|uva|berry|lim[oó]n/.test(txt)) {
    return 'Mentolados / Cápsula';
  }
  if (/gold|suave|light|silver|blanco|white|blue|azul/.test(txt)) {
    return 'Suaves / Gold';
  }
  if (/encendedor|papel|filtro|accesorio|f[oó]sforo/.test(txt)) {
    return 'Accesorios';
  }
  return 'Clásicos / Rojos';
}

function inferPackColor(prod) {
  if (prod.color) return prod.color;
  const tipo = inferProductType(prod);
  if (tipo === 'chicle') return '#EC4899';
  if (tipo === 'cuete') return '#D97706';
  const txt = `${prod.nombre || ''} ${prod.descripcion || ''}`.toLowerCase();
  if (/mora|uva|purple|morado|berry/.test(txt)) return '#7C3AED';
  if (/menta|verde|sand[ií]a|fresh|lim[oó]n|green/.test(txt)) return '#16A34A';
  if (/gold|dorado|amarillo|camel/.test(txt)) return '#D97706';
  if (/blue|azul|ice|celeste|florcita/.test(txt)) return '#0284C7';
  if (/black|negro|intenso|cohiba/.test(txt)) return '#1E293B';
  return '#DC2626';
}

function getInitials(name) {
  const words = String(name || 'CG').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return String(name || 'CG').slice(0, 2).toUpperCase();
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('pos-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const MONTH_SHORT_ES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

const DAY_NAMES_SHORT_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function getTodayDateKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).slice(0, 10);
}

function getCurrentMonthKey() {
  return getTodayDateKey().slice(0, 7);
}

function getOrderDateKey(order) {
  if (!order) return getTodayDateKey();
  const f = String(order.fecha || '').trim();
  const dmy = f.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${String(dmy[2]).padStart(2, '0')}-${String(dmy[1]).padStart(2, '0')}`;
  }
  const ymd = f.match(/^(\d{4})[\/\-](\d{2})[\/\-](\d{2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }
  const idStr = `${order.id || ''} ${order.folio || ''}`;
  const idMatch = idStr.match(/(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/);
  if (idMatch) {
    return `${idMatch[1]}-${idMatch[2]}-${idMatch[3]}`;
  }
  if (order.createdAtIso) {
    const dt = new Date(order.createdAtIso);
    if (!Number.isNaN(dt.getTime())) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dt).slice(0, 10);
    }
  }
  return getTodayDateKey();
}

function getOrderMonthKey(order) {
  return getOrderDateKey(order).slice(0, 7);
}

function getWeekMondayDateKey(ymdStr) {
  const parts = String(ymdStr || getTodayDateKey()).split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return getTodayDateKey();
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay(); // 0=Dom, 1=Lun..6=Sab
  const diff = dow === 0 ? -6 : (1 - dow);
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function inferGranularityFromKey(periodKey, fallback = 'month') {
  const k = String(periodKey || '');
  if (k.startsWith('DAY:')) return 'day';
  if (k.startsWith('WEEK:')) return 'week';
  if (k.startsWith('YEAR:')) return 'year';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(k)) return 'month';
  return fallback;
}

function getCurrentPeriodKey(granularity = 'month') {
  const today = getTodayDateKey();
  if (granularity === 'day') return `DAY:${today}`;
  if (granularity === 'week') return `WEEK:${getWeekMondayDateKey(today)}`;
  if (granularity === 'year') return `YEAR:${today.slice(0, 4)}`;
  return today.slice(0, 7);
}

function getOrderPeriodKey(order, granularity = 'month') {
  const ymd = getOrderDateKey(order);
  if (granularity === 'day') return `DAY:${ymd}`;
  if (granularity === 'week') return `WEEK:${getWeekMondayDateKey(ymd)}`;
  if (granularity === 'year') return `YEAR:${ymd.slice(0, 4)}`;
  return ymd.slice(0, 7);
}

function doesArchiveMatchGranularity(archiveKey, granularity = 'month') {
  const k = String(archiveKey || '');
  if (granularity === 'day') return /^DAY:\d{4}-\d{2}-\d{2}$/.test(k);
  if (granularity === 'week') return /^WEEK:\d{4}-\d{2}-\d{2}$/.test(k);
  if (granularity === 'year') return /^YEAR:\d{4}$/.test(k);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
}

function getPeriodSortValue(periodKey) {
  return String(periodKey || '').replace(/^(DAY:|WEEK:|YEAR:)/, '');
}

function getGranularityUnitName(granularity = 'month') {
  if (granularity === 'day') return 'Día';
  if (granularity === 'week') return 'Semana';
  if (granularity === 'year') return 'Año';
  return 'Mes';
}

function getGranularityAllLabel(granularity = 'month') {
  if (granularity === 'day') return 'Todos los días (Total)';
  if (granularity === 'week') return 'Todas las semanas (Total)';
  if (granularity === 'year') return 'Todos los años (Total)';
  return 'Todos los meses (Total)';
}

function formatMonthLabel(monthKey) {
  if (!monthKey || monthKey === 'all') return 'Todos los meses';
  const m = String(monthKey).match(/^(\d{4})-(\d{2})$/);
  if (!m) return formatPeriodLabel(monthKey);
  const idx = parseInt(m[2], 10) - 1;
  return `${MONTH_NAMES_ES[idx] || m[2]} ${m[1]}`;
}

function formatPeriodLabel(periodKey, granularity = 'month') {
  if (!periodKey || periodKey === 'all') return getGranularityAllLabel(granularity);
  const k = String(periodKey);

  const dayMatch = k.match(/^DAY:(\d{4})-(\d{2})-(\d{2})$/);
  if (dayMatch) {
    const y = parseInt(dayMatch[1], 10);
    const m = parseInt(dayMatch[2], 10);
    const d = parseInt(dayMatch[3], 10);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dowName = DAY_NAMES_SHORT_ES[dt.getUTCDay()] || '';
    const mShort = MONTH_SHORT_ES[m - 1] || dayMatch[2];
    const isToday = `${dayMatch[1]}-${dayMatch[2]}-${dayMatch[3]}` === getTodayDateKey();
    return `${dowName} ${String(d).padStart(2, '0')} ${mShort} ${y}${isToday ? ' (Hoy)' : ''}`;
  }

  const weekMatch = k.match(/^WEEK:(\d{4})-(\d{2})-(\d{2})$/);
  if (weekMatch) {
    const y = parseInt(weekMatch[1], 10);
    const m = parseInt(weekMatch[2], 10);
    const d = parseInt(weekMatch[3], 10);
    const dtStart = new Date(Date.UTC(y, m - 1, d));
    const dtEnd = new Date(Date.UTC(y, m - 1, d + 6));
    const sDay = String(dtStart.getUTCDate()).padStart(2, '0');
    const sMon = MONTH_SHORT_ES[dtStart.getUTCMonth()] || '';
    const sYr = dtStart.getUTCFullYear();
    const eDay = String(dtEnd.getUTCDate()).padStart(2, '0');
    const eMon = MONTH_SHORT_ES[dtEnd.getUTCMonth()] || '';
    const eYr = dtEnd.getUTCFullYear();
    const isCurrWeek = `${weekMatch[1]}-${weekMatch[2]}-${weekMatch[3]}` === getWeekMondayDateKey(getTodayDateKey());
    const rangeTxt = sYr === eYr
      ? `Semana ${sDay} ${sMon} – ${eDay} ${eMon} ${eYr}`
      : `Semana ${sDay} ${sMon} ${sYr} – ${eDay} ${eMon} ${eYr}`;
    return `${rangeTxt}${isCurrWeek ? ' (Actual)' : ''}`;
  }

  const yearMatch = k.match(/^YEAR:(\d{4})$/);
  if (yearMatch) {
    return `Año ${yearMatch[1]}`;
  }

  const monthMatch = k.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const idx = parseInt(monthMatch[2], 10) - 1;
    return `${MONTH_NAMES_ES[idx] || monthMatch[2]} ${monthMatch[1]}`;
  }

  return k;
}

function downloadFile(filename, content, type = 'text') {
  const dataStr = type === 'base64'
    ? content
    : 'data:text/plain;charset=utf-8,\uFEFF' + encodeURIComponent(content);
  const a = document.createElement('a');
  a.setAttribute('href', dataStr);
  a.setAttribute('download', filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// =========================================================================
// 2. ESTADO GLOBAL Y CAPA OFFLINE-FIRST + COLA DE SINCRONIZACIÓN
// =========================================================================
const CACHE_STORE_KEY = 'bilo_pos_cache_store_v2';
const CACHE_POS_KEY = 'bilo_pos_cache_pos_v2';
const SYNC_QUEUE_KEY = 'bilo_pos_sync_queue_v2';

const DEFAULT_SETTINGS = {
  printerWidth: '80mm',
  businessName: 'DAA LOGISTICS',
  businessSubtitle: 'Distribuidora de Cigarros',
  receiptFooter: '¡Gracias por su preferencia!',
  autoPrint: false,
};

const AppState = {
  currentView: 'pos-view',
  products: [],
  orders: [],
  clients: [],
  session: { role: 'admin', nombre: 'BILO (Admin)', username: 'BILO' },
  activeShift: null,
  shiftHistory: [],
  discounts: [],
  settings: { ...DEFAULT_SETTINGS },
  monthlyArchives: [],
  expenses: [],

  // Filtros POS
  activeCategory: 'all',
  activeBrand: 'all',
  activePresentationFilter: 'all', // 'all' | 'cajetilla' | 'paquete' | 'cajon'
  searchQuery: '',

  // Ticket activo
  cart: [], // { product, presentation, qty, activePrice, basePrice, isCustomPrice, costo, discountType, discountVal }
  selectedClient: null, // objeto cliente o null (Cliente General)
  operationType: 'Venta Directa', // 'Venta Directa' | 'Preventa Ruta' | 'Delivery'
  ticketDiscount: { type: 'none', val: 0, label: '' },
  editingPendingOrderId: null, // si se cargó un pedido guardado para cobrarlo

  // Modales activos
  tierModalProduct: null,
  tierModalPres: 'cajetilla',
  lineEditIndex: -1,
  checkoutMethod: 'Efectivo',
  checkoutHasCredit: false,
  lastReceiptOrder: null,
  pricingClientId: null,
  notifiedCreditAlarms: {},

  // Recibos / Historial
  receiptsFilter: 'all',
  receiptsMonthFilter: 'all',
  selectedReceiptId: null,
  selectedBulkIds: [],
  pendingBulkDeleteIds: [],
  editOrderItems: [],

  // Catálogo foto / color
  uploadedImageBase64: '',
  selectedPackColor: '#DC2626',

  // Analíticas de stock y periodos (Día / Semana / Mes / Año)
  stockProfitMode: 'actual', // 'actual' | 'cajetilla' | 'paquete' | 'cajon'
  analyticsGranularity: 'day', // 'day' | 'week' | 'month' | 'year'
  analyticsMonthFilter: 'all',
  analyticsShowDetail: false,
  archivedPeriodCache: {},

  // Red
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  syncing: false,
};

function readQueue() {
  try {
    const raw = localStorage.getItem(SYNC_QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeQueue(q) {
  try {
    localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(q));
  } catch (e) {
    console.error('Error guardando cola offline:', e);
  }
  updateConnectionBadge();
}

function saveStoreCache() {
  try {
    localStorage.setItem(CACHE_STORE_KEY, JSON.stringify({
      products: AppState.products,
      orders: AppState.orders,
      clients: AppState.clients,
      updatedAt: Date.now(),
    }));
  } catch (e) {
    console.warn('No se pudo actualizar caché local StoreData:', e);
  }
}

function savePosCache() {
  try {
    localStorage.setItem(CACHE_POS_KEY, JSON.stringify({
      session: AppState.session,
      activeShift: AppState.activeShift,
      shiftHistory: AppState.shiftHistory,
      discounts: AppState.discounts,
      settings: AppState.settings,
      monthlyArchives: AppState.monthlyArchives,
      expenses: AppState.expenses,
      updatedAt: Date.now(),
    }));
  } catch (e) {
    console.warn('No se pudo actualizar caché local POS:', e);
  }
}

function loadLocalCaches() {
  try {
    const storeRaw = localStorage.getItem(CACHE_STORE_KEY);
    if (storeRaw) {
      const s = JSON.parse(storeRaw);
      if (Array.isArray(s.products)) AppState.products = s.products;
      if (Array.isArray(s.orders)) AppState.orders = s.orders;
      if (Array.isArray(s.clients)) AppState.clients = s.clients;
    }
  } catch {}
  try {
    const posRaw = localStorage.getItem(CACHE_POS_KEY);
    if (posRaw) {
      const p = JSON.parse(posRaw);
      if (p.session) AppState.session = p.session;
      if (p.activeShift !== undefined) AppState.activeShift = p.activeShift;
      if (Array.isArray(p.shiftHistory)) AppState.shiftHistory = p.shiftHistory;
      if (Array.isArray(p.discounts)) AppState.discounts = p.discounts;
      if (p.settings) AppState.settings = { ...DEFAULT_SETTINGS, ...p.settings };
      if (Array.isArray(p.monthlyArchives)) AppState.monthlyArchives = p.monthlyArchives;
      if (Array.isArray(p.expenses)) AppState.expenses = p.expenses;
    }
  } catch {}
}

function enqueueSync(kind, payload) {
  const q = readQueue();
  if (kind === 'store') {
    // Un solo pendiente de catálogo/clientes: se combinan los campos a enviar
    const existing = q.find((item) => item.kind === 'store');
    if (existing) {
      existing.payload = { ...existing.payload, ...payload };
      writeQueue(q);
      return;
    }
  }
  q.push({
    id: 'sync_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    kind,
    payload,
    createdAt: new Date().toISOString(),
  });
  writeQueue(q);
}

function isNetworkError(err) {
  return !navigator.onLine || err instanceof TypeError || err?.name === 'AbortError';
}

function applyPosState(data) {
  if (!data) return;
  if (data.session) AppState.session = data.session;
  if (data.activeShift !== undefined) AppState.activeShift = data.activeShift;
  if (Array.isArray(data.shiftHistory)) AppState.shiftHistory = data.shiftHistory;
  if (Array.isArray(data.discounts)) AppState.discounts = data.discounts;
  if (data.settings) AppState.settings = { ...DEFAULT_SETTINGS, ...data.settings };
  if (Array.isArray(data.monthlyArchives)) AppState.monthlyArchives = data.monthlyArchives;
  if (Array.isArray(data.expenses)) AppState.expenses = data.expenses;
  savePosCache();
}

/** Aplica en local exactamente lo que hará el servidor (para trabajar sin conexión). */
function applyOrderLocally(order) {
  const idx = AppState.orders.findIndex((o) => o.id === order.id);
  const prev = idx > -1 ? AppState.orders[idx] : null;
  if (prev && prev.stockDeducted !== false && prev.estado_pago !== 'Anulado') {
    adjustStockForOrderItems(prev.items, +1);
  }
  adjustStockForOrderItems(order.items, -1);

  const getPaidAmtLocal = (o) => {
    if (!o || o.estado_pago === 'Pendiente' || o.estado_pago === 'Anulado') return 0;
    if (o.estado_pago === 'Crédito' || o.es_credito) {
      return Math.max(0, Number(o.monto_pagado ?? (Number(o.total || 0) - Number(o.saldo_pendiente || 0))) || 0);
    }
    return Math.max(0, Number(o.total) || 0);
  };

  const prevPaidAmt = getPaidAmtLocal(prev);
  const nowPaidAmt = getPaidAmtLocal(order);
  const deltaPaid = Number((nowPaidAmt - prevPaidAmt).toFixed(2));

  if (deltaPaid > 0.004 && AppState.activeShift) {
    const sh = AppState.activeShift;
    const m = String(order.metodo).toLowerCase();
    if (m.includes('yape') || m.includes('plin')) sh.salesYapePlin += deltaPaid;
    else if (m.includes('transfer')) sh.salesTransfer += deltaPaid;
    else if (m.includes('tarj')) sh.salesCard += deltaPaid;
    else { sh.salesCash += deltaPaid; sh.expectedCash += deltaPaid; }
    sh.salesCount += 1;
    order.turno_id = sh.id;
    savePosCache();
  }

  const stored = { ...(prev || {}), ...order, folio: prev?.folio || order.folio, pendingSync: true };
  if (idx > -1) AppState.orders[idx] = stored;
  else AppState.orders.unshift(stored);
  saveStoreCache();
  return stored;
}

function applyVoidLocally(orderId) {
  const order = AppState.orders.find((o) => o.id === orderId);
  if (!order || order.estado_pago === 'Anulado') return order;
  if (order.stockDeducted !== false) adjustStockForOrderItems(order.items, +1);
  const paidAmt = (order.estado_pago === 'Crédito' || order.es_credito)
    ? Math.max(0, Number(order.monto_pagado ?? (Number(order.total || 0) - Number(order.saldo_pendiente || 0))) || 0)
    : ((order.estado_pago || 'Pagado') === 'Pagado' ? (Number(order.total) || 0) : 0);
  const sh = AppState.activeShift;
  if (paidAmt > 0.004 && sh && order.turno_id && String(order.turno_id) === String(sh.id)) {
    const m = String(order.metodo).toLowerCase();
    if (m.includes('yape') || m.includes('plin')) sh.salesYapePlin = Math.max(0, sh.salesYapePlin - paidAmt);
    else if (m.includes('transfer')) sh.salesTransfer = Math.max(0, sh.salesTransfer - paidAmt);
    else if (m.includes('tarj')) sh.salesCard = Math.max(0, sh.salesCard - paidAmt);
    else { sh.salesCash = Math.max(0, sh.salesCash - paidAmt); sh.expectedCash -= paidAmt; }
    sh.refundsTotal = (sh.refundsTotal || 0) + paidAmt;
    savePosCache();
  }
  order.estado_pago = 'Anulado';
  order.deliveryStatus = 'Anulado';
  order.stockDeducted = false;
  order.voidedAt = new Date().toISOString();
  order.pendingSync = true;
  saveStoreCache();
  return order;
}

function mergeServerOrderResult(data) {
  if (Array.isArray(data.products)) AppState.products = data.products;
  if (data.order) {
    const idx = AppState.orders.findIndex((o) => o.id === data.order.id);
    if (idx > -1) AppState.orders[idx] = data.order;
    else AppState.orders.unshift(data.order);
  }
  applyPosState(data);
  saveStoreCache();
}

async function postPos(payload) {
  const res = await fetch('/api/pos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const DataService = {
  async fetchServerState() {
    const [storeRes, posRes] = await Promise.all([
      fetch('/api/data', { cache: 'no-store' }),
      fetch('/api/pos', { cache: 'no-store' }),
    ]);
    if (storeRes.status === 401 || posRes.status === 401) {
      window.location.href = '/';
      return;
    }
    if (storeRes.ok) {
      const data = await storeRes.json();
      AppState.products = Array.isArray(data.products) ? data.products : [];
      AppState.orders = Array.isArray(data.orders) ? data.orders : [];
      AppState.clients = Array.isArray(data.clients) && data.clients.length > 0
        ? data.clients
        : [{ id: 'c1', nombre: 'Cliente General', telefono: '-', email: '' }];
      saveStoreCache();
    }
    if (posRes.ok) applyPosState(await posRes.json());
  },

  async init() {
    loadLocalCaches();
    if (!navigator.onLine) {
      AppState.isOnline = false;
      updateConnectionBadge();
      return;
    }
    try {
      // Primero subir lo pendiente; luego leer el estado real de Neon
      if (readQueue().length) await this.flushSyncQueue(true, false);
      if (!readQueue().length) await this.fetchServerState();
      AppState.isOnline = true;
    } catch (err) {
      console.warn('Modo offline activo al iniciar:', err);
      AppState.isOnline = false;
    }
    updateConnectionBadge();
  },

  /** Catálogo y clientes (solo se envían los campos indicados). */
  async persistStore(fields) {
    saveStoreCache();
    const body = {};
    if (fields.products) body.products = AppState.products;
    if (fields.clients) body.clients = AppState.clients;
    if (fields.orders) body.orders = AppState.orders;

    if (!navigator.onLine) {
      AppState.isOnline = false;
      enqueueSync('store', { ...fields });
      return false;
    }
    try {
      const res = await fetch('/api/data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      AppState.isOnline = true;
      updateConnectionBadge();
      return true;
    } catch (err) {
      console.warn('Fallo al guardar en Neon, queda en cola:', err);
      AppState.isOnline = false;
      enqueueSync('store', { ...fields });
      return false;
    }
  },

  /** Venta / pedido guardado / edición: atómico en el servidor. Devuelve { order, offline, warnings }. */
  async commitOrder(order) {
    const queued = readQueue().some((i) => i.kind === 'commit_order' || i.kind === 'void_order');
    if (!navigator.onLine || queued) {
      // Si ya hay operaciones en cola, esta va detrás para respetar el orden
      const local = applyOrderLocally(order);
      AppState.isOnline = navigator.onLine;
      enqueueSync('commit_order', order);
      return { order: local, offline: true, warnings: [] };
    }
    try {
      const data = await postPos({ action: 'commit_order', order });
      mergeServerOrderResult(data);
      AppState.isOnline = true;
      updateConnectionBadge();
      return { order: data.order, offline: false, warnings: data.warnings || [] };
    } catch (err) {
      if (isNetworkError(err) || (err.status && err.status >= 500)) {
        const local = applyOrderLocally(order);
        AppState.isOnline = false;
        enqueueSync('commit_order', order);
        return { order: local, offline: true, warnings: [] };
      }
      throw err; // error de validación: no se registra nada
    }
  },

  async voidOrder(orderId) {
    const queued = readQueue().some((i) => i.kind === 'commit_order' || i.kind === 'void_order' || i.kind === 'bulk_delete_orders');
    if (!navigator.onLine || queued) {
      const local = applyVoidLocally(orderId);
      enqueueSync('void_order', { id: orderId });
      return { order: local, offline: true };
    }
    try {
      const data = await postPos({ action: 'void_order', id: orderId });
      mergeServerOrderResult(data);
      AppState.isOnline = true;
      updateConnectionBadge();
      return { order: data.order, offline: false };
    } catch (err) {
      if (isNetworkError(err) || (err.status && err.status >= 500)) {
        const local = applyVoidLocally(orderId);
        AppState.isOnline = false;
        enqueueSync('void_order', { id: orderId });
        return { order: local, offline: true };
      }
      throw err;
    }
  },

  async payCredit(orderId, amount, metodo) {
    const applyPayLocally = () => {
      const ord = AppState.orders.find((o) => String(o.id) === String(orderId));
      if (!ord) return null;
      const tot = Math.max(0, Number(ord.total) || 0);
      const currSaldo = Math.max(0, Number(ord.saldo_pendiente) || 0);
      const abono = Number(Math.min(currSaldo, Math.max(0.01, Number(amount) || 0)).toFixed(2));
      const nuevoSaldo = Number(Math.max(0, currSaldo - abono).toFixed(2));
      const complete = nuevoSaldo <= 0.004;

      ord.es_credito = true;
      ord.saldo_pendiente = complete ? 0 : nuevoSaldo;
      ord.monto_pagado = complete ? tot : Number((tot - nuevoSaldo).toFixed(2));
      ord.estado_pago = complete ? 'Pagado' : 'Crédito';
      if (!Array.isArray(ord.pagos_credito)) ord.pagos_credito = [];
      ord.pagos_credito.push({
        id: 'ab_' + Date.now(),
        monto: abono,
        metodo,
        cobradoPor: AppState.session?.nombre || 'BILO',
        fecha: new Date().toLocaleString('es-PE'),
      });
      if (AppState.activeShift && abono > 0) {
        const sh = AppState.activeShift;
        const m = String(metodo || 'Efectivo').toLowerCase();
        if (m.includes('yape') || m.includes('plin')) sh.salesYapePlin += abono;
        else if (m.includes('transfer')) sh.salesTransfer += abono;
        else if (m.includes('tarj')) sh.salesCard += abono;
        else { sh.salesCash += abono; sh.expectedCash += abono; }
        savePosCache();
      }
      saveStoreCache();
      return ord;
    };

    const queued = readQueue().some((i) => i.kind === 'commit_order' || i.kind === 'void_order' || i.kind === 'pay_credit');
    if (!navigator.onLine || queued) {
      const local = applyPayLocally();
      enqueueSync('pay_credit', { id: orderId, amount, metodo });
      return { order: local, offline: true };
    }
    try {
      const data = await postPos({ action: 'pay_credit', id: orderId, amount, metodo });
      mergeServerOrderResult(data);
      AppState.isOnline = true;
      updateConnectionBadge();
      return { order: data.order, offline: false };
    } catch (err) {
      if (isNetworkError(err) || (err.status && err.status >= 500)) {
        const local = applyPayLocally();
        AppState.isOnline = false;
        enqueueSync('pay_credit', { id: orderId, amount, metodo });
        return { order: local, offline: true };
      }
      throw err;
    }
  },

  async bulkDeleteOrders(ids, restoreStock) {
    const cleanIds = [...new Set((ids || []).map((x) => String(x)).filter(Boolean))];
    if (!cleanIds.length) return { deletedCount: 0, offline: false };

    const applyBulkLocally = () => {
      const idSet = new Set(cleanIds);
      const toDel = AppState.orders.filter((o) => o && idSet.has(String(o.id)));
      if (restoreStock) {
        toDel.forEach((ord) => {
          if (ord.estado_pago !== 'Anulado' && ord.stockDeducted !== false) {
            adjustStockForOrderItems(ord.items, +1);
          }
        });
      }
      AppState.orders = AppState.orders.filter((o) => !o || !idSet.has(String(o.id)));
      saveStoreCache();
      return toDel.length;
    };

    const queued = readQueue().some((i) => i.kind === 'commit_order' || i.kind === 'void_order' || i.kind === 'bulk_delete_orders');
    if (!navigator.onLine || queued) {
      const deletedCount = applyBulkLocally();
      enqueueSync('bulk_delete_orders', { ids: cleanIds, restoreStock: Boolean(restoreStock) });
      return { deletedCount, offline: true };
    }
    try {
      const data = await postPos({ action: 'bulk_delete_orders', ids: cleanIds, restoreStock: Boolean(restoreStock) });
      if (Array.isArray(data.products)) AppState.products = data.products;
      if (Array.isArray(data.orders)) AppState.orders = data.orders;
      applyPosState(data);
      saveStoreCache();
      AppState.isOnline = true;
      updateConnectionBadge();
      return { deletedCount: data.deletedCount || cleanIds.length, offline: false };
    } catch (err) {
      if (isNetworkError(err) || (err.status && err.status >= 500)) {
        const deletedCount = applyBulkLocally();
        AppState.isOnline = false;
        enqueueSync('bulk_delete_orders', { ids: cleanIds, restoreStock: Boolean(restoreStock) });
        return { deletedCount, offline: true };
      }
      throw err;
    }
  },

  /** Turnos, descuentos y configuración. */
  async posAction(payload) {
    if (!navigator.onLine) {
      AppState.isOnline = false;
      enqueueSync('pos_action', payload);
      return { offline: true };
    }
    try {
      const data = await postPos(payload);
      applyPosState(data);
      AppState.isOnline = true;
      updateConnectionBadge();
      return data;
    } catch (err) {
      if (isNetworkError(err)) {
        AppState.isOnline = false;
        enqueueSync('pos_action', payload);
        return { offline: true };
      }
      throw err;
    }
  },

  /**
   * Sube la cola en orden. Errores de red: se detiene y reintenta luego.
   * Errores 4xx (ej. pedido ya anulado): la operación se descarta y se avisa.
   */
  async flushSyncQueue(silent = false, refresh = true) {
    if (AppState.syncing || !navigator.onLine || !readQueue().length) {
      updateConnectionBadge();
      return;
    }
    AppState.syncing = true;
    updateConnectionBadge();

    let synced = 0;
    const rejected = [];
    try {
      while (readQueue().length) {
        const item = readQueue()[0];
        try {
          if (item.kind === 'store') {
            const body = {};
            if (item.payload.products) body.products = AppState.products;
            if (item.payload.clients) body.clients = AppState.clients;
            if (item.payload.orders) body.orders = AppState.orders;
            const res = await fetch('/api/data', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            });
            if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
          } else if (item.kind === 'commit_order') {
            await postPos({ action: 'commit_order', order: item.payload });
          } else if (item.kind === 'void_order') {
            await postPos({ action: 'void_order', id: item.payload.id });
          } else if (item.kind === 'pay_credit') {
            await postPos({ action: 'pay_credit', id: item.payload.id, amount: item.payload.amount, metodo: item.payload.metodo });
          } else if (item.kind === 'bulk_delete_orders') {
            await postPos({ action: 'bulk_delete_orders', ids: item.payload.ids, restoreStock: item.payload.restoreStock });
          } else if (item.kind === 'pos_action') {
            applyPosState(await postPos(item.payload));
          }
          synced++;
          writeQueue(readQueue().filter((q) => q.id !== item.id));
        } catch (err) {
          if (err.status && err.status >= 400 && err.status < 500) {
            rejected.push(err.message);
            writeQueue(readQueue().filter((q) => q.id !== item.id));
            continue;
          }
          throw err; // red o servidor caído: parar y reintentar más tarde
        }
      }
      AppState.isOnline = true;
    } catch (err) {
      console.warn('Sincronización interrumpida, se reintentará:', err);
      AppState.isOnline = false;
    } finally {
      AppState.syncing = false;
    }

    if (!readQueue().length && refresh) {
      try {
        await this.fetchServerState();
        refreshAllViews();
      } catch {}
    }
    if (rejected.length) showToast(`⚠️ ${rejected.length} operación(es) rechazada(s): ${rejected[0]}`);
    else if (!silent && synced > 0) showToast(`☁️ ${synced} operación(es) sincronizada(s) con Neon`);
    updateConnectionBadge();
  },
};

function refreshAllViews() {
  populateZoneSelects();
  updateTopbarUserAndShift();
  renderBrandsStrip();
  renderPosGrid();
  renderTicket();
  renderCreditsNotification();
  if (AppState.currentView === 'receipts-view') { renderReceiptsTable(); renderReceiptDetail(); }
  if (AppState.currentView === 'shift-view') renderShiftView();
  if (AppState.currentView === 'items-view') { renderCatalogTable(); renderDiscountsTable(); }
  if (AppState.currentView === 'clients-view') renderClientsTable();
  if (AppState.currentView === 'analytics-view') renderAnalytics();
}

function updateConnectionBadge() {
  const pill = document.getElementById('conn-status-pill');
  const txt = document.getElementById('conn-status-text');
  const setStatus = document.getElementById('settings-sync-status');
  const pending = readQueue().length;

  if (!pill || !txt) return;
  pill.classList.remove('online', 'offline', 'pending');

  if (AppState.syncing) {
    pill.classList.add('pending');
    txt.textContent = 'Sincronizando...';
  } else if (!AppState.isOnline || !navigator.onLine) {
    pill.classList.add('offline');
    txt.textContent = pending > 0 ? `Offline - Pendiente de sincronizar (${pending})` : 'Offline';
  } else if (pending > 0) {
    pill.classList.add('pending');
    txt.textContent = `Online · ${pending} por sincronizar`;
  } else {
    pill.classList.add('online');
    txt.textContent = 'Online';
  }

  if (setStatus) {
    if (pending > 0) {
      setStatus.textContent = `${pending} operación(es) en cola local pendientes de subir a Neon.`;
    } else if (!AppState.isOnline || !navigator.onLine) {
      setStatus.textContent = 'Sin conexión a internet. Las ventas se guardarán en cola local automáticamente.';
    } else {
      setStatus.textContent = 'Todo sincronizado con Neon PostgreSQL.';
    }
  }
}

// =========================================================================
// 3. TARIFAS ESPECIALES POR CLIENTE / BODEGA
// =========================================================================
function getClientSpecialPrice(client, productId, presentation) {
  if (!client || !client.precios_especiales) return null;
  const entry = client.precios_especiales[String(productId)];
  if (!entry) return null;
  const val = entry[presentation];
  if (val === '' || val === null || val === undefined) return null;
  const num = parseFloat(val);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function getBasePrice(product, presentation) {
  if (presentation === 'paquete') return Number(product.precio_paquete) || 0;
  if (presentation === 'cajon') return Number(product.precio_cajon) || 0;
  return Number(product.precio_cajetilla) || 0;
}

function getEffectivePrice(product, presentation, client = AppState.selectedClient) {
  const base = getBasePrice(product, presentation);
  const special = getClientSpecialPrice(client, product.id, presentation);
  if (special !== null) {
    return { price: special, basePrice: base, isCustom: true };
  }
  return { price: base, basePrice: base, isCustom: false };
}

function clientHasAnyTariff(client) {
  if (!client || !client.precios_especiales) return false;
  return Object.values(client.precios_especiales).some((p) =>
    p && (
      (p.cajetilla !== '' && p.cajetilla !== null && p.cajetilla !== undefined) ||
      (p.paquete !== '' && p.paquete !== null && p.paquete !== undefined) ||
      (p.cajon !== '' && p.cajon !== null && p.cajon !== undefined)
    )
  );
}

function recalculateCartPricesForClient() {
  if (!AppState.cart.length) return;
  let customApplied = 0;
  AppState.cart.forEach((item) => {
    const prod = AppState.products.find((p) => String(p.id) === String(item.product.id)) || item.product;
    const eff = getEffectivePrice(prod, item.presentation, AppState.selectedClient);
    item.activePrice = eff.price;
    item.basePrice = eff.basePrice;
    item.isCustomPrice = eff.isCustom;
    if (eff.isCustom) customApplied++;
  });
  if (customApplied > 0 && AppState.selectedClient) {
    showToast(`Tarifa especial de ${AppState.selectedClient.nombre} aplicada (${customApplied} ítem(s))`);
  }
}

// =========================================================================
// 4. NAVEGACIÓN (DRAWER + VISTAS + MODALES)
// =========================================================================
const VIEW_META = {
  'pos-view': { title: 'Ventas (POS)', sub: 'DAA LOGISTICS · Catálogo táctil' },
  'receipts-view': { title: 'Recibos / Historial', sub: 'Tickets emitidos, guardados y anulaciones' },
  'shift-view': { title: 'Turno / Caja', sub: 'Apertura, movimientos de efectivo y arqueo' },
  'items-view': { title: 'Artículos y Descuentos', sub: 'Cigarros, precios por presentación y descuentos' },
  'clients-view': { title: 'Clientes / Bodegas', sub: 'Directorio, ubicación y tarifas especiales' },
  'analytics-view': { title: 'Analíticas', sub: 'Indicadores de ventas y rentabilidad' },
  'settings-view': { title: 'Configuración', sub: 'Impresoras térmicas 58mm/80mm y sincronización' },
};

function openDrawer() {
  document.getElementById('nav-drawer')?.classList.add('open');
  document.getElementById('drawer-backdrop')?.classList.add('open');
}

function closeDrawer() {
  document.getElementById('nav-drawer')?.classList.remove('open');
  document.getElementById('drawer-backdrop')?.classList.remove('open');
}

function switchView(viewId) {
  AppState.currentView = viewId;
  document.querySelectorAll('.view-pane').forEach((p) => {
    p.classList.toggle('active', p.id === viewId);
  });
  document.querySelectorAll('.drawer-item[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-view') === viewId);
  });

  const meta = VIEW_META[viewId] || VIEW_META['pos-view'];
  const tEl = document.getElementById('topbar-view-title');
  const sEl = document.getElementById('topbar-view-sub');
  if (tEl) tEl.textContent = meta.title;
  if (sEl) sEl.textContent = meta.sub;

  closeDrawer();

  if (viewId === 'pos-view') {
    renderBrandsStrip();
    renderPosGrid();
    renderTicket();
    renderCreditsNotification();
  } else if (viewId === 'receipts-view') {
    renderReceiptsTable();
    renderReceiptDetail();
  } else if (viewId === 'shift-view') {
    renderShiftView();
  } else if (viewId === 'items-view') {
    renderCatalogTable();
    renderDiscountsTable();
  } else if (viewId === 'clients-view') {
    populateZoneSelects();
    renderClientsTable();
  } else if (viewId === 'analytics-view') {
    renderAnalytics();
  } else if (viewId === 'settings-view') {
    renderSettingsForm();
  }
}

function openModal(id) {
  document.getElementById(id)?.classList.add('open');
}

function closeModal(id) {
  document.getElementById(id)?.classList.remove('open');
}

function updateTopbarUserAndShift() {
  const userName = AppState.session?.nombre || 'BILO (Admin)';
  const initials = getInitials(userName);
  const elAvatar = document.getElementById('topbar-user-avatar');
  const elUser = document.getElementById('topbar-user-name');
  const elDrawerUser = document.getElementById('drawer-user-name');
  if (elAvatar) elAvatar.textContent = initials;
  if (elUser) elUser.textContent = userName;
  if (elDrawerUser) elDrawerUser.textContent = userName;

  const shiftPill = document.getElementById('topbar-shift-pill');
  const shiftTxt = document.getElementById('topbar-shift-text');
  const drawerShift = document.getElementById('drawer-shift-meta');

  if (AppState.activeShift) {
    if (shiftPill) {
      shiftPill.classList.remove('closed');
      shiftPill.classList.add('open');
    }
    if (shiftTxt) shiftTxt.textContent = `Caja abierta · ${money(AppState.activeShift.expectedCash)}`;
    if (drawerShift) drawerShift.textContent = `Turno #${AppState.activeShift.id} abierto · Esperado: ${money(AppState.activeShift.expectedCash)}`;
  } else {
    if (shiftPill) {
      shiftPill.classList.remove('open');
      shiftPill.classList.add('closed');
    }
    if (shiftTxt) shiftTxt.textContent = 'Turno cerrado';
    if (drawerShift) drawerShift.textContent = 'Sin turno activo — abre caja';
  }

  // Badge de pedidos guardados / pendientes y créditos por cobrar
  const pendingCount = AppState.orders.filter((o) => o.estado_pago === 'Pendiente').length;
  const creditCount = typeof getPendingCreditOrders === 'function' ? getPendingCreditOrders().length : 0;
  const totalAlerts = pendingCount + creditCount;
  const drawerBadge = document.getElementById('drawer-pending-badge');
  const savedCount = document.getElementById('saved-tickets-count');
  if (drawerBadge) {
    drawerBadge.textContent = totalAlerts;
    drawerBadge.style.display = totalAlerts > 0 ? 'inline-block' : 'none';
  }
  if (savedCount) savedCount.textContent = pendingCount;
  if (typeof renderCreditsNotification === 'function') renderCreditsNotification();
}

// =========================================================================
// 5. VISTA POS — CATÁLOGO VISUAL DE CIGARROS (65%)
// =========================================================================
function renderBrandsStrip() {
  const strip = document.getElementById('pos-brands-strip');
  if (!strip) return;
  const brands = [...new Set(
    AppState.products
      .filter((p) => getProductTotalUnits(p) > 0)
      .map((p) => (p.marca || '').trim())
      .filter(Boolean)
  )].sort();
  if (AppState.activeBrand !== 'all' && !brands.includes(AppState.activeBrand)) {
    AppState.activeBrand = 'all';
  }
  let html = `<button type="button" class="brand-pill ${AppState.activeBrand === 'all' ? 'active' : ''}" data-brand="all">Todas las marcas</button>`;
  brands.forEach((b) => {
    html += `<button type="button" class="brand-pill ${AppState.activeBrand === b ? 'active' : ''}" data-brand="${esc(b)}">${esc(b)}</button>`;
  });
  strip.innerHTML = html;

  strip.querySelectorAll('.brand-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      AppState.activeBrand = btn.getAttribute('data-brand');
      renderBrandsStrip();
      renderPosGrid();
    });
  });
}

function updateMiniKpis() {
  let inStock = 0;
  let low = 0;
  let empty = 0;
  AppState.products.forEach((p) => {
    const u = getProductTotalUnits(p);
    if (u <= 0) empty++;
    else {
      inStock++;
      if (u <= 20) low++;
    }
  });
  const elTot = document.getElementById('mini-kpi-total');
  const elLow = document.getElementById('mini-kpi-low');
  const elEmp = document.getElementById('mini-kpi-empty');
  if (elTot) elTot.textContent = `${inStock} en stock`;
  if (elLow) {
    elLow.textContent = `${low} bajo`;
    elLow.style.display = low > 0 ? 'inline-block' : 'none';
  }
  if (elEmp) {
    elEmp.textContent = `${empty} sin stock`;
    elEmp.style.display = empty > 0 ? 'inline-block' : 'none';
  }
}

function buildSeparatedPosTitle(prefix, prodName) {
  const cleanName = String(prodName || '').trim();
  const cleanPref = String(prefix || '').trim();
  if (!cleanPref) return cleanName;
  if (cleanName.toLowerCase().startsWith(cleanPref.toLowerCase())) return cleanName;
  return `${cleanPref} ${cleanName}`;
}

function formatTierStockLabel(avail, pres, prod) {
  const tipo = inferProductType(prod);
  if (tipo === 'cigarro') {
    if (pres === 'cajon') return `${avail} ${avail === 1 ? 'cajón' : 'cajones'} disp.`;
    if (pres === 'paquete') return `${avail} ${avail === 1 ? 'paquete' : 'paquetes'} disp.`;
    return `${avail} ${avail === 1 ? 'cajetilla' : 'cajetillas'} disp.`;
  }
  if (pres === 'cajon') return `${avail} ${avail === 1 ? 'cajón' : 'cajones'} disp.`;
  if (pres === 'paquete') return `${avail} ${avail === 1 ? 'caja' : 'cajas'} disp.`;
  return `${avail} ${avail === 1 ? 'und.' : 'uds.'} disp.`;
}

function quickAddPresentationToCart(prod, pres) {
  if (!prod) return;
  const eff = getEffectivePrice(prod, pres);
  const price = Number(eff.price) || 0;
  if (price <= 0) {
    openTierModal(prod, pres);
    return;
  }

  const mult = getPresentationMultiplier(pres, prod);
  const totalAvail = getProductTotalUnits(prod);
  const alreadyInCart = AppState.cart
    .filter((it) => String(it.product.id) === String(prod.id))
    .reduce((s, it) => s + it.qty * getPresentationMultiplier(it.presentation, prod), 0);

  if (alreadyInCart + mult > totalAvail) {
    const remForTier = Math.max(0, Math.floor((totalAvail - alreadyInCart) / mult));
    showToast(`Stock insuficiente. Disponible en ${getPresentationLabel(pres, prod)}: ${remForTier}`);
    return;
  }

  let cost = Number(prod.costo_cajetilla) || 0;
  if (pres === 'paquete') cost = Number(prod.costo_paquete) || 0;
  else if (pres === 'cajon') cost = Number(prod.costo_cajon) || 0;

  const existingIdx = AppState.cart.findIndex(
    (it) => String(it.product.id) === String(prod.id) && it.presentation === pres && Math.abs(it.activePrice - price) < 0.001
  );

  if (existingIdx > -1) {
    AppState.cart[existingIdx].qty += 1;
  } else {
    AppState.cart.push({
      product: prod,
      presentation: pres,
      qty: 1,
      activePrice: price,
      basePrice: eff.basePrice,
      isCustomPrice: eff.isCustom,
      costo: cost,
      discountType: 'none',
      discountVal: 0,
    });
  }

  renderPosGrid();
  renderTicket();
  const tipo = inferProductType(prod);
  const presName = tipo === 'cigarro'
    ? (pres === 'cajon' ? 'Cajón' : (pres === 'paquete' ? 'Paquete' : 'Cajetilla'))
    : getPresentationLabel(pres, prod);
  showToast(`✓ +1 ${buildSeparatedPosTitle(presName, prod.nombre)}`);
}

function renderPosGrid() {
  updateMiniKpis();
  const grid = document.getElementById('pos-products-grid');
  if (!grid) return;

  // Sincronizar píldora activa de presentación
  const presFilter = AppState.activePresentationFilter || 'all';
  document.querySelectorAll('#pos-pres-strip .pres-filter-pill').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-pres') === presFilter);
  });

  const q = AppState.searchQuery.trim().toLowerCase();
  const cards = [];

  AppState.products.forEach((p) => {
    // Regla estricta: si no tiene stock, NO aparece en Ventas (queda solo en Artículos / Stock)
    const totalUnits = getProductTotalUnits(p);
    if (totalUnits <= 0) return;

    const cat = inferCategory(p);
    if (AppState.activeCategory !== 'all' && cat !== AppState.activeCategory) return;
    if (AppState.activeBrand !== 'all' && (p.marca || '').trim() !== AppState.activeBrand) return;

    const tipo = inferProductType(p);
    const rates = getProductRates(p);

    const rawTiers = [
      {
        pres: 'cajetilla',
        mult: 1,
        avail: totalUnits,
        prefix: tipo === 'cigarro' ? 'Cajetilla' : getPresentationLabel('cajetilla', p),
        badge: tipo === 'cigarro' ? 'CAJETILLA' : getPresentationLabel('cajetilla', p).toUpperCase(),
        searchAliases: tipo === 'cigarro' ? 'cajetilla pack suelto' : 'unidad suelta',
      },
      {
        pres: 'paquete',
        mult: rates.packMult,
        avail: Math.floor(totalUnits / rates.packMult),
        prefix: tipo === 'cigarro' ? 'Paquete' : getPresentationLabel('paquete', p),
        badge: tipo === 'cigarro' ? 'PAQUETE' : getPresentationLabel('paquete', p).toUpperCase(),
        searchAliases: tipo === 'cigarro' ? 'paquete carton cartón' : 'caja paquete',
      },
      {
        pres: 'cajon',
        mult: rates.boxMult,
        avail: rates.useBoxWrap ? Math.floor(totalUnits / rates.boxMult) : 0,
        prefix: tipo === 'cigarro' ? 'Cajón' : getPresentationLabel('cajon', p),
        badge: tipo === 'cigarro' ? 'CAJÓN' : getPresentationLabel('cajon', p).toUpperCase(),
        searchAliases: 'cajon cajón caja master mayorista',
      },
    ];

    // Solo presentaciones que tengan al menos 1 unidad disponible en stock
    const availTiers = rawTiers
      .filter((t) => t.avail >= 1)
      .map((t) => ({ ...t, eff: getEffectivePrice(p, t.pres) }));

    const anyPriced = availTiers.some((t) => t.eff.price > 0);
    const visibleTiers = anyPriced
      ? availTiers.filter((t) => t.eff.price > 0)
      : availTiers;

    visibleTiers.forEach((t) => {
      if (presFilter !== 'all' && t.pres !== presFilter) return;
      const cardTitle = buildSeparatedPosTitle(t.prefix, p.nombre);
      if (q) {
        const hay = `${cardTitle} ${p.nombre || ''} ${p.marca || ''} ${p.codigo_barras || ''} ${cat} ${t.badge} ${t.searchAliases}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      cards.push({ prod: p, tier: t, cardTitle, totalUnits });
    });
  });

  if (!cards.length) {
    grid.innerHTML = `
      <div style="grid-column:1/-1; text-align:center; padding:48px 16px; color:var(--text-muted);">
        <strong style="font-size:16px; display:block; margin-bottom:6px;">No hay productos disponibles con stock</strong>
        <span>Los productos sin stock se mantienen en el apartado de Artículos.</span>
      </div>`;
    return;
  }

  let html = '';
  cards.forEach(({ prod: p, tier: t, cardTitle }) => {
    const color = inferPackColor(p);
    const emoji = getProductTypeEmoji(p);
    const stockClass = t.avail <= 3 ? 'low' : '';
    const stockText = formatTierStockLabel(t.avail, t.pres, p);

    const inCartQty = AppState.cart
      .filter((it) => String(it.product.id) === String(p.id) && it.presentation === t.pres)
      .reduce((s, it) => s + it.qty, 0);

    const brandTag = `${emoji} ${p.marca || inferCategory(p)}`;
    const mediaHtml = p.ruta_imagen
      ? `<img src="${p.ruta_imagen}" alt="${esc(cardTitle)}"><span class="cig-brand-chip">${esc(brandTag)}</span>`
      : `<div class="cig-color-tile" style="background:${esc(color)};">
           <span class="cig-color-initials">${esc(getInitials(p.nombre))}</span>
           <span class="cig-color-brand">${esc(brandTag)}</span>
         </div>`;

    html += `
      <div class="cig-card" data-prod-id="${esc(p.id)}" data-pres="${esc(t.pres)}">
        <div class="cig-card-media">
          ${mediaHtml}
          <span class="cig-tier-badge tier-${esc(t.pres)}">${esc(t.badge)}</span>
          ${t.eff.isCustom ? `<span class="cig-tariff-chip">★ Tarifa</span>` : ''}
          ${inCartQty > 0 ? `<span class="cig-cart-badge">${inCartQty}</span>` : ''}
        </div>
        <div class="cig-card-body">
          <div class="cig-card-name" title="${esc(cardTitle)}">${esc(cardTitle)}</div>
          <div class="cig-card-price-row">
            <span class="cig-price-main">${money(t.eff.price)}</span>
            <span class="cig-price-sub">${esc(t.prefix)}</span>
          </div>
          <div class="cig-stock-pill ${stockClass}">${esc(stockText)}</div>
        </div>
      </div>`;
  });

  grid.innerHTML = html;

  grid.querySelectorAll('.cig-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-prod-id');
      const pres = card.getAttribute('data-pres') || 'cajetilla';
      const prod = AppState.products.find((p) => String(p.id) === String(id));
      if (prod) quickAddPresentationToCart(prod, pres);
    });
  });
}

// =========================================================================
// 6. MODAL SELECTOR RÁPIDO DE PRESENTACIÓN (TIERS ADAPTADOS AL PRODUCTO)
// =========================================================================
function openTierModal(product, forcedPres = null) {
  AppState.tierModalProduct = product;
  const tipo = inferProductType(product);
  const rates = getProductRates(product);

  document.getElementById('tier-modal-title').textContent = `${getProductTypeEmoji(product)} ${product.nombre}`;
  document.getElementById('tier-prod-name').textContent = `${product.nombre}${product.marca ? ' · ' + product.marca : ''}`;
  document.getElementById('tier-prod-stock-label').textContent = `Stock: ${formatStockReadable(product)}`;

  const thumb = document.getElementById('tier-thumb');
  if (product.ruta_imagen) {
    thumb.style.background = 'transparent';
    thumb.innerHTML = `<img src="${product.ruta_imagen}" alt="">`;
  } else {
    thumb.style.background = inferPackColor(product);
    thumb.innerHTML = `<span>${esc(getInitials(product.nombre))}</span>`;
  }

  // Etiquetas dinámicas según tipo de producto (Cigarro, Chicle, Cuete, Otro)
  const lbl1 = document.getElementById('tier-lbl-cajetilla');
  const sub1 = document.getElementById('tier-sub-cajetilla');
  const lbl2 = document.getElementById('tier-lbl-paquete');
  const sub2 = document.getElementById('tier-sub-paquete');
  const lbl3 = document.getElementById('tier-lbl-cajon');
  const sub3 = document.getElementById('tier-sub-cajon');
  const btn3 = document.querySelector('#tier-buttons-grid .tier-btn[data-tier="cajon"]');

  if (tipo === 'cigarro') {
    if (lbl1) lbl1.textContent = 'Cajetilla';
    if (sub1) sub1.textContent = 'Pack · 20 uds';
    if (lbl2) lbl2.textContent = 'Cartón';
    if (sub2) sub2.textContent = '10 caj · 200 uds';
    if (lbl3) lbl3.textContent = 'Caja';
    if (sub3) sub3.textContent = '50 cart · 10k uds';
    if (btn3) btn3.style.display = 'flex';
  } else {
    if (lbl1) lbl1.textContent = getPresentationLabel('cajetilla', product);
    if (sub1) sub1.textContent = 'Venta suelta';
    if (lbl2) lbl2.textContent = getPresentationLabel('paquete', product);
    if (sub2) sub2.textContent = `${rates.packMult} uds por caja`;
    if (lbl3) lbl3.textContent = getPresentationLabel('cajon', product);
    if (sub3) sub3.textContent = rates.useBoxWrap ? `${rates.effCajas} cajas` : 'Mayorista';
    if (btn3) btn3.style.display = rates.useBoxWrap ? 'flex' : 'none';
  }

  const totalUnits = getProductTotalUnits(product);
  const tiers = [
    { key: 'cajetilla', mult: 1 },
    { key: 'paquete', mult: rates.packMult },
    { key: 'cajon', mult: rates.boxMult },
  ];

  let anyCustom = false;
  tiers.forEach((t) => {
    const eff = getEffectivePrice(product, t.key);
    if (eff.isCustom) anyCustom = true;
    const avail = rates.useBoxWrap || t.key !== 'cajon' ? Math.floor(totalUnits / t.mult) : 0;
    document.getElementById(`tier-price-${t.key}`).textContent = money(eff.price);
    document.getElementById(`tier-avail-${t.key}`).textContent = `${avail} disp.`;
  });

  const badge = document.getElementById('tier-tariff-badge');
  if (badge) badge.style.display = anyCustom ? 'inline-flex' : 'none';

  // Seleccionar automáticamente la presentación principal (ej. Caja de Chicle / Caja de Cuete si Unidad está en S/ 0.00)
  let defaultPres = 'cajetilla';
  const effCaj = getEffectivePrice(product, 'cajetilla').price;
  const effPaq = getEffectivePrice(product, 'paquete').price;
  const effCj = getEffectivePrice(product, 'cajon').price;
  if (tipo !== 'cigarro' && effPaq > 0 && effCaj <= 0) {
    defaultPres = 'paquete';
  } else if (effCaj <= 0 && effPaq > 0) {
    defaultPres = 'paquete';
  } else if (effCaj <= 0 && effPaq <= 0 && effCj > 0 && rates.useBoxWrap) {
    defaultPres = 'cajon';
  }

  document.getElementById('tier-qty-input').value = '1';
  selectTierOption(forcedPres || defaultPres);
  openModal('modal-tier');
}

function selectTierOption(pres) {
  AppState.tierModalPres = pres;
  const prod = AppState.tierModalProduct;
  if (!prod) return;

  document.querySelectorAll('#tier-buttons-grid .tier-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tier') === pres);
  });

  const eff = getEffectivePrice(prod, pres);
  document.getElementById('tier-price-input').value = eff.price.toFixed(2);
  updateTierSubtotal();
}

function updateTierSubtotal() {
  const price = parseFloat(document.getElementById('tier-price-input').value) || 0;
  const qty = Math.max(1, parseInt(document.getElementById('tier-qty-input').value, 10) || 1);
  document.getElementById('tier-subtotal').textContent = money(price * qty);
}

function confirmTierAddToCart() {
  const prod = AppState.tierModalProduct;
  if (!prod) return;
  const pres = AppState.tierModalPres;
  const price = parseFloat(document.getElementById('tier-price-input').value);
  const qty = parseInt(document.getElementById('tier-qty-input').value, 10) || 1;

  if (!Number.isFinite(price) || price < 0 || qty <= 0) {
    showToast('Ingresa un precio y cantidad válidos');
    return;
  }

  // Verificar stock total considerando lo que ya está en el carrito de este producto
  const totalAvailCajetillas = getProductTotalUnits(prod);
  const alreadyInCartCajetillas = AppState.cart
    .filter((it) => String(it.product.id) === String(prod.id))
    .reduce((s, it) => s + it.qty * getPresentationMultiplier(it.presentation, prod), 0);
  const needed = qty * getPresentationMultiplier(pres, prod);

  if (totalAvailCajetillas > 0 && alreadyInCartCajetillas + needed > totalAvailCajetillas) {
    const remForTier = Math.floor((totalAvailCajetillas - alreadyInCartCajetillas) / getPresentationMultiplier(pres, prod));
    showToast(`Stock insuficiente. Disponible en ${getPresentationLabel(pres, prod)}: ${Math.max(0, remForTier)}`);
    return;
  }

  if (totalAvailCajetillas <= 0) {
    if (!confirm(`"${prod.nombre}" figura agotado (stock 0). ¿Deseas agregarlo de todas formas?`)) {
      return;
    }
  }

  let cost = Number(prod.costo_cajetilla) || 0;
  if (pres === 'paquete') cost = Number(prod.costo_paquete) || 0;
  else if (pres === 'cajon') cost = Number(prod.costo_cajon) || 0;

  const eff = getEffectivePrice(prod, pres);
  const existingIdx = AppState.cart.findIndex(
    (it) => String(it.product.id) === String(prod.id) && it.presentation === pres && Math.abs(it.activePrice - price) < 0.001
  );

  if (existingIdx > -1) {
    AppState.cart[existingIdx].qty += qty;
  } else {
    AppState.cart.push({
      product: prod,
      presentation: pres,
      qty,
      activePrice: price,
      basePrice: eff.basePrice,
      isCustomPrice: eff.isCustom,
      costo: cost,
      discountType: 'none',
      discountVal: 0,
    });
  }

  closeModal('modal-tier');
  renderPosGrid();
  renderTicket();
  showToast(`+ ${qty} ${getPresentationLabel(pres, prod)} · ${prod.nombre}`);
}

// =========================================================================
// 7. PANEL DERECHO — TICKET / PEDIDO ACTIVO (35%)
// =========================================================================
function getLineTotals(item) {
  const gross = (Number(item.activePrice) || 0) * (Number(item.qty) || 0);
  let disc = 0;
  if (item.discountType === 'percent') {
    disc = gross * ((Number(item.discountVal) || 0) / 100);
  } else if (item.discountType === 'fixed') {
    disc = Number(item.discountVal) || 0;
  }
  disc = Math.min(Math.max(0, disc), gross);
  return { gross, disc, net: gross - disc };
}

function getTicketTotals() {
  let grossSubtotal = 0;
  let lineDiscounts = 0;
  AppState.cart.forEach((item) => {
    const t = getLineTotals(item);
    grossSubtotal += t.gross;
    lineDiscounts += t.disc;
  });

  const afterLineDisc = grossSubtotal - lineDiscounts;
  let ticketDisc = 0;
  if (AppState.ticketDiscount.type === 'percent') {
    ticketDisc = afterLineDisc * ((Number(AppState.ticketDiscount.val) || 0) / 100);
  } else if (AppState.ticketDiscount.type === 'fixed') {
    ticketDisc = Number(AppState.ticketDiscount.val) || 0;
  }
  ticketDisc = Math.min(Math.max(0, ticketDisc), afterLineDisc);

  const totalDiscounts = lineDiscounts + ticketDisc;
  const flete = (AppState.operationType !== 'Venta Directa')
    ? Math.max(0, parseFloat(document.getElementById('flete-value')?.value) || 0)
    : 0;
  const total = Math.max(0, grossSubtotal - totalDiscounts + flete);

  return { grossSubtotal, lineDiscounts, ticketDisc, totalDiscounts, flete, total };
}

function renderTicket() {
  const listEl = document.getElementById('ticket-items-list');
  const emptyEl = document.getElementById('ticket-empty');
  const countBadge = document.getElementById('ticket-count-badge');
  const btnSave = document.getElementById('btn-save-ticket');
  const btnCharge = document.getElementById('btn-charge-ticket');

  const totalItems = AppState.cart.reduce((s, it) => s + it.qty, 0);
  if (countBadge) countBadge.textContent = totalItems;

  const totals = getTicketTotals();

  // Actualizar barra móvil
  const mLabel = document.getElementById('mobile-ticket-label');
  const mTotal = document.getElementById('mobile-ticket-total');
  if (mLabel) mLabel.textContent = `Ver Ticket (${totalItems} ${totalItems === 1 ? 'ítem' : 'ítems'})`;
  if (mTotal) mTotal.textContent = `${money(totals.total)} →`;

  if (!AppState.cart.length) {
    if (emptyEl) emptyEl.style.display = 'flex';
    if (listEl) listEl.style.display = 'none';
    if (btnSave) btnSave.disabled = true;
    if (btnCharge) btnCharge.disabled = true;
  } else {
    if (emptyEl) emptyEl.style.display = 'none';
    if (listEl) listEl.style.display = 'block';
    if (btnSave) btnSave.disabled = false;
    if (btnCharge) btnCharge.disabled = false;

    let html = '';
    AppState.cart.forEach((item, idx) => {
      const lt = getLineTotals(item);
      const swatch = item.product.ruta_imagen
        ? `<img src="${item.product.ruta_imagen}" alt="">`
        : `<span>${esc(getInitials(item.product.nombre))}</span>`;
      const bg = item.product.ruta_imagen ? 'transparent' : inferPackColor(item.product);

      html += `
        <div class="ticket-line" data-line-idx="${idx}">
          <div class="ticket-line-swatch" style="background:${esc(bg)};">${swatch}</div>
          <div class="ticket-line-info">
            <div class="ticket-line-title">${esc(item.product.nombre)}</div>
            <div class="ticket-line-meta">
              <span>${esc(getPresentationLabel(item.presentation, item.product))} × ${item.qty}</span>
              <span>· ${money(item.activePrice)}</span>
              ${item.isCustomPrice ? `<span class="tariff-active-tag">Tarifa</span>` : ''}
              ${lt.disc > 0 ? `<span class="line-disc-tag">-${money(lt.disc)}</span>` : ''}
            </div>
          </div>
          <div class="ticket-line-right">
            <span class="ticket-line-sub">${money(lt.net)}</span>
            <div class="ticket-qty-stepper" data-stop-prop="1">
              <button type="button" class="stepper-mini" data-step-idx="${idx}" data-delta="-1">−</button>
              <span class="stepper-val">${item.qty}</span>
              <button type="button" class="stepper-mini" data-step-idx="${idx}" data-delta="1">+</button>
            </div>
          </div>
        </div>`;
    });

    listEl.innerHTML = html;

    // Tocar línea abre modal para editar cantidad / precio / descuento
    listEl.querySelectorAll('.ticket-line').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-stop-prop="1"]')) return;
        const idx = parseInt(row.getAttribute('data-line-idx'), 10);
        openLineEditModal(idx);
      });
    });

    // Steppers rápidos
    listEl.querySelectorAll('.stepper-mini').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.getAttribute('data-step-idx'), 10);
        const delta = parseInt(btn.getAttribute('data-delta'), 10);
        stepCartLine(idx, delta);
      });
    });
  }

  // Totales
  document.getElementById('summary-subtotal').textContent = money(totals.grossSubtotal);
  const discRow = document.getElementById('summary-discount-row');
  if (totals.totalDiscounts > 0) {
    discRow.style.display = 'flex';
    document.getElementById('summary-discount').textContent = `-${money(totals.totalDiscounts)}`;
  } else {
    discRow.style.display = 'none';
  }

  const fleteRow = document.getElementById('summary-flete-row');
  if (totals.flete > 0) {
    fleteRow.style.display = 'flex';
    document.getElementById('summary-flete').textContent = money(totals.flete);
  } else {
    fleteRow.style.display = 'none';
  }

  document.getElementById('summary-total').textContent = money(totals.total);

  // Pill descuento ticket
  const tdPill = document.getElementById('ticket-active-discount-pill');
  if (AppState.ticketDiscount.type !== 'none' && AppState.ticketDiscount.val > 0) {
    tdPill.style.display = 'inline-flex';
    const suf = AppState.ticketDiscount.type === 'percent' ? `${AppState.ticketDiscount.val}%` : money(AppState.ticketDiscount.val);
    tdPill.textContent = `${AppState.ticketDiscount.label || 'Desc.'} (${suf})`;
  } else {
    tdPill.style.display = 'none';
  }

  updateTopbarUserAndShift();
}

function stepCartLine(idx, delta) {
  const item = AppState.cart[idx];
  if (!item) return;
  const nextQty = item.qty + delta;
  if (nextQty <= 0) {
    AppState.cart.splice(idx, 1);
  } else {
    if (delta > 0) {
      const prod = AppState.products.find((p) => String(p.id) === String(item.product.id)) || item.product;
      const totalAvail = getProductTotalUnits(prod);
      const otherUnits = AppState.cart
        .filter((it, i) => i !== idx && String(it.product.id) === String(prod.id))
        .reduce((s, it) => s + it.qty * getPresentationMultiplier(it.presentation, prod), 0);
      const needed = nextQty * getPresentationMultiplier(item.presentation, prod);
      if (totalAvail > 0 && otherUnits + needed > totalAvail) {
        showToast('Límite de stock disponible alcanzado');
        return;
      }
    }
    item.qty = nextQty;
  }
  renderPosGrid();
  renderTicket();
}

function resetTicket() {
  AppState.cart = [];
  AppState.selectedClient = null;
  AppState.operationType = 'Venta Directa';
  AppState.ticketDiscount = { type: 'none', val: 0, label: '' };
  AppState.editingPendingOrderId = null;

  document.getElementById('ticket-client-search').value = '';
  document.getElementById('delivery-date').value = '';
  document.getElementById('delivery-time').value = '';
  document.getElementById('delivery-address').value = '';
  document.getElementById('delivery-lat').value = '';
  document.getElementById('delivery-lng').value = '';
  document.getElementById('flete-value').value = '0';

  updateSelectedClientBanner();
  setOperationType('Venta Directa');
  renderPosGrid();
  renderTicket();
}

function setOperationType(op) {
  AppState.operationType = op;
  document.querySelectorAll('#op-type-group .op-type-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-op') === op);
  });
  const extra = document.getElementById('delivery-extra-box');
  if (extra) {
    extra.classList.toggle('show', op !== 'Venta Directa');
  }
  renderTicket();
}

// --- Selector Cliente / Bodega en Ticket ---
function populateZoneSelects() {
  const zones = [...new Set(AppState.clients.map((c) => (c.zona || '').trim()).filter(Boolean))].sort();
  ['ticket-zone-select', 'client-dir-zone-select'].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    let html = '<option value="">Todas las zonas</option>';
    zones.forEach((z) => {
      html += `<option value="${esc(z)}">${esc(z)}</option>`;
    });
    sel.innerHTML = html;
    sel.value = prev;
  });
}

function renderClientDropdown() {
  const input = document.getElementById('ticket-client-search');
  const zoneSel = document.getElementById('ticket-zone-select');
  const dd = document.getElementById('ticket-client-dropdown');
  if (!input || !dd) return;

  const q = input.value.trim().toLowerCase();
  const z = zoneSel ? zoneSel.value : '';

  const matches = AppState.clients.filter((c) => {
    if (!c || c.id === 'c1') return false;
    if (z && (c.zona || '') !== z) return false;
    if (q) {
      const hay = `${c.nombre || ''} ${c.telefono || ''} ${c.zona || ''} ${c.address || ''}`.toLowerCase();
      return hay.includes(q);
    }
    return true;
  }).slice(0, 40);

  if (!matches.length) {
    dd.innerHTML = `<div class="client-ac-item" style="color:var(--text-muted); cursor:default;">Sin coincidencias en el directorio</div>`;
  } else {
    dd.innerHTML = matches.map((c) => {
      const hasT = clientHasAnyTariff(c);
      return `
        <div class="client-ac-item" data-client-id="${esc(c.id)}">
          <div style="min-width:0;">
            <div class="client-ac-name">${esc(c.nombre)} ${hasT ? '<span class="tariff-active-tag">Tarifa</span>' : ''}</div>
            <div class="client-ac-sub">${esc(c.zona || 'Sin zona')} · ${esc(c.telefono || '-')}</div>
          </div>
          <span style="font-size:11px; font-weight:800; color:var(--brand);">Elegir</span>
        </div>`;
    }).join('');
  }

  dd.style.display = 'block';

  dd.querySelectorAll('.client-ac-item[data-client-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.getAttribute('data-client-id');
      const client = AppState.clients.find((c) => String(c.id) === String(id));
      if (client) selectTicketClient(client);
      dd.style.display = 'none';
      input.value = '';
    });
  });
}

function selectTicketClient(client) {
  AppState.selectedClient = client;
  if (client) {
    if (client.address) document.getElementById('delivery-address').value = client.address;
    if (client.lat) document.getElementById('delivery-lat').value = client.lat;
    if (client.lng) document.getElementById('delivery-lng').value = client.lng;
  }
  updateSelectedClientBanner();
  recalculateCartPricesForClient();
  renderPosGrid();
  renderTicket();
}

function updateSelectedClientBanner() {
  const banner = document.getElementById('ticket-client-banner');
  const nameEl = document.getElementById('ticket-client-name');
  const metaEl = document.getElementById('ticket-client-meta');
  const tagEl = document.getElementById('ticket-tariff-tag');
  if (!banner) return;

  if (AppState.selectedClient) {
    const c = AppState.selectedClient;
    banner.classList.add('show');
    nameEl.textContent = c.nombre;
    metaEl.textContent = `${c.zona || 'General'} · Tel: ${c.telefono || '-'}`;
    tagEl.style.display = clientHasAnyTariff(c) ? 'inline-block' : 'none';
  } else {
    banner.classList.remove('show');
  }
}

// =========================================================================
// 8. MODALES DE EDICIÓN DE LÍNEA Y DESCUENTO DEL TICKET
// =========================================================================
function openLineEditModal(idx) {
  const item = AppState.cart[idx];
  if (!item) return;
  AppState.lineEditIndex = idx;

  document.getElementById('line-edit-title').textContent = `${item.product.nombre} (${getPresentationLabel(item.presentation, item.product)})`;
  document.getElementById('line-edit-qty').value = item.qty;
  document.getElementById('line-edit-price').value = Number(item.activePrice).toFixed(2);
  document.getElementById('line-disc-type').value = item.discountType || 'none';
  document.getElementById('line-disc-val').value = item.discountVal || 0;

  // Render preset discounts
  const presetsEl = document.getElementById('line-preset-discounts');
  const activeDiscs = AppState.discounts.filter((d) => d.activo);
  if (activeDiscs.length) {
    presetsEl.innerHTML = activeDiscs.map((d) => `
      <button type="button" class="icon-chip-btn" data-preset-type="${esc(d.tipo)}" data-preset-val="${d.valor}">
        🏷️ ${esc(d.nombre)} (${d.tipo === 'percent' ? d.valor + '%' : money(d.valor)})
      </button>`).join('');
    presetsEl.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        document.getElementById('line-disc-type').value = b.getAttribute('data-preset-type');
        document.getElementById('line-disc-val').value = b.getAttribute('data-preset-val');
        updateLineEditPreview();
      });
    });
  } else {
    presetsEl.innerHTML = '';
  }

  updateLineEditPreview();
  openModal('modal-line-edit');
}

function updateLineEditPreview() {
  const qty = Math.max(1, parseInt(document.getElementById('line-edit-qty').value, 10) || 1);
  const price = Math.max(0, parseFloat(document.getElementById('line-edit-price').value) || 0);
  const dType = document.getElementById('line-disc-type').value;
  const dVal = Math.max(0, parseFloat(document.getElementById('line-disc-val').value) || 0);
  const t = getLineTotals({ qty, activePrice: price, discountType: dType, discountVal: dVal });
  document.getElementById('line-edit-subtotal').textContent = money(t.net);
}

function openTicketDiscountModal() {
  document.getElementById('td-type').value = AppState.ticketDiscount.type || 'none';
  document.getElementById('td-value').value = AppState.ticketDiscount.val || 0;

  const wrap = document.getElementById('ticket-preset-discounts');
  const activeDiscs = AppState.discounts.filter((d) => d.activo);
  if (activeDiscs.length) {
    wrap.innerHTML = activeDiscs.map((d) => `
      <button type="button" class="btn btn-secondary btn-sm" data-d-name="${esc(d.nombre)}" data-d-type="${esc(d.tipo)}" data-d-val="${d.valor}">
        🏷️ ${esc(d.nombre)} · ${d.tipo === 'percent' ? d.valor + '%' : money(d.valor)}
      </button>`).join('');
    wrap.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        AppState.ticketDiscount = {
          type: b.getAttribute('data-d-type'),
          val: parseFloat(b.getAttribute('data-d-val')) || 0,
          label: b.getAttribute('data-d-name'),
        };
        closeModal('modal-ticket-discount');
        renderTicket();
      });
    });
  } else {
    wrap.innerHTML = `<span style="font-size:12px; color:var(--text-muted);">Puedes crear descuentos rápidos en Menú → Artículos y Descuentos.</span>`;
  }
  openModal('modal-ticket-discount');
}

// =========================================================================
// 9. GUARDAR TICKET PENDIENTE / PREVENTA Y PANTALLA DE COBRO (CHECKOUT)
// =========================================================================
function buildOrderObject({ isPaid, method, cashReceived = 0, cashChange = 0, credit = null }) {
  const totals = getTicketTotals();
  const now = new Date();
  const ts = now.getFullYear() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') +
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0');

  const clientName = AppState.selectedClient ? AppState.selectedClient.nombre : 'Cliente General';
  const clientPhone = AppState.selectedClient ? (AppState.selectedClient.telefono || '-') : '-';
  const clientId = AppState.selectedClient ? AppState.selectedClient.id : 'c1';

  const dDate = document.getElementById('delivery-date')?.value || '';
  const dTime = document.getElementById('delivery-time')?.value || '';
  const dAddr = document.getElementById('delivery-address')?.value.trim() || '';
  const dLat = document.getElementById('delivery-lat')?.value || '';
  const dLng = document.getElementById('delivery-lng')?.value || '';

  const isDeliveryOrPreventa = AppState.operationType !== 'Venta Directa' || Boolean(dDate || dAddr || (dLat && dLng));

  return {
    id: ts,
    folio: `PED-${ts}`,
    clienteId: clientId,
    cliente: clientName,
    telefono: clientPhone,
    zona: AppState.selectedClient?.zona || '',
    fecha: now.toLocaleDateString('es-PE') + ' ' + now.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
    createdAtIso: now.toISOString(),
    subtotal: Number(totals.grossSubtotal.toFixed(2)),
    descuento: Number(totals.totalDiscounts.toFixed(2)),
    flete: Number(totals.flete.toFixed(2)),
    total: Number(totals.total.toFixed(2)),
    metodo: isPaid ? method : 'Pendiente',
    tipo_operacion: AppState.operationType,
    estado_pago: isPaid ? 'Pagado' : 'Pendiente',
    turno_id: AppState.activeShift ? AppState.activeShift.id : null,
    vendedor: AppState.session?.nombre || 'BILO (Admin)',
    monto_recibido: isPaid && method === 'Efectivo' ? Number(cashReceived.toFixed(2)) : Number(totals.total.toFixed(2)),
    vuelto: isPaid && method === 'Efectivo' ? Number(cashChange.toFixed(2)) : 0,
    stockDeducted: true,
    ...(credit && credit.amount > 0 ? {
      es_credito: true,
      estado_pago: 'Crédito',
      saldo_pendiente: Number(credit.amount.toFixed(2)),
      monto_pagado: Number(Math.max(0, totals.total - credit.amount).toFixed(2)),
      credito_hora: credit.time || '',
      credito_fecha: credit.date || '',
      cliente: credit.clientName || clientName,
      telefono: credit.phone || clientPhone,
      pagos_credito: [],
    } : {}),
    deliveryDate: dDate,
    deliveryTime: dTime,
    deliveryAddress: dAddr,
    deliveryLat: dLat,
    deliveryLng: dLng,
    deliveryStatus: isDeliveryOrPreventa ? 'Pendiente' : 'Entregado',
    items: AppState.cart.map((it) => {
      const lt = getLineTotals(it);
      return {
        id: it.product.id,
        nombre: it.product.nombre,
        marca: it.product.marca || '',
        tipo_producto: inferProductType(it.product),
        presentacion: it.presentation,
        presentacion_label: getPresentationLabel(it.presentation, it.product),
        qty: it.qty,
        precio: Number(it.activePrice),
        costo: Number(it.costo) || 0,
        descuento: Number(lt.disc.toFixed(2)),
        subtotal: Number(lt.net.toFixed(2)),
      };
    }),
  };
}

function adjustStockForOrderItems(items, direction) {
  // direction: -1 para descontar, +1 para restaurar
  (items || []).forEach((it) => {
    const prod = AppState.products.find((p) => String(p.id) === String(it.id));
    if (!prod) return;
    const current = getProductTotalUnits(prod);
    const units = (parseInt(it.qty, 10) || 0) * getPresentationMultiplier(it.presentacion, prod);
    updateProductStockFromTotal(prod, current + direction * units);
  });
}

/** Construye el pedido; si se está cobrando/actualizando un pedido guardado conserva su id y folio. */
function buildOrderForCommit(opts) {
  const order = buildOrderObject(opts);
  order.rev = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const prev = AppState.editingPendingOrderId
    ? AppState.orders.find((o) => o.id === AppState.editingPendingOrderId)
    : null;
  if (prev) {
    order.id = prev.id;
    order.folio = prev.folio;
    order.createdAtIso = prev.createdAtIso || order.createdAtIso;
  }
  return order;
}

let commitInProgress = false;

async function saveTicketAsPending() {
  if (!AppState.cart.length || commitInProgress) return;
  commitInProgress = true;
  const btn = document.getElementById('btn-save-ticket');
  if (btn) btn.disabled = true;
  try {
    const order = buildOrderForCommit({ isPaid: false, method: 'Pendiente' });
    const res = await DataService.commitOrder(order);
    showToast(res.offline
      ? `📋 Pedido ${order.folio} guardado sin conexión (se subirá solo)`
      : `📋 Pedido ${order.folio} guardado como pendiente`);
    (res.warnings || []).forEach((w) => showToast(`⚠️ ${w}`));
    resetTicket();
    document.getElementById('pos-ticket-pane')?.classList.remove('mobile-open');
    document.getElementById('mobile-ticket-backdrop')?.classList.remove('open');
  } catch (err) {
    alert('No se pudo guardar el pedido: ' + err.message);
  } finally {
    commitInProgress = false;
    renderTicket();
  }
}

function getCheckoutCreditAmount() {
  if (!AppState.checkoutHasCredit) return 0;
  const totals = getTicketTotals();
  const raw = parseFloat(document.getElementById('checkout-credit-amount')?.value) || 0;
  return Math.max(0, Math.min(totals.total, raw));
}

function getCheckoutPayNowAmount() {
  const totals = getTicketTotals();
  return Math.max(0, Number((totals.total - getCheckoutCreditAmount()).toFixed(2)));
}

function renderCheckoutBills() {
  const payNow = getCheckoutPayNowAmount();
  const billsRow = document.getElementById('checkout-bills-row');
  const cashInput = document.getElementById('checkout-cash-received');
  if (!billsRow || !cashInput) return;
  const bills = [
    { label: 'Exacto', val: payNow },
    { label: 'S/ 20', val: 20 },
    { label: 'S/ 50', val: 50 },
    { label: 'S/ 100', val: 100 },
    { label: 'S/ 200', val: 200 },
  ];
  if (payNow > 200) {
    const nextRound = Math.ceil(payNow / 50) * 50;
    bills.push({ label: `S/ ${nextRound}`, val: nextRound });
  }
  billsRow.innerHTML = bills.map((b, i) => `
    <button type="button" class="bill-btn ${i === 0 ? 'active' : ''}" data-bill-val="${b.val.toFixed(2)}">${b.label}</button>`).join('');
  cashInput.value = payNow.toFixed(2);
  billsRow.querySelectorAll('.bill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      billsRow.querySelectorAll('.bill-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      cashInput.value = btn.getAttribute('data-bill-val');
      updateCheckoutChange();
    });
  });
}

function setCheckoutCreditMode(hasCredit) {
  AppState.checkoutHasCredit = Boolean(hasCredit);
  document.getElementById('btn-credit-no')?.classList.toggle('active', !hasCredit);
  document.getElementById('btn-credit-yes')?.classList.toggle('active', hasCredit);
  const panel = document.getElementById('checkout-credit-panel');
  if (panel) panel.style.display = hasCredit ? 'flex' : 'none';

  if (hasCredit) {
    const amtInput = document.getElementById('checkout-credit-amount');
    if (amtInput && !(parseFloat(amtInput.value) > 0)) {
      amtInput.value = getTicketTotals().total.toFixed(2);
    }
    const timeInput = document.getElementById('checkout-credit-time');
    if (timeInput && !timeInput.value) {
      const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
      timeInput.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    const dateInput = document.getElementById('checkout-credit-date');
    if (dateInput && !dateInput.value) dateInput.value = getTodayDateKey();
    setTimeout(() => amtInput?.focus(), 50);
  }
  updateCheckoutCreditSummary();
}

function updateCheckoutCreditSummary() {
  const totals = getTicketTotals();
  const credit = getCheckoutCreditAmount();
  const payNow = getCheckoutPayNowAmount();

  const payNowLbl = document.getElementById('credit-pay-now-lbl');
  const pendLbl = document.getElementById('credit-pending-lbl');
  if (payNowLbl) payNowLbl.textContent = money(payNow);
  if (pendLbl) pendLbl.textContent = money(credit);

  const heroLbl = document.getElementById('checkout-hero-label');
  const heroAmt = document.getElementById('checkout-total-display');
  const payBox = document.getElementById('checkout-payment-section');
  const methodHeading = document.getElementById('checkout-method-heading');
  const cashLbl = document.getElementById('checkout-cash-lbl');

  if (AppState.checkoutHasCredit && credit > 0) {
    if (heroLbl) heroLbl.textContent = `Total ${money(totals.total)} · Cobrar Ahora`;
    if (heroAmt) heroAmt.textContent = money(payNow);
    if (methodHeading) methodHeading.textContent = payNow > 0 ? 'Método de pago del adelanto' : 'Sin adelanto (todo a crédito)';
    if (cashLbl) cashLbl.textContent = 'Efectivo recibido del adelanto (S/)';
  } else {
    if (heroLbl) heroLbl.textContent = 'Total a Cobrar';
    if (heroAmt) heroAmt.textContent = money(totals.total);
    if (methodHeading) methodHeading.textContent = 'Método de Pago';
    if (cashLbl) cashLbl.textContent = 'Efectivo Recibido (S/)';
  }

  // Si todo queda a crédito, ocultar la sección de efectivo/vuelto
  if (payBox) payBox.style.display = (AppState.checkoutHasCredit && payNow <= 0.004) ? 'none' : 'block';

  const confirmBtn = document.getElementById('btn-confirm-checkout');
  if (confirmBtn) {
    confirmBtn.textContent = AppState.checkoutHasCredit && credit > 0
      ? `✓ Confirmar (Crédito ${money(credit)})`
      : '✓ Confirmar Cobro';
  }

  renderCheckoutBills();
  updateCheckoutChange();
}

function openCheckoutModal() {
  if (!AppState.cart.length) {
    showToast('Agrega productos al ticket primero');
    return;
  }

  const totals = getTicketTotals();
  AppState.checkoutMethod = 'Efectivo';
  AppState.checkoutHasCredit = false;

  document.getElementById('checkout-total-display').textContent = money(totals.total);
  const cName = AppState.selectedClient ? AppState.selectedClient.nombre : 'Cliente General';
  document.getElementById('checkout-client-sub').textContent = `${cName} · ${AppState.operationType}`;

  document.querySelectorAll('#checkout-methods-grid .pay-method-tile').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-method') === 'Efectivo');
  });

  // Reiniciar campos de crédito y precargar datos del cliente
  const cPhone = AppState.selectedClient?.telefono && AppState.selectedClient.telefono !== '-'
    ? AppState.selectedClient.telefono : '';
  const fields = {
    'checkout-credit-amount': '',
    'checkout-credit-time': '',
    'checkout-credit-date': '',
    'checkout-credit-client': AppState.selectedClient ? AppState.selectedClient.nombre : '',
    'checkout-credit-phone': cPhone,
  };
  Object.entries(fields).forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  });

  document.getElementById('checkout-cash-box').style.display = 'flex';
  setCheckoutCreditMode(false);
  openModal('modal-checkout');
}

function updateCheckoutChange() {
  const payNow = getCheckoutPayNowAmount();
  const received = parseFloat(document.getElementById('checkout-cash-received').value) || 0;
  const diff = received - payNow;

  const banner = document.getElementById('checkout-change-banner');
  const lbl = document.getElementById('checkout-change-label');
  const amt = document.getElementById('checkout-change-amount');
  const confirmBtn = document.getElementById('btn-confirm-checkout');

  if (AppState.checkoutMethod !== 'Efectivo' || payNow <= 0.004) {
    confirmBtn.disabled = false;
    return;
  }

  if (diff < -0.005) {
    banner.classList.add('short');
    lbl.textContent = 'Falta por cobrar';
    amt.textContent = money(Math.abs(diff));
    confirmBtn.disabled = true;
  } else {
    banner.classList.remove('short');
    lbl.textContent = 'Vuelto a entregar';
    amt.textContent = money(Math.max(0, diff));
    confirmBtn.disabled = false;
  }
}

async function confirmCheckout() {
  if (!AppState.cart.length || commitInProgress) return;
  const totals = getTicketTotals();
  const method = AppState.checkoutMethod;

  let credit = null;
  if (AppState.checkoutHasCredit) {
    const creditAmt = getCheckoutCreditAmount();
    const time = document.getElementById('checkout-credit-time')?.value || '';
    const date = document.getElementById('checkout-credit-date')?.value || getTodayDateKey();
    const clientName = (document.getElementById('checkout-credit-client')?.value || '').trim();
    const phone = (document.getElementById('checkout-credit-phone')?.value || '').trim();

    if (creditAmt <= 0) {
      showToast('Ingresa cuánto deja a crédito');
      document.getElementById('checkout-credit-amount')?.focus();
      return;
    }
    if (!time) {
      showToast('Indica a qué hora vas a cobrar');
      document.getElementById('checkout-credit-time')?.focus();
      return;
    }
    if (!clientName || clientName.toLowerCase() === 'cliente general') {
      if (!confirm('No indicaste el nombre del cliente que deja el crédito. ¿Continuar igual?')) return;
    }
    credit = { amount: creditAmt, time, date, clientName, phone };
  }

  const payNow = credit ? Math.max(0, totals.total - credit.amount) : totals.total;
  let received = payNow;
  let change = 0;

  if (method === 'Efectivo' && payNow > 0.004) {
    received = parseFloat(document.getElementById('checkout-cash-received').value) || 0;
    if (received + 0.005 < payNow) {
      showToast('El efectivo recibido es menor al monto a cobrar');
      return;
    }
    change = Math.max(0, received - payNow);
  }

  commitInProgress = true;
  const confirmBtn = document.getElementById('btn-confirm-checkout');
  if (confirmBtn) confirmBtn.disabled = true;

  try {
    const order = buildOrderForCommit({ isPaid: true, method, cashReceived: received, cashChange: change, credit });
    const res = await DataService.commitOrder(order);
    const savedOrder = res.order || order;

    // Guardar el celular en la ficha del cliente si no lo tenía
    if (credit?.phone && AppState.selectedClient && (!AppState.selectedClient.telefono || AppState.selectedClient.telefono === '-')) {
      const cli = AppState.clients.find((c) => String(c.id) === String(AppState.selectedClient.id));
      if (cli) {
        cli.telefono = credit.phone;
        DataService.persistStore({ clients: true });
      }
    }

    closeModal('modal-checkout');
    document.getElementById('pos-ticket-pane')?.classList.remove('mobile-open');
    document.getElementById('mobile-ticket-backdrop')?.classList.remove('open');

    if (res.offline) {
      showToast(`💾 Venta ${savedOrder.folio} guardada en cola offline`);
    } else if (credit) {
      showToast(`⏳ Crédito de ${money(credit.amount)} registrado · Cobrar a las ${credit.time}`);
    }
    (res.warnings || []).forEach((w) => showToast(`⚠️ ${w}`));

    AppState.lastReceiptOrder = savedOrder;
    showReceiptPreviewModal(savedOrder);
    resetTicket();
    renderCreditsNotification();
  } catch (err) {
    alert('No se pudo registrar el cobro: ' + err.message);
  } finally {
    commitInProgress = false;
    if (confirmBtn) confirmBtn.disabled = false;
  }
}

// =========================================================================
// 9B. CRÉDITOS / CUENTAS POR COBRAR — NOTIFICACIÓN EN VENTAS Y WHATSAPP
// =========================================================================
function isOrderCreditPending(o) {
  if (!o || o.estado_pago === 'Anulado') return false;
  return (o.estado_pago === 'Crédito' || o.es_credito) && (Number(o.saldo_pendiente) || 0) > 0.004;
}

function getPendingCreditOrders() {
  return AppState.orders.filter(isOrderCreditPending);
}

/** Devuelve la fecha/hora programada de cobro como Date (hora local), o null. */
function getCreditDueDate(o) {
  if (!o?.credito_hora) return null;
  const date = o.credito_fecha || getOrderDateKey(o);
  const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = String(o.credito_hora).match(/^(\d{1,2}):(\d{2})/);
  if (!m || !t) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]));
}

function formatCreditDueLabel(o) {
  if (!o?.credito_hora) return 'Sin hora';
  const due = getCreditDueDate(o);
  const dateKey = o.credito_fecha || '';
  const today = getTodayDateKey();
  let dayTxt = '';
  if (dateKey && dateKey !== today) {
    const [y, mo, d] = dateKey.split('-');
    dayTxt = `${d}/${mo} `;
  }
  const overdue = due && due.getTime() < Date.now();
  return `${overdue ? '⚠️ ' : '⏰ '}${dayTxt}${o.credito_hora}${overdue ? ' (vencido)' : ''}`;
}

function normalizePeruPhone(raw) {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 9 && digits.startsWith('9')) digits = '51' + digits;
  return digits.length >= 10 ? digits : '';
}

function findClientPhoneForOrder(o) {
  if (o?.telefono && o.telefono !== '-') return o.telefono;
  const cli = AppState.clients.find((c) =>
    (o.clienteId && String(c.id) === String(o.clienteId)) ||
    (c.nombre || '').trim().toLowerCase() === String(o.cliente || '').trim().toLowerCase());
  return cli?.telefono && cli.telefono !== '-' ? cli.telefono : '';
}

function buildCreditWhatsappMessage(o) {
  const s = AppState.settings || DEFAULT_SETTINGS;
  const items = (o.items || [])
    .map((it) => `• ${it.qty} x ${it.nombre} (${getPresentationLabel(it.presentacion, it)}) — ${money(it.subtotal)}`)
    .join('\n');
  const pagado = Math.max(0, Number(o.monto_pagado) || 0);
  const saldo = Math.max(0, Number(o.saldo_pendiente) || 0);
  const hora = o.credito_hora ? `\n⏰ Hora acordada de pago: *${o.credito_hora}*${o.credito_fecha && o.credito_fecha !== getTodayDateKey() ? ` del ${o.credito_fecha.split('-').reverse().join('/')}` : ''}` : '';

  return `Hola *${o.cliente || 'estimado cliente'}* 👋, le saluda *${s.businessName || 'DAA LOGISTICS'}*.\n\n` +
    `Le recordamos amablemente que tiene un saldo pendiente por su compra:\n\n` +
    `🧾 Pedido: *${o.folio || o.id}*\n📅 Fecha: ${o.fecha || ''}\n\n${items}\n\n` +
    `Total compra: ${money(o.total)}\nPagado: ${money(pagado)}\n` +
    `💰 *Saldo pendiente: ${money(saldo)}*${hora}\n\n` +
    `Puede pagar por Yape / Plin, transferencia o en efectivo. ¡Muchas gracias! 🙏`;
}

function sendCreditWhatsapp(o) {
  if (!o) return;
  let phone = normalizePeruPhone(findClientPhoneForOrder(o));
  if (!phone) {
    const typed = prompt(`El cliente "${o.cliente}" no tiene celular registrado.\nIngresa su número de WhatsApp (ej. 987654321):`, '');
    if (typed === null) return;
    phone = normalizePeruPhone(typed);
    if (!phone) {
      showToast('Número de celular inválido');
      return;
    }
    // Guardar el número en el pedido y en la ficha del cliente
    o.telefono = typed.trim();
    const cli = AppState.clients.find((c) => (c.nombre || '').trim().toLowerCase() === String(o.cliente || '').trim().toLowerCase());
    if (cli && (!cli.telefono || cli.telefono === '-')) {
      cli.telefono = typed.trim();
      DataService.persistStore({ clients: true });
    }
    saveStoreCache();
  }
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(buildCreditWhatsappMessage(o))}`;
  window.open(url, '_blank', 'noopener');
}

function openPayCreditModal(o) {
  if (!o) return;
  document.getElementById('pay-credit-order-id').value = o.id;
  document.getElementById('pay-credit-client-lbl').textContent = o.cliente || 'Cliente';
  document.getElementById('pay-credit-folio-lbl').textContent = o.folio || o.id;
  document.getElementById('pay-credit-pending-lbl').textContent = money(o.saldo_pendiente);
  document.getElementById('pay-credit-amount').value = (Number(o.saldo_pendiente) || 0).toFixed(2);
  document.getElementById('pay-credit-method').value = 'Efectivo';
  openModal('modal-pay-credit');
}

async function confirmPayCredit() {
  const id = document.getElementById('pay-credit-order-id').value;
  const amount = parseFloat(document.getElementById('pay-credit-amount').value) || 0;
  const metodo = document.getElementById('pay-credit-method').value || 'Efectivo';
  if (!id || amount <= 0) {
    showToast('Ingresa un monto válido');
    return;
  }
  const btn = document.getElementById('btn-confirm-pay-credit');
  if (btn) btn.disabled = true;
  try {
    const res = await DataService.payCredit(id, amount, metodo);
    closeModal('modal-pay-credit');
    const ord = res.order;
    if (ord && ord.estado_pago === 'Pagado') {
      showToast(`✅ ${ord.cliente} canceló su deuda completa`);
    } else if (ord) {
      showToast(`💵 Abono registrado · Aún debe ${money(ord.saldo_pendiente)}`);
    }
    renderReceiptsTable();
    renderReceiptDetail();
    renderCreditsNotification();
    updateTopbarUserAndShift();
  } catch (err) {
    alert('No se pudo registrar el pago: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function goToCreditsInReceipts(orderId = null) {
  AppState.receiptsFilter = 'Crédito';
  document.querySelectorAll('#receipts-status-tabs .subtab-btn').forEach((x) => {
    x.classList.toggle('active', x.getAttribute('data-filter') === 'Crédito');
  });
  if (orderId) AppState.selectedReceiptId = orderId;
  switchView('receipts-view');
}

/** Notificación visible en Ventas (POS) con los clientes que faltan pagar. */
function renderCreditsNotification() {
  const banner = document.getElementById('pos-credits-notification');
  const chips = document.getElementById('pos-credits-chips-list');
  const title = document.getElementById('pos-credits-banner-title');
  const pending = getPendingCreditOrders();

  const tab = document.getElementById('tab-filter-credits');
  if (tab) tab.textContent = pending.length ? `⏳ Falta Pagar (${pending.length})` : '⏳ Falta Pagar';

  if (!banner || !chips) return;
  if (!pending.length) {
    banner.style.display = 'none';
    return;
  }

  const now = Date.now();
  const sorted = [...pending].sort((a, b) => {
    const da = getCreditDueDate(a)?.getTime() ?? Infinity;
    const db = getCreditDueDate(b)?.getTime() ?? Infinity;
    return da - db;
  });
  const overdueCount = sorted.filter((o) => {
    const d = getCreditDueDate(o);
    return d && d.getTime() <= now;
  }).length;
  const totalDebt = sorted.reduce((s, o) => s + (Number(o.saldo_pendiente) || 0), 0);

  banner.style.display = 'flex';
  banner.classList.toggle('due-now', overdueCount > 0);
  if (title) {
    title.textContent = overdueCount > 0
      ? `🔔 ${overdueCount} cobro(s) ya en hora · ${pending.length} falta(n) pagar · ${money(totalDebt)}`
      : `🔔 ${pending.length} cliente(s) falta(n) pagar · Total ${money(totalDebt)}`;
  }

  chips.innerHTML = sorted.map((o) => {
    const d = getCreditDueDate(o);
    const overdue = d && d.getTime() <= now;
    return `
      <span class="pos-credit-chip ${overdue ? 'overdue' : ''}" data-credit-id="${esc(o.id)}" title="Ver en Recibos">
        ${esc(o.cliente || 'Cliente')} · ${money(o.saldo_pendiente)} · ${esc(formatCreditDueLabel(o))}
      </span>`;
  }).join('');

  chips.querySelectorAll('[data-credit-id]').forEach((chip) => {
    chip.addEventListener('click', () => goToCreditsInReceipts(chip.getAttribute('data-credit-id')));
  });
}

/** Revisa cada minuto si llegó la hora de cobrar y lanza aviso (toast + notificación del navegador). */
function checkCreditAlarms() {
  const now = Date.now();
  getPendingCreditOrders().forEach((o) => {
    const due = getCreditDueDate(o);
    if (!due || due.getTime() > now) return;
    const key = `${o.id}_${o.credito_fecha}_${o.credito_hora}`;
    if (AppState.notifiedCreditAlarms[key]) return;
    AppState.notifiedCreditAlarms[key] = true;

    const msg = `⏰ Hora de cobrar a ${o.cliente}: ${money(o.saldo_pendiente)}`;
    showToast(msg);
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification('DAA LOGISTICS — Cobro pendiente', { body: msg, icon: '/logo.png' });
        n.onclick = () => { window.focus(); goToCreditsInReceipts(o.id); };
      }
    } catch {}
  });
  renderCreditsNotification();
}

function requestCreditNotificationPermission() {
  try {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  } catch {}
}

// =========================================================================
// 10. TICKET TÉRMICO (58mm / 80mm) — PREVIEW, PRINT Y PDF
// =========================================================================
function buildThermalReceiptHtml(order) {
  const s = AppState.settings || DEFAULT_SETTINGS;
  const rows = (order.items || []).map((it) => `
    <tr>
      <td>
        <strong>${esc(it.nombre)}</strong><br>
        <small>${it.qty} × ${esc(getPresentationLabel(it.presentacion, it))} @ ${money(it.precio)}</small>
      </td>
      <td style="text-align:right; white-space:nowrap;">${money(it.subtotal)}</td>
    </tr>`).join('');

  return `
    <div class="thermal-center">
      <img src="/logo.png" alt="${esc(s.businessName)}" class="thermal-logo" onerror="this.style.display='none'">
      <div class="thermal-title">${esc(s.businessName)}</div>
      ${s.businessSubtitle ? `<div>${esc(s.businessSubtitle)}</div>` : ''}
    </div>
    <hr class="thermal-hr">
    <div class="thermal-row"><span>Folio:</span><strong>${esc(order.folio)}</strong></div>
    <div class="thermal-row"><span>Fecha:</span><span>${esc(order.fecha)}</span></div>
    <div class="thermal-row"><span>Cliente:</span><span>${esc(order.cliente)}</span></div>
    ${order.tipo_operacion ? `<div class="thermal-row"><span>Operación:</span><span>${esc(order.tipo_operacion)}</span></div>` : ''}
    <div class="thermal-row"><span>Pago:</span><span>${esc(order.metodo)}</span></div>
    ${order.vendedor ? `<div class="thermal-row"><span>Atendió:</span><span>${esc(order.vendedor)}</span></div>` : ''}
    <hr class="thermal-hr">
    <table class="thermal-items">
      <thead><tr><th>Artículo</th><th style="text-align:right;">Imp.</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <hr class="thermal-hr">
    <div class="thermal-row"><span>Subtotal:</span><span>${money(order.subtotal || order.total)}</span></div>
    ${(Number(order.descuento) || 0) > 0 ? `<div class="thermal-row"><span>Descuento:</span><span>-${money(order.descuento)}</span></div>` : ''}
    ${(Number(order.flete) || 0) > 0 ? `<div class="thermal-row"><span>Flete:</span><span>${money(order.flete)}</span></div>` : ''}
    <div class="thermal-row thermal-total"><span>TOTAL:</span><span>${money(order.total)}</span></div>
    ${order.metodo === 'Efectivo' && order.monto_recibido !== undefined ? `
      <div class="thermal-row"><span>Recibido:</span><span>${money(order.monto_recibido)}</span></div>
      <div class="thermal-row"><span>Vuelto:</span><span>${money(order.vuelto || 0)}</span></div>
    ` : ''}
    ${order.estado_pago === 'Anulado' ? `<div class="thermal-center" style="margin-top:6px; font-weight:800;">*** RECIBO ANULADO ***</div>` : ''}
    ${(order.es_credito && (Number(order.saldo_pendiente) || 0) > 0.004) ? `
      <hr class="thermal-hr">
      <div class="thermal-row"><span>Pagado:</span><span>${money(order.monto_pagado || 0)}</span></div>
      <div class="thermal-row thermal-total"><span>DEBE:</span><span>${money(order.saldo_pendiente)}</span></div>
      ${order.credito_hora ? `<div class="thermal-row"><span>Cobrar:</span><span>${esc(order.credito_fecha ? order.credito_fecha.split('-').reverse().join('/') + ' ' : '')}${esc(order.credito_hora)}</span></div>` : ''}
    ` : ''}
    <hr class="thermal-hr">
    <div class="thermal-center">${esc(s.receiptFooter || '¡Gracias por su preferencia!')}</div>
  `;
}

function applyPrinterWidthClass() {
  const is58 = (AppState.settings?.printerWidth === '58mm');
  document.body.classList.toggle('print-58mm', is58);
  document.body.classList.toggle('print-80mm', !is58);
}

function showReceiptPreviewModal(order) {
  applyPrinterWidthClass();
  const is58 = AppState.settings?.printerWidth === '58mm';
  const html = buildThermalReceiptHtml(order);

  const previewPaper = document.getElementById('receipt-preview-paper');
  const printPaper = document.getElementById('thermal-print-paper');
  previewPaper.className = `thermal-paper ${is58 ? 'w-58mm' : ''}`;
  printPaper.className = `thermal-paper ${is58 ? 'w-58mm' : ''}`;
  previewPaper.innerHTML = html;
  printPaper.innerHTML = html;

  openModal('modal-receipt-preview');

  if (AppState.settings?.autoPrint) {
    setTimeout(() => window.print(), 350);
  }
}

function printThermalOrder(order) {
  applyPrinterWidthClass();
  const is58 = AppState.settings?.printerWidth === '58mm';
  const printPaper = document.getElementById('thermal-print-paper');
  printPaper.className = `thermal-paper ${is58 ? 'w-58mm' : ''}`;
  printPaper.innerHTML = buildThermalReceiptHtml(order);
  window.print();
}

function downloadReceiptPdf(order) {
  if (typeof html2pdf === 'undefined') {
    showToast('Librería PDF no disponible sin conexión; usa Imprimir.');
    return;
  }
  const is58 = AppState.settings?.printerWidth === '58mm';
  const tempWrap = document.createElement('div');
  tempWrap.style.position = 'fixed';
  tempWrap.style.left = '-9999px';
  tempWrap.innerHTML = `<div class="thermal-paper ${is58 ? 'w-58mm' : ''}" style="box-shadow:none;">${buildThermalReceiptHtml(order)}</div>`;
  document.body.appendChild(tempWrap);

  const widthIn = is58 ? 2.28 : 3.15;
  html2pdf().set({
    margin: [0.15, 0.12],
    filename: `Ticket_${order.folio}.pdf`,
    image: { type: 'jpeg', quality: 0.96 },
    html2canvas: { scale: 2, logging: false },
    jsPDF: { unit: 'in', format: [widthIn, 7.5], orientation: 'portrait' },
  }).from(tempWrap.firstElementChild).save().finally(() => {
    tempWrap.remove();
  });
}

// =========================================================================
// 11. TICKETS GUARDADOS / PENDIENTES (MODAL RÁPIDO)
// =========================================================================
function openSavedTicketsModal() {
  const listEl = document.getElementById('saved-tickets-list');
  const pending = AppState.orders.filter((o) => o.estado_pago === 'Pendiente');
  if (!pending.length) {
    listEl.innerHTML = `<div style="text-align:center; padding:28px; color:var(--text-muted);">No hay pedidos guardados pendientes de cobro.</div>`;
  } else {
    listEl.innerHTML = pending.map((o) => `
      <div style="border:1px solid var(--border); border-radius:12px; padding:12px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <div>
          <strong style="font-size:14px;">${esc(o.cliente)}</strong>
          <div style="font-size:12px; color:var(--text-secondary);">${esc(o.folio)} · ${esc(o.tipo_operacion || 'Preventa')} · ${esc(o.fecha)}</div>
          <div style="font-size:12px; font-weight:700; color:var(--brand); margin-top:2px;">${(o.items || []).length} ítems · ${money(o.total)}</div>
        </div>
        <button type="button" class="btn btn-success btn-sm" data-load-order="${esc(o.id)}">Cargar y Cobrar</button>
      </div>`).join('');

    listEl.querySelectorAll('[data-load-order]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const order = AppState.orders.find((x) => x.id === btn.getAttribute('data-load-order'));
        if (order) {
          loadPendingOrderIntoCart(order);
          closeModal('modal-saved-tickets');
        }
      });
    });
  }
  openModal('modal-saved-tickets');
}

function loadPendingOrderIntoCart(order) {
  AppState.editingPendingOrderId = order.id;
  const client = AppState.clients.find((c) => String(c.id) === String(order.clienteId) || (c.nombre || '').toLowerCase() === (order.cliente || '').toLowerCase());
  AppState.selectedClient = client && client.id !== 'c1' ? client : null;
  AppState.operationType = order.tipo_operacion || 'Preventa Ruta';

  AppState.cart = (order.items || []).map((it) => {
    const prod = AppState.products.find((p) => String(p.id) === String(it.id)) || {
      id: it.id,
      nombre: it.nombre,
      marca: it.marca || '',
      precio_cajetilla: it.precio,
      precio_paquete: it.precio,
      precio_cajon: it.precio,
      stock_cajetilla: 0,
      stock_paquete: 0,
      stock_cajon: 0,
    };
    return {
      product: prod,
      presentation: it.presentacion || 'cajetilla',
      qty: Number(it.qty) || 1,
      activePrice: Number(it.precio) || 0,
      basePrice: getBasePrice(prod, it.presentacion || 'cajetilla'),
      isCustomPrice: false,
      costo: Number(it.costo) || 0,
      discountType: (Number(it.descuento) || 0) > 0 ? 'fixed' : 'none',
      discountVal: Number(it.descuento) || 0,
    };
  });

  document.getElementById('delivery-date').value = order.deliveryDate || '';
  document.getElementById('delivery-time').value = order.deliveryTime || '';
  document.getElementById('delivery-address').value = order.deliveryAddress || '';
  document.getElementById('delivery-lat').value = order.deliveryLat || '';
  document.getElementById('delivery-lng').value = order.deliveryLng || '';
  document.getElementById('flete-value').value = order.flete || 0;

  updateSelectedClientBanner();
  setOperationType(AppState.operationType);
  switchView('pos-view');
  showToast(`Pedido ${order.folio} cargado al ticket`);
}

// =========================================================================
// 12. VISTA RECIBOS / HISTORIAL (MESES, BORRADO MASIVO, REIMPRIMIR, ANULAR)
// =========================================================================
function getAvailableMonthKeys() {
  const set = new Set([getCurrentMonthKey()]);
  AppState.orders.forEach((o) => {
    const mk = getOrderMonthKey(o);
    if (mk) set.add(mk);
  });
  (AppState.monthlyArchives || []).forEach((a) => {
    if (a?.monthKey && /^\d{4}-(0[1-9]|1[0-2])$/.test(a.monthKey)) {
      set.add(a.monthKey);
    }
  });
  return Array.from(set).sort().reverse();
}

function getExpensePeriodKey(exp, granularity = 'day') {
  const ymd = String(exp?.expenseDate || getTodayDateKey()).slice(0, 10);
  if (granularity === 'day') return `DAY:${ymd}`;
  if (granularity === 'week') return `WEEK:${getWeekMondayDateKey(ymd)}`;
  if (granularity === 'year') return `YEAR:${ymd.slice(0, 4)}`;
  return ymd.slice(0, 7);
}

function getAvailablePeriodKeys(granularity = 'month') {
  const set = new Set();
  AppState.orders.forEach((o) => {
    const pk = getOrderPeriodKey(o, granularity);
    if (pk) set.add(pk);
  });
  (AppState.expenses || []).forEach((e) => {
    const pk = getExpensePeriodKey(e, granularity);
    if (pk) set.add(pk);
  });
  (AppState.monthlyArchives || []).forEach((a) => {
    if (a?.monthKey && doesArchiveMatchGranularity(a.monthKey, granularity)) {
      set.add(a.monthKey);
    }
  });
  if (!set.size) {
    set.add(getCurrentPeriodKey(granularity));
  }
  return Array.from(set).sort((a, b) => getPeriodSortValue(b).localeCompare(getPeriodSortValue(a)));
}

function populateMonthSelectors() {
  const months = getAvailableMonthKeys();

  const recSel = document.getElementById('receipts-month-select');
  if (recSel) {
    const prev = AppState.receiptsMonthFilter || 'all';
    recSel.innerHTML = `<option value="all">📅 Todos los meses</option>` +
      months.map((mk) => `<option value="${esc(mk)}">📅 ${esc(formatMonthLabel(mk))}</option>`).join('');
    recSel.value = months.includes(prev) ? prev : 'all';
    AppState.receiptsMonthFilter = recSel.value;
  }

  const gran = AppState.analyticsGranularity || 'day';
  const periods = getAvailablePeriodKeys(gran);
  const dayWrap = document.getElementById('analytics-day-picker-wrap');
  const dayInput = document.getElementById('analytics-day-picker');
  const anaSel = document.getElementById('analytics-month-select');
  const resetBtn = document.getElementById('btn-reset-analytics-period');

  if (gran === 'day') {
    if (dayWrap) dayWrap.style.display = 'flex';
    if (anaSel) anaSel.style.display = 'none';
    const curr = AppState.analyticsMonthFilter || 'all';
    if (curr !== 'all' && !/^DAY:\d{4}-\d{2}-\d{2}$/.test(curr)) {
      AppState.analyticsMonthFilter = 'all';
    }
    if (dayInput) {
      dayInput.value = AppState.analyticsMonthFilter.startsWith('DAY:')
        ? AppState.analyticsMonthFilter.slice(4)
        : '';
    }
  } else {
    if (dayWrap) dayWrap.style.display = 'none';
    if (anaSel) {
      anaSel.style.display = 'block';
      const prev = AppState.analyticsMonthFilter || 'all';
      const icon = gran === 'week' ? '📆' : (gran === 'year' ? '📊' : '🗓️');
      anaSel.innerHTML = `<option value="all">${icon} ${esc(getGranularityAllLabel(gran))}</option>` +
        periods.map((pk) => `<option value="${esc(pk)}">${icon} ${esc(formatPeriodLabel(pk, gran))}</option>`).join('');
      anaSel.value = periods.includes(prev) ? prev : 'all';
      AppState.analyticsMonthFilter = anaSel.value;
    }
  }

  if (resetBtn) {
    resetBtn.style.display = (AppState.analyticsMonthFilter && AppState.analyticsMonthFilter !== 'all')
      ? 'inline-flex'
      : 'none';
  }
}

function getFilteredReceipts() {
  const q = (document.getElementById('receipts-search-input')?.value || '').trim().toLowerCase();
  const monthFilter = AppState.receiptsMonthFilter || 'all';

  return AppState.orders.filter((o) => {
    const status = o.estado_pago || 'Pagado';
    if (AppState.receiptsFilter === 'Crédito') {
      if (!isOrderCreditPending(o)) return false;
    } else if (AppState.receiptsFilter !== 'all' && status !== AppState.receiptsFilter) {
      return false;
    }
    if (monthFilter !== 'all' && getOrderMonthKey(o) !== monthFilter) return false;
    if (q) {
      const hay = `${o.folio || ''} ${o.cliente || ''} ${o.metodo || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateBulkSelectionUI(filteredOrders) {
  const validIds = new Set(AppState.orders.map((o) => String(o.id)));
  AppState.selectedBulkIds = AppState.selectedBulkIds.filter((id) => validIds.has(String(id)));
  const selectedSet = new Set(AppState.selectedBulkIds);

  const count = selectedSet.size;
  const sumTotal = AppState.orders
    .filter((o) => selectedSet.has(String(o.id)))
    .reduce((s, o) => s + (Number(o.total) || 0), 0);

  const summaryBadge = document.getElementById('bulk-selected-summary');
  const clearBtn = document.getElementById('btn-bulk-clear-selection');
  const delBtn = document.getElementById('btn-open-bulk-delete');
  const chkHeader = document.getElementById('receipts-select-all');
  const chkTop = document.getElementById('receipts-select-all-top');

  if (summaryBadge) {
    summaryBadge.textContent = count > 0
      ? `${count} seleccionada(s) · ${money(sumTotal)}`
      : '0 seleccionadas';
    summaryBadge.className = `badge ${count > 0 ? 'badge-danger' : 'badge-neutral'}`;
  }
  if (clearBtn) clearBtn.style.display = count > 0 ? 'inline-flex' : 'none';
  if (delBtn) {
    delBtn.disabled = count === 0;
    delBtn.textContent = `🗑️ Borrar Ventas Seleccionadas (${count})`;
  }

  const allVisibleSelected = filteredOrders.length > 0 &&
    filteredOrders.every((o) => selectedSet.has(String(o.id)));
  if (chkHeader) chkHeader.checked = allVisibleSelected;
  if (chkTop) chkTop.checked = allVisibleSelected;
}

function renderReceiptsTable() {
  populateMonthSelectors();
  const tbody = document.getElementById('receipts-table-body');
  if (!tbody) return;

  const filtered = getFilteredReceipts();
  updateBulkSelectionUI(filtered);
  const selectedSet = new Set(AppState.selectedBulkIds);

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:32px; color:var(--text-muted);">No hay recibos en este filtro / mes.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((o) => {
    const st = o.estado_pago || 'Pagado';
    const isCredit = isOrderCreditPending(o);
    const badgeCls = isCredit ? 'badge-credit'
      : (st === 'Pagado' ? 'badge-success' : (st === 'Pendiente' ? 'badge-warning' : 'badge-danger'));
    const stLabel = isCredit ? `⏳ Debe ${money(o.saldo_pendiente)}` : st;
    const selected = AppState.selectedReceiptId === o.id ? 'selected' : '';
    const isChecked = selectedSet.has(String(o.id)) ? 'checked' : '';
    return `
      <tr class="${selected}" data-order-id="${esc(o.id)}" style="cursor:pointer;">
        <td style="text-align:center;" data-stop-row="1">
          <input type="checkbox" class="receipt-row-chk" data-chk-id="${esc(o.id)}" ${isChecked} style="width:17px; height:17px; cursor:pointer;">
        </td>
        <td><strong>${esc(o.folio)}</strong></td>
        <td>${esc(o.cliente)}${isCredit && o.credito_hora ? `<div style="font-size:11px; color:var(--text-secondary);">${esc(formatCreditDueLabel(o))}</div>` : ''}</td>
        <td><span class="badge badge-neutral">${esc(o.tipo_operacion || 'Directa')}</span></td>
        <td style="font-size:12px; color:var(--text-secondary);">${esc(o.fecha)}</td>
        <td><strong>${money(o.total)}</strong></td>
        <td>
          <span class="badge ${badgeCls}">${esc(stLabel)}</span>
          ${isCredit ? `<button type="button" class="btn btn-wsp btn-sm btn-row-wsp" data-stop-row="1" data-wsp-id="${esc(o.id)}" style="height:26px; padding:0 8px; font-size:11px; margin-top:4px;" title="Cobrar por WhatsApp">💬 WSP</button>` : ''}
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('.btn-row-wsp').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const o = AppState.orders.find((x) => String(x.id) === btn.getAttribute('data-wsp-id'));
      sendCreditWhatsapp(o);
    });
  });

  tbody.querySelectorAll('tr[data-order-id]').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('[data-stop-row="1"]')) return;
      AppState.selectedReceiptId = tr.getAttribute('data-order-id');
      renderReceiptsTable();
      renderReceiptDetail();
    });
  });

  tbody.querySelectorAll('.receipt-row-chk').forEach((chk) => {
    chk.addEventListener('change', (e) => {
      e.stopPropagation();
      const id = String(chk.getAttribute('data-chk-id'));
      const set = new Set(AppState.selectedBulkIds);
      if (chk.checked) set.add(id);
      else set.delete(id);
      AppState.selectedBulkIds = Array.from(set);
      updateBulkSelectionUI(filtered);
    });
  });
}

function toggleSelectAllVisibleReceipts(checked) {
  const filtered = getFilteredReceipts();
  const set = new Set(AppState.selectedBulkIds);
  filtered.forEach((o) => {
    if (checked) set.add(String(o.id));
    else set.delete(String(o.id));
  });
  AppState.selectedBulkIds = Array.from(set);
  renderReceiptsTable();
}

function openBulkDeleteModal(ids) {
  const cleanIds = [...new Set((ids || []).map((x) => String(x)).filter(Boolean))];
  if (!cleanIds.length) {
    showToast('Selecciona al menos una venta para borrar');
    return;
  }
  AppState.pendingBulkDeleteIds = cleanIds;
  const idSet = new Set(cleanIds);
  const sum = AppState.orders
    .filter((o) => idSet.has(String(o.id)))
    .reduce((s, o) => s + (Number(o.total) || 0), 0);

  const msg = document.getElementById('bulk-delete-msg');
  if (msg) {
    msg.textContent = cleanIds.length === 1
      ? `Vas a eliminar permanentemente 1 venta (${money(sum)}).`
      : `Vas a eliminar permanentemente ${cleanIds.length} ventas seleccionadas (Total: ${money(sum)}).`;
  }
  const keepRadio = document.querySelector('input[name="bulk-stock-mode"][value="keep"]');
  if (keepRadio) keepRadio.checked = true;
  openModal('modal-bulk-delete');
}

async function confirmBulkDeleteOrders() {
  const ids = AppState.pendingBulkDeleteIds || [];
  if (!ids.length) return;
  const mode = document.querySelector('input[name="bulk-stock-mode"]:checked')?.value || 'keep';
  const restoreStock = mode === 'restore';

  const btn = document.getElementById('btn-confirm-bulk-delete');
  if (btn) btn.disabled = true;
  try {
    const res = await DataService.bulkDeleteOrders(ids, restoreStock);
    const delSet = new Set(ids);
    AppState.selectedBulkIds = AppState.selectedBulkIds.filter((id) => !delSet.has(String(id)));
    if (AppState.selectedReceiptId && delSet.has(String(AppState.selectedReceiptId))) {
      AppState.selectedReceiptId = null;
    }
    AppState.pendingBulkDeleteIds = [];
    closeModal('modal-bulk-delete');
    renderReceiptsTable();
    renderReceiptDetail();
    renderPosGrid();
    updateTopbarUserAndShift();
    showToast(`🗑️ ${res.deletedCount} venta(s) eliminada(s)${restoreStock ? ' y stock devuelto' : ''}`);
  } catch (err) {
    alert('Error al eliminar ventas: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function savePeriodHistoryToCloud(periodKeyInput, granularity = null) {
  const activeGran = granularity || AppState.analyticsGranularity || 'month';
  let targetPeriods = [];

  if (!periodKeyInput || periodKeyInput === 'all') {
    const set = new Set();
    AppState.orders.forEach((o) => set.add(getOrderPeriodKey(o, activeGran)));
    targetPeriods = Array.from(set).filter(Boolean);
    if (!targetPeriods.length) targetPeriods = [getCurrentPeriodKey(activeGran)];
  } else {
    targetPeriods = [periodKeyInput];
  }

  try {
    for (const pk of targetPeriods) {
      const pkGran = inferGranularityFromKey(pk, activeGran);
      const periodOrders = AppState.orders.filter((o) => getOrderPeriodKey(o, pkGran) === pk);
      await DataService.posAction({
        action: 'save_monthly_archive',
        monthKey: pk,
        monthLabel: formatPeriodLabel(pk, pkGran),
        orders: periodOrders,
      });
      delete AppState.archivedPeriodCache[pk];
    }
    populateMonthSelectors();
    if (AppState.currentView === 'analytics-view') renderAnalytics();
    if (targetPeriods.length === 1) {
      const pkGran = inferGranularityFromKey(targetPeriods[0], activeGran);
      showToast(`💾 Historial de ${formatPeriodLabel(targetPeriods[0], pkGran)} guardado en la nube`);
    } else {
      showToast(`💾 ${targetPeriods.length} periodos guardados en la nube`);
    }
  } catch (err) {
    alert('No se pudo guardar el historial en la nube: ' + err.message);
  }
}

async function saveMonthHistoryToCloud(monthKeyInput) {
  return savePeriodHistoryToCloud(monthKeyInput, 'month');
}

function renderReceiptDetail() {
  const emptyEl = document.getElementById('receipt-detail-empty');
  const bodyEl = document.getElementById('receipt-detail-body');
  const order = AppState.orders.find((o) => o.id === AppState.selectedReceiptId);

  if (!order) {
    if (emptyEl) emptyEl.style.display = 'block';
    if (bodyEl) bodyEl.style.display = 'none';
    return;
  }

  emptyEl.style.display = 'none';
  bodyEl.style.display = 'block';

  const st = order.estado_pago || 'Pagado';
  const isCredit = isOrderCreditPending(order);
  document.getElementById('rd-folio').textContent = order.folio;
  document.getElementById('rd-meta').textContent = `${order.fecha} · ${order.vendedor || 'BILO'}`;
  const stBadge = document.getElementById('rd-status-badge');
  stBadge.textContent = isCredit ? '⏳ Falta Pagar' : st;
  stBadge.className = `badge ${isCredit ? 'badge-credit' : (st === 'Pagado' ? 'badge-success' : (st === 'Pendiente' ? 'badge-warning' : 'badge-danger'))}`;

  const creditPanel = document.getElementById('rd-credit-panel');
  if (creditPanel) {
    if (isCredit) {
      creditPanel.style.display = 'flex';
      document.getElementById('rd-credit-paid').textContent = money(order.monto_pagado || 0);
      document.getElementById('rd-credit-pending').textContent = money(order.saldo_pendiente);
      const due = getCreditDueDate(order);
      const dueBadge = document.getElementById('rd-credit-due-badge');
      dueBadge.textContent = formatCreditDueLabel(order);
      dueBadge.className = `badge ${due && due.getTime() <= Date.now() ? 'badge-danger' : 'badge-warning'}`;
      const abonos = Array.isArray(order.pagos_credito) ? order.pagos_credito.length : 0;
      document.getElementById('rd-credit-status-title').textContent = abonos
        ? `⏳ Crédito pendiente · ${abonos} abono(s) registrado(s)`
        : '⏳ Crédito Pendiente de Pago';
    } else {
      creditPanel.style.display = 'none';
    }
  }

  document.getElementById('rd-client').textContent = order.cliente;
  document.getElementById('rd-phone').textContent = order.telefono || '-';
  document.getElementById('rd-op').textContent = order.tipo_operacion || 'Venta Directa';
  document.getElementById('rd-method').textContent = order.metodo || '-';

  const delRow = document.getElementById('rd-delivery-row');
  if (order.deliveryAddress || order.deliveryDate) {
    delRow.style.display = 'block';
    document.getElementById('rd-delivery').textContent = `${order.deliveryDate || ''} ${order.deliveryTime || ''} · ${order.deliveryAddress || ''}`;
  } else {
    delRow.style.display = 'none';
  }

  document.getElementById('rd-items-list').innerHTML = (order.items || []).map((it) => `
    <div style="display:flex; justify-content:space-between; align-items:center; padding:7px 10px; background:var(--bg-app); border-radius:8px; font-size:13px;">
      <div>
        <strong>${esc(it.nombre)}</strong>
        <div style="font-size:11.5px; color:var(--text-secondary);">${esc(getPresentationLabel(it.presentacion, it))} × ${it.qty} · ${money(it.precio)}</div>
      </div>
      <strong>${money(it.subtotal)}</strong>
    </div>`).join('');

  document.getElementById('rd-subtotal').textContent = money(order.subtotal || order.total);
  const discRow = document.getElementById('rd-disc-row');
  if ((Number(order.descuento) || 0) > 0) {
    discRow.style.display = 'flex';
    document.getElementById('rd-discount').textContent = `-${money(order.descuento)}`;
  } else {
    discRow.style.display = 'none';
  }
  document.getElementById('rd-total').textContent = money(order.total);

  const cashRow = document.getElementById('rd-cash-row');
  if (order.metodo === 'Efectivo' && order.monto_recibido !== undefined) {
    cashRow.style.display = 'block';
    document.getElementById('rd-received').textContent = money(order.monto_recibido);
    document.getElementById('rd-change').textContent = money(order.vuelto || 0);
  } else {
    cashRow.style.display = 'none';
  }

  document.getElementById('btn-rd-charge').style.display = st === 'Pendiente' ? 'inline-flex' : 'none';
  const voidBtn = document.getElementById('btn-rd-void');
  voidBtn.style.display = st === 'Anulado' ? 'none' : 'inline-flex';
}

async function voidSelectedReceipt() {
  const order = AppState.orders.find((o) => o.id === AppState.selectedReceiptId);
  if (!order || order.estado_pago === 'Anulado') return;

  if (!confirm(`¿Anular el recibo ${order.folio}?\nSe devolverá el stock exacto de los cigarros al inventario.`)) return;

  try {
    const res = await DataService.voidOrder(order.id);
    renderReceiptsTable();
    renderReceiptDetail();
    renderPosGrid();
    updateTopbarUserAndShift();
    showToast(res.offline
      ? `Recibo ${order.folio} anulado en cola offline`
      : `Recibo ${order.folio} anulado y stock devuelto`);
  } catch (err) {
    alert('Error al anular recibo: ' + err.message);
  }
}

// --- Editar Pedido Existente ---
function openEditOrderModal(order) {
  if (!order) return;
  AppState.editOrderItems = JSON.parse(JSON.stringify(order.items || []));
  document.getElementById('edit-order-id').value = order.id;
  document.getElementById('edit-order-folio').textContent = `· ${order.folio}`;
  document.getElementById('edit-order-client').value = order.cliente || '';
  document.getElementById('edit-order-phone').value = order.telefono || '';
  document.getElementById('edit-order-method').value = order.metodo || 'Efectivo';
  document.getElementById('edit-order-discount').value = order.descuento || 0;

  document.getElementById('edit-client-datalist').innerHTML = AppState.clients
    .map((c) => `<option value="${esc(c.nombre)}"></option>`).join('');
  document.getElementById('edit-product-datalist').innerHTML = AppState.products
    .map((p) => `<option value="${esc(p.nombre)}"></option>`).join('');

  renderEditOrderItems();
  openModal('modal-edit-order');
}

function renderEditOrderItems() {
  const wrap = document.getElementById('edit-order-items');
  wrap.innerHTML = AppState.editOrderItems.map((it, i) => `
    <div class="edit-order-line-grid" data-eidx="${i}">
      <input type="text" class="form-control eo-name" list="edit-product-datalist" value="${esc(it.nombre)}" placeholder="Cigarro" style="height:36px;">
      <select class="form-control eo-pres" style="height:36px;">
        <option value="cajetilla" ${it.presentacion === 'cajetilla' ? 'selected' : ''}>Cajetilla</option>
        <option value="paquete" ${it.presentacion === 'paquete' ? 'selected' : ''}>Cartón</option>
        <option value="cajon" ${it.presentacion === 'cajon' ? 'selected' : ''}>Caja</option>
      </select>
      <input type="number" class="form-control eo-qty" min="1" value="${it.qty}" style="height:36px;">
      <input type="number" class="form-control eo-price" step="0.01" min="0" value="${it.precio}" style="height:36px;">
      <button type="button" class="btn btn-danger-outline btn-sm eo-del" style="padding:0; width:34px; height:36px;">✕</button>
    </div>`).join('');

  wrap.querySelectorAll('[data-eidx]').forEach((row) => {
    const idx = parseInt(row.getAttribute('data-eidx'), 10);
    const sync = () => {
      const it = AppState.editOrderItems[idx];
      if (!it) return;
      it.nombre = row.querySelector('.eo-name').value.trim();
      it.presentacion = row.querySelector('.eo-pres').value;
      it.qty = parseInt(row.querySelector('.eo-qty').value, 10) || 0;
      it.precio = parseFloat(row.querySelector('.eo-price').value) || 0;
      it.subtotal = it.qty * it.precio;
      updateEditOrderTotal();
    };
    row.querySelector('.eo-name').addEventListener('input', sync);
    row.querySelector('.eo-pres').addEventListener('change', sync);
    row.querySelector('.eo-qty').addEventListener('input', sync);
    row.querySelector('.eo-price').addEventListener('input', sync);
    row.querySelector('.eo-del').addEventListener('click', () => {
      AppState.editOrderItems.splice(idx, 1);
      renderEditOrderItems();
    });
  });
  updateEditOrderTotal();
}

function updateEditOrderTotal() {
  const sub = AppState.editOrderItems.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.precio) || 0), 0);
  const disc = Math.min(sub, Math.max(0, parseFloat(document.getElementById('edit-order-discount').value) || 0));
  document.getElementById('edit-order-total').textContent = money(sub - disc);
}

async function saveEditedOrder() {
  const orderId = document.getElementById('edit-order-id').value;
  const order = AppState.orders.find((o) => o.id === orderId);
  if (!order) return;
  if (order.estado_pago === 'Anulado') {
    showToast('No se puede editar un recibo anulado');
    return;
  }

  const clientName = document.getElementById('edit-order-client').value.trim();
  if (!clientName) { showToast('El nombre del cliente es obligatorio'); return; }
  const validItems = AppState.editOrderItems.filter((it) => it.nombre && it.qty > 0);
  if (!validItems.length) { showToast('Agrega al menos un artículo'); return; }

  const finalItems = validItems.map((it) => {
    const foundProd = AppState.products.find((p) => p.id === it.id || p.nombre === it.nombre);
    return {
      id: foundProd ? foundProd.id : (it.id || 'manual_' + Date.now()),
      nombre: it.nombre,
      marca: foundProd ? foundProd.marca : (it.marca || ''),
      presentacion: it.presentacion,
      qty: it.qty,
      precio: it.precio,
      costo: it.costo || 0,
      subtotal: Number((it.qty * it.precio).toFixed(2)),
    };
  });

  const sub = finalItems.reduce((s, it) => s + it.subtotal, 0);
  const disc = Math.min(sub, Math.max(0, parseFloat(document.getElementById('edit-order-discount').value) || 0));

  const updated = {
    ...order,
    cliente: clientName,
    telefono: document.getElementById('edit-order-phone').value.trim() || '-',
    metodo: document.getElementById('edit-order-method').value,
    subtotal: Number(sub.toFixed(2)),
    descuento: Number(disc.toFixed(2)),
    total: Number((sub - disc + (Number(order.flete) || 0)).toFixed(2)),
    items: finalItems,
    rev: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  };

  try {
    await DataService.commitOrder(updated);
    closeModal('modal-edit-order');
    renderReceiptsTable();
    renderReceiptDetail();
    renderPosGrid();
    showToast(`Pedido ${order.folio} actualizado`);
  } catch (err) {
    alert('Error al actualizar pedido: ' + err.message);
  }
}

// =========================================================================
// 13. VISTA TURNO / CAJA
// =========================================================================
function renderShiftView() {
  const closedPanel = document.getElementById('shift-closed-panel');
  const openPanel = document.getElementById('shift-open-panel');
  const sh = AppState.activeShift;

  if (!sh) {
    closedPanel.style.display = 'block';
    openPanel.style.display = 'none';
  } else {
    closedPanel.style.display = 'none';
    openPanel.style.display = 'block';

    const digital = (sh.salesYapePlin || 0) + (sh.salesTransfer || 0) + (sh.salesCard || 0);
    document.getElementById('sh-opening').textContent = money(sh.openingCash);
    document.getElementById('sh-sales-cash').textContent = money(sh.salesCash);
    document.getElementById('sh-sales-digital').textContent = money(digital);
    document.getElementById('sh-expected').textContent = money(sh.expectedCash);

    const openDateStr = sh.openedAt ? new Date(sh.openedAt).toLocaleString('es-PE') : '-';
    document.getElementById('sh-meta-badge').textContent = `Turno #${sh.id} · ${sh.userName} · Desde ${openDateStr}`;

    document.getElementById('sh-methods-breakdown').innerHTML = `
      <div style="display:flex; justify-content:space-between;"><span>💵 Efectivo (${sh.salesCount || 0} ventas)</span><strong>${money(sh.salesCash)}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>📱 Yape / Plin</span><strong>${money(sh.salesYapePlin)}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>🏦 Transferencia</span><strong>${money(sh.salesTransfer)}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>💳 Tarjeta</span><strong>${money(sh.salesCard)}</strong></div>
      <div style="display:flex; justify-content:space-between; color:var(--success);"><span>➕ Ingresos caja</span><strong>+${money(sh.cashIn)}</strong></div>
      <div style="display:flex; justify-content:space-between; color:var(--danger);"><span>➖ Salidas caja</span><strong>-${money(sh.cashOut)}</strong></div>
      ${(sh.refundsTotal || 0) > 0 ? `<div style="display:flex; justify-content:space-between; color:var(--danger);"><span>🚫 Anulaciones</span><strong>${money(sh.refundsTotal)}</strong></div>` : ''}
    `;

    const movs = Array.isArray(sh.cashMovements) ? sh.cashMovements : [];
    const movList = document.getElementById('sh-movements-list');
    if (!movs.length) {
      movList.innerHTML = `<div style="font-size:12px; color:var(--text-muted); padding:8px 0;">Sin ingresos ni salidas registrados en este turno.</div>`;
    } else {
      movList.innerHTML = [...movs].reverse().map((m) => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-radius:8px; background:var(--bg-app); font-size:12.5px;">
          <div>
            <strong>${esc(m.reason)}</strong>
            <div style="font-size:11px; color:var(--text-secondary);">${m.timestamp ? new Date(m.timestamp).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }) : ''}</div>
          </div>
          <strong style="color:${m.type === 'in' ? 'var(--success)' : 'var(--danger)'};">${m.type === 'in' ? '+' : '-'}${money(m.amount)}</strong>
        </div>`).join('');
    }

    const actualInput = document.getElementById('shift-actual-cash');
    if (!actualInput.value) actualInput.value = sh.expectedCash.toFixed(2);
    updateShiftDiffPreview();
  }

  // Historial de turnos cerrados
  const tbody = document.getElementById('shift-history-body');
  if (!AppState.shiftHistory.length) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted);">Aún no hay turnos cerrados registrados.</td></tr>`;
  } else {
    tbody.innerHTML = AppState.shiftHistory.map((h) => {
      const dig = (h.salesYapePlin || 0) + (h.salesTransfer || 0) + (h.salesCard || 0);
      const diff = Number(h.difference) || 0;
      const diffCls = Math.abs(diff) < 0.01 ? 'badge-success' : (diff > 0 ? 'badge-info' : 'badge-danger');
      return `
        <tr>
          <td>#${h.id}</td>
          <td><strong>${esc(h.userName)}</strong></td>
          <td style="font-size:11.5px;">
            ${h.openedAt ? new Date(h.openedAt).toLocaleString('es-PE') : '-'}<br>
            <span style="color:var(--text-muted);">${h.closedAt ? new Date(h.closedAt).toLocaleString('es-PE') : '-'}</span>
          </td>
          <td>${money(h.openingCash)}</td>
          <td>${money(h.salesCash)}</td>
          <td>${money(dig)}</td>
          <td>${money(h.expectedCash)}</td>
          <td><strong>${money(h.actualCash)}</strong></td>
          <td><span class="badge ${diffCls}">${diff >= 0 ? '+' : ''}${money(diff)}</span></td>
        </tr>`;
    }).join('');
  }

  updateTopbarUserAndShift();
}

function updateShiftDiffPreview() {
  if (!AppState.activeShift) return;
  const actual = parseFloat(document.getElementById('shift-actual-cash').value) || 0;
  const diff = actual - (AppState.activeShift.expectedCash || 0);
  const banner = document.getElementById('shift-diff-banner');
  const amt = document.getElementById('shift-diff-amount');
  banner.classList.toggle('short', diff < -0.01);
  amt.textContent = `${diff >= 0 ? '+' : ''}${money(diff)}`;
}

// =========================================================================
// 14. VISTA ARTÍCULOS (CIGARROS) Y DESCUENTOS
// =========================================================================
function setSelectedPackColor(color) {
  AppState.selectedPackColor = color || '#DC2626';
  const colorInput = document.getElementById('prod-color-input');
  if (colorInput) colorInput.value = AppState.selectedPackColor;
  document.querySelectorAll('#prod-color-swatches .color-swatch-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-color').toLowerCase() === AppState.selectedPackColor.toLowerCase());
  });
}

function setFormProductType(ptype, preserveCategoryAndColor = false) {
  const tipo = ['cigarro', 'chicle', 'cuete', 'general'].includes(ptype) ? ptype : 'cigarro';
  const typeInput = document.getElementById('prod-type');
  if (typeInput) typeInput.value = tipo;

  document.querySelectorAll('#prod-type-tabs .subtab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-ptype') === tipo);
  });

  const nameInput = document.getElementById('prod-name');
  const convBox = document.getElementById('prod-conversion-box');
  const lbl1 = document.getElementById('lbl-tier-box-1');
  const lbl2 = document.getElementById('lbl-tier-box-2');
  const lbl3 = document.getElementById('lbl-tier-box-3');
  const card2 = document.getElementById('tier-form-card-2');
  const catSel = document.getElementById('prod-category');

  if (convBox) convBox.style.display = tipo === 'cigarro' ? 'none' : 'block';
  if (card2) {
    card2.style.borderColor = tipo === 'cigarro' ? 'transparent' : 'var(--brand)';
  }

  if (tipo === 'chicle') {
    if (nameInput) nameInput.placeholder = 'Ej. Caja de Chicle Trident / Boomer';
    if (lbl1) lbl1.textContent = 'UNIDAD / TIRA SUELTA (opcional — deja en 0 si solo vendes por caja)';
    if (lbl2) lbl2.textContent = '🍬 CAJA DE CHICLE / DISPLAY (presentación principal)';
    if (lbl3) lbl3.textContent = 'CAJÓN MASTER / MAYORISTA (opcional)';
    if (!preserveCategoryAndColor) {
      if (catSel) catSel.value = 'Chicles / Golosinas';
      setSelectedPackColor('#EC4899');
    }
  } else if (tipo === 'cuete') {
    if (nameInput) nameInput.placeholder = 'Ej. Caja de Cuete Rascapie / Cohetecillo';
    if (lbl1) lbl1.textContent = 'UNIDAD / PAQUETITO SUELTO (opcional — deja en 0 si solo vendes por caja)';
    if (lbl2) lbl2.textContent = '🧨 CAJA DE CUETE (presentación principal)';
    if (lbl3) lbl3.textContent = 'CAJÓN / BULTO MAYORISTA (opcional)';
    if (!preserveCategoryAndColor) {
      if (catSel) catSel.value = 'Cuetes / Pirotecnia';
      setSelectedPackColor('#D97706');
    }
  } else if (tipo === 'general') {
    if (nameInput) nameInput.placeholder = 'Ej. Encendedor Clipper / Papelillo';
    if (lbl1) lbl1.textContent = 'UNIDAD SUELTA';
    if (lbl2) lbl2.textContent = '📦 CAJA / PAQUETE';
    if (lbl3) lbl3.textContent = 'CAJÓN / BULTO (opcional)';
    if (!preserveCategoryAndColor) {
      if (catSel) catSel.value = 'Accesorios';
      setSelectedPackColor('#1B4A96');
    }
  } else {
    if (nameInput) nameInput.placeholder = 'Ej. Marlboro Rojo';
    if (lbl1) lbl1.textContent = 'CAJETILLA / PACK (20 cigarrillos)';
    if (lbl2) lbl2.textContent = 'CARTÓN / PAQUETE (10 cajetillas · 200 uds)';
    if (lbl3) lbl3.textContent = 'CAJA / CAJÓN (50 cartones · 500 cajetillas)';
    if (!preserveCategoryAndColor) {
      if (catSel) catSel.value = 'Clásicos / Rojos';
      setSelectedPackColor('#DC2626');
    }
  }
}

function clearCatalogForm() {
  document.getElementById('edit-product-id').value = '';
  document.getElementById('prod-name').value = '';
  document.getElementById('prod-brand').value = '';
  document.getElementById('prod-category').value = 'Clásicos / Rojos';
  document.getElementById('prod-barcode').value = '';
  document.getElementById('prod-flete').value = '0';
  document.getElementById('prod-desc').value = '';
  const udsPaq = document.getElementById('prod-uds-paquete');
  const paqCj = document.getElementById('prod-paq-cajon');
  if (udsPaq) udsPaq.value = '12';
  if (paqCj) paqCj.value = '0';
  document.getElementById('price-cajetilla').value = '0.00';
  document.getElementById('cost-cajetilla').value = '0.00';
  document.getElementById('stock-cajetilla').value = '0';
  document.getElementById('price-paquete').value = '0.00';
  document.getElementById('cost-paquete').value = '0.00';
  document.getElementById('stock-paquete').value = '0';
  document.getElementById('price-cajon').value = '0.00';
  document.getElementById('cost-cajon').value = '0.00';
  document.getElementById('stock-cajon').value = '0';
  document.getElementById('prod-image-file').value = '';
  setFormProductType('cigarro', false);

  AppState.uploadedImageBase64 = '';
  const prev = document.getElementById('img-form-preview');
  prev.src = '';
  prev.style.display = 'none';
  document.getElementById('btn-remove-form-img').style.display = 'none';
  document.querySelector('#img-form-preview-container .preview-placeholder').style.display = 'block';

  document.getElementById('catalog-form-title').textContent = 'Registrar Nuevo Producto';
  document.getElementById('btn-submit-product').textContent = 'Guardar Producto';
}

function renderCatalogTable() {
  const tbody = document.getElementById('catalog-table-body');
  if (!tbody) return;
  const q = (document.getElementById('catalog-search-input')?.value || '').trim().toLowerCase();

  const filtered = AppState.products.filter((p) => {
    if (!q) return true;
    return `${p.nombre || ''} ${p.marca || ''} ${p.codigo_barras || ''} ${inferCategory(p)}`.toLowerCase().includes(q);
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:28px; color:var(--text-muted);">No hay productos registrados.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((p) => {
    const color = inferPackColor(p);
    const emoji = getProductTypeEmoji(p);
    const tipo = inferProductType(p);
    const thumb = p.ruta_imagen
      ? `<img src="${p.ruta_imagen}" class="table-thumb" alt="">`
      : `<div class="table-thumb" style="background:${esc(color)};">${esc(getInitials(p.nombre))}</div>`;
    const total = getProductTotalUnits(p);
    const stCls = total <= 0 ? 'badge-danger' : (total <= 20 ? 'badge-warning' : 'badge-success');
    const unitWord = tipo === 'cigarro' ? 'cajetillas' : 'uds. base';
    return `
      <tr>
        <td>${thumb}</td>
        <td>
          <strong>${emoji} ${esc(p.nombre)}</strong>
          <div style="font-size:11.5px; color:var(--text-secondary);">${esc(p.marca || 'General')} · ${esc(inferCategory(p))}</div>
          ${p.codigo_barras ? `<div style="font-size:10.5px; color:var(--text-muted);">SKU: ${esc(p.codigo_barras)}</div>` : ''}
        </td>
        <td><strong>${money(p.precio_cajetilla)}</strong></td>
        <td><strong>${money(p.precio_paquete)}</strong></td>
        <td><strong>${money(p.precio_cajon)}</strong></td>
        <td>
          <span class="badge ${stCls}">${esc(formatStockReadable(p))}</span>
          <div style="font-size:10.5px; color:var(--text-muted); margin-top:2px;">${total.toLocaleString()} ${unitWord}</div>
        </td>
        <td>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-primary btn-sm btn-edit-prod" data-id="${esc(p.id)}">Editar</button>
            <button type="button" class="btn btn-danger-outline btn-sm btn-del-prod" data-id="${esc(p.id)}">✕</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('.btn-edit-prod').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = AppState.products.find((x) => String(x.id) === btn.getAttribute('data-id'));
      if (!p) return;
      const tipo = inferProductType(p);
      document.getElementById('edit-product-id').value = p.id;
      setFormProductType(tipo, true);
      document.getElementById('prod-name').value = p.nombre || '';
      document.getElementById('prod-brand').value = p.marca || '';
      document.getElementById('prod-category').value = inferCategory(p);
      document.getElementById('prod-barcode').value = p.codigo_barras || '';
      document.getElementById('prod-flete').value = p.flete || 0;
      document.getElementById('prod-desc').value = p.descripcion || '';
      const udsPaq = document.getElementById('prod-uds-paquete');
      const paqCj = document.getElementById('prod-paq-cajon');
      if (udsPaq) udsPaq.value = parseInt(p.uds_por_paquete, 10) || 12;
      if (paqCj) paqCj.value = parseInt(p.paquetes_por_cajon, 10) || 0;
      document.getElementById('price-cajetilla').value = (Number(p.precio_cajetilla) || 0).toFixed(2);
      document.getElementById('cost-cajetilla').value = (Number(p.costo_cajetilla) || 0).toFixed(2);
      document.getElementById('stock-cajetilla').value = parseInt(p.stock_cajetilla, 10) || 0;
      document.getElementById('price-paquete').value = (Number(p.precio_paquete) || 0).toFixed(2);
      document.getElementById('cost-paquete').value = (Number(p.costo_paquete) || 0).toFixed(2);
      document.getElementById('stock-paquete').value = parseInt(p.stock_paquete, 10) || 0;
      document.getElementById('price-cajon').value = (Number(p.precio_cajon) || 0).toFixed(2);
      document.getElementById('cost-cajon').value = (Number(p.costo_cajon) || 0).toFixed(2);
      document.getElementById('stock-cajon').value = parseInt(p.stock_cajon, 10) || 0;
      setSelectedPackColor(inferPackColor(p));

      if (p.ruta_imagen) {
        AppState.uploadedImageBase64 = p.ruta_imagen;
        const prev = document.getElementById('img-form-preview');
        prev.src = p.ruta_imagen;
        prev.style.display = 'block';
        document.getElementById('btn-remove-form-img').style.display = 'inline-flex';
        document.querySelector('#img-form-preview-container .preview-placeholder').style.display = 'none';
      } else {
        document.getElementById('btn-remove-form-img').click();
      }
      document.getElementById('catalog-form-title').textContent = `Editar: ${p.nombre}`;
      document.getElementById('btn-submit-product').textContent = 'Guardar Cambios';
      document.getElementById('catalog-form').scrollIntoView({ behavior: 'smooth' });
    });
  });

  tbody.querySelectorAll('.btn-del-prod').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const p = AppState.products.find((x) => String(x.id) === id);
      if (!p || !confirm(`¿Eliminar "${p.nombre}" del catálogo?`)) return;
      AppState.products = AppState.products.filter((x) => String(x.id) !== id);
      await DataService.persistStore({ products: true });
      renderCatalogTable();
      renderBrandsStrip();
      renderPosGrid();
      showToast('Producto eliminado');
    });
  });
}

function renderDiscountsTable() {
  const tbody = document.getElementById('discounts-table-body');
  if (!tbody) return;
  if (!AppState.discounts.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:24px; color:var(--text-muted);">No hay descuentos creados aún.</td></tr>`;
    return;
  }
  tbody.innerHTML = AppState.discounts.map((d) => `
    <tr>
      <td><strong>${esc(d.nombre)}</strong></td>
      <td>${d.tipo === 'percent' ? 'Porcentaje (%)' : 'Monto fijo (S/)'}</td>
      <td><strong>${d.tipo === 'percent' ? d.valor + '%' : money(d.valor)}</strong></td>
      <td><span class="badge ${d.activo ? 'badge-success' : 'badge-neutral'}">${d.activo ? 'Activo' : 'Inactivo'}</span></td>
      <td>
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn btn-secondary btn-sm btn-toggle-disc" data-id="${d.id}">${d.activo ? 'Pausar' : 'Activar'}</button>
          <button type="button" class="btn btn-danger-outline btn-sm btn-del-disc" data-id="${d.id}">✕</button>
        </div>
      </td>
    </tr>`).join('');

  tbody.querySelectorAll('.btn-toggle-disc').forEach((b) => {
    b.addEventListener('click', async () => {
      const d = AppState.discounts.find((x) => String(x.id) === b.getAttribute('data-id'));
      if (!d) return;
      d.activo = !d.activo;
      await DataService.posAction({ action: 'save_discount', ...d });
      renderDiscountsTable();
    });
  });

  tbody.querySelectorAll('.btn-del-disc').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = b.getAttribute('data-id');
      if (!confirm('¿Eliminar este descuento?')) return;
      AppState.discounts = AppState.discounts.filter((x) => String(x.id) !== id);
      savePosCache();
      await DataService.posAction({ action: 'delete_discount', id });
      renderDiscountsTable();
      showToast('Descuento eliminado');
    });
  });
}

// =========================================================================
// 15. VISTA CLIENTES / BODEGAS + TARIFAS PERSONALIZADAS + LEAFLET MAP
// =========================================================================
function clearClientForm() {
  document.getElementById('edit-client-id').value = '';
  document.getElementById('c-name').value = '';
  document.getElementById('c-phone').value = '';
  document.getElementById('c-zona').value = '';
  document.getElementById('c-email').value = '';
  document.getElementById('c-address').value = '';
  document.getElementById('c-lat').value = '';
  document.getElementById('c-lng').value = '';
  document.getElementById('client-form-title').textContent = 'Registrar Nuevo Cliente / Bodega';
  document.getElementById('btn-submit-client').textContent = 'Guardar Cliente';
}

function renderClientsTable() {
  const tbody = document.getElementById('clients-table-body');
  if (!tbody) return;
  const q = (document.getElementById('client-search-input')?.value || '').trim().toLowerCase();
  const z = document.getElementById('client-dir-zone-select')?.value || '';

  const filtered = AppState.clients.filter((c) => {
    if (!c) return false;
    if (z && (c.zona || '') !== z) return false;
    if (q) {
      return `${c.nombre || ''} ${c.telefono || ''} ${c.zona || ''}`.toLowerCase().includes(q);
    }
    return true;
  });

  const countLbl = document.getElementById('clients-count-label');
  if (countLbl) countLbl.textContent = filtered.length.toLocaleString();

  // Render primeros 120 para máxima fluidez con 1,496 bodegas
  const slice = filtered.slice(0, 120);
  if (!slice.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:28px; color:var(--text-muted);">No se encontraron clientes.</td></tr>`;
    return;
  }

  tbody.innerHTML = slice.map((c) => {
    const orders = AppState.orders.filter((o) => o.estado_pago !== 'Anulado' && (o.cliente || '').toLowerCase() === (c.nombre || '').toLowerCase());
    const spent = orders.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const hasT = clientHasAnyTariff(c);
    return `
      <tr>
        <td>
          <strong>${esc(c.nombre)}</strong>
          <div style="font-size:11px; color:var(--text-muted);">${esc(c.address || c.email || '')}</div>
        </td>
        <td><span class="badge badge-neutral">${esc(c.zona || '-')}</span></td>
        <td>${esc(c.telefono || '-')}</td>
        <td>${hasT ? '<span class="badge badge-warning">★ Personalizada</span>' : '<span style="font-size:11.5px; color:var(--text-muted);">Base</span>'}</td>
        <td><strong>${orders.length}</strong> · ${money(spent)}</td>
        <td>
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            <button type="button" class="btn btn-warning btn-sm btn-client-prices" data-id="${esc(c.id)}">💰 Tarifas</button>
            <button type="button" class="btn btn-primary btn-sm btn-edit-client" data-id="${esc(c.id)}">Editar</button>
            ${c.id !== 'c1' ? `<button type="button" class="btn btn-danger-outline btn-sm btn-del-client" data-id="${esc(c.id)}">✕</button>` : ''}
          </div>
        </td>
      </tr>`;
  }).join('');

  if (filtered.length > 120) {
    tbody.innerHTML += `<tr><td colspan="6" style="text-align:center; padding:12px; font-size:12px; color:var(--text-secondary);">Mostrando 120 de ${filtered.length} clientes. Usa el buscador o filtro de zona para acotar.</td></tr>`;
  }

  tbody.querySelectorAll('.btn-client-prices').forEach((btn) => {
    btn.addEventListener('click', () => openClientPricesModal(btn.getAttribute('data-id')));
  });

  tbody.querySelectorAll('.btn-edit-client').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = AppState.clients.find((x) => String(x.id) === btn.getAttribute('data-id'));
      if (!c) return;
      document.getElementById('edit-client-id').value = c.id;
      document.getElementById('c-name').value = c.nombre || '';
      document.getElementById('c-phone').value = c.telefono || '';
      document.getElementById('c-zona').value = c.zona || '';
      document.getElementById('c-email').value = c.email || '';
      document.getElementById('c-address').value = c.address || '';
      document.getElementById('c-lat').value = c.lat || '';
      document.getElementById('c-lng').value = c.lng || '';
      document.getElementById('client-form-title').textContent = `Editar: ${c.nombre}`;
      document.getElementById('btn-submit-client').textContent = 'Guardar Cambios';
      if (c.lat && c.lng) showCoordinatesOnMap(c.lat, c.lng);
      document.getElementById('client-form').scrollIntoView({ behavior: 'smooth' });
    });
  });

  tbody.querySelectorAll('.btn-del-client').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const c = AppState.clients.find((x) => String(x.id) === id);
      if (!c || !confirm(`¿Eliminar a "${c.nombre}" del directorio?`)) return;
      AppState.clients = AppState.clients.filter((x) => String(x.id) !== id);
      await DataService.persistStore({ clients: true });
      renderClientsTable();
      populateZoneSelects();
      showToast('Cliente eliminado');
    });
  });
}

function openClientPricesModal(clientId) {
  const client = AppState.clients.find((c) => String(c.id) === String(clientId));
  if (!client) return;
  AppState.pricingClientId = client.id;
  document.getElementById('cp-modal-title').textContent = `Tarifas Especiales · ${client.nombre}`;

  const tbody = document.getElementById('cp-table-body');
  const map = client.precios_especiales || {};
  tbody.innerHTML = AppState.products.map((p) => {
    const sp = map[String(p.id)] || {};
    return `
      <tr data-cp-prod="${esc(p.id)}">
        <td>
          <strong>${esc(p.nombre)}</strong>
          <div style="font-size:11px; color:var(--text-secondary);">Base: Caj ${money(p.precio_cajetilla)} · Cart ${money(p.precio_paquete)} · Caja ${money(p.precio_cajon)}</div>
        </td>
        <td><input type="number" step="0.01" min="0" class="form-control cp-caj" placeholder="${(Number(p.precio_cajetilla) || 0).toFixed(2)}" value="${sp.cajetilla ?? ''}" style="height:36px;"></td>
        <td><input type="number" step="0.01" min="0" class="form-control cp-paq" placeholder="${(Number(p.precio_paquete) || 0).toFixed(2)}" value="${sp.paquete ?? ''}" style="height:36px;"></td>
        <td><input type="number" step="0.01" min="0" class="form-control cp-cj" placeholder="${(Number(p.precio_cajon) || 0).toFixed(2)}" value="${sp.cajon ?? ''}" style="height:36px;"></td>
      </tr>`;
  }).join('');

  openModal('modal-client-prices');
}

async function saveClientPrices() {
  const client = AppState.clients.find((c) => String(c.id) === String(AppState.pricingClientId));
  if (!client) return;

  const newMap = {};
  document.querySelectorAll('#cp-table-body tr[data-cp-prod]').forEach((row) => {
    const pid = row.getAttribute('data-cp-prod');
    const cVal = row.querySelector('.cp-caj').value.trim();
    const pVal = row.querySelector('.cp-paq').value.trim();
    const cjVal = row.querySelector('.cp-cj').value.trim();
    if (cVal !== '' || pVal !== '' || cjVal !== '') {
      newMap[pid] = {
        cajetilla: cVal !== '' ? parseFloat(cVal) : null,
        paquete: pVal !== '' ? parseFloat(pVal) : null,
        cajon: cjVal !== '' ? parseFloat(cjVal) : null,
      };
    }
  });

  client.precios_especiales = newMap;
  await DataService.persistStore({ clients: true });
  closeModal('modal-client-prices');

  if (AppState.selectedClient && String(AppState.selectedClient.id) === String(client.id)) {
    AppState.selectedClient = client;
    updateSelectedClientBanner();
    recalculateCartPricesForClient();
    renderPosGrid();
    renderTicket();
  }
  renderClientsTable();
  showToast(`Tarifas guardadas para ${client.nombre}`);
}

// --- Leaflet Map ---
let clientMap = null;
let clientMarker = null;
function initClientMap() {
  if (clientMap || typeof L === 'undefined') return;
  clientMap = L.map('client-map').setView([-7.06, -76.59], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(clientMap);
  clientMap.on('click', (e) => setMarkerPosition(e.latlng.lat, e.latlng.lng));
}

function setMarkerPosition(lat, lng) {
  initClientMap();
  if (!clientMap) return;
  const ll = L.latLng(lat, lng);
  if (clientMarker) clientMarker.setLatLng(ll);
  else {
    clientMarker = L.marker(ll, { draggable: true }).addTo(clientMap);
    clientMarker.on('dragend', () => {
      const pos = clientMarker.getLatLng();
      document.getElementById('c-lat').value = pos.lat;
      document.getElementById('c-lng').value = pos.lng;
    });
  }
  clientMap.setView(ll, 16);
  document.getElementById('c-lat').value = lat;
  document.getElementById('c-lng').value = lng;
}

function showCoordinatesOnMap(lat, lng) {
  document.getElementById('client-map').style.display = 'block';
  document.getElementById('map-helper-text').style.display = 'block';
  initClientMap();
  setTimeout(() => {
    if (clientMap) clientMap.invalidateSize();
    setMarkerPosition(lat, lng);
  }, 150);
}

// =========================================================================
// 16. VISTA ANALÍTICAS
// =========================================================================
function calculateProductStockValuation(prod, mode = AppState.stockProfitMode || 'actual') {
  const sCaj = parseInt(prod.stock_cajetilla, 10) || 0;
  const sPaq = parseInt(prod.stock_paquete, 10) || 0;
  const sCj = parseInt(prod.stock_cajon, 10) || 0;
  const totalUnits = getProductTotalUnits(prod);
  const r = getProductRates(prod);
  const packMult = r.packMult;
  const boxMult = r.useBoxWrap ? r.boxMult : packMult * 20;
  const packsPerBox = Math.max(1, boxMult / packMult);

  const pCaj = Number(prod.precio_cajetilla) || 0;
  const cCaj = Number(prod.costo_cajetilla) || 0;
  const pPaq = Number(prod.precio_paquete) || 0;
  const cPaq = Number(prod.costo_paquete) || 0;
  const pCj = Number(prod.precio_cajon) || 0;
  const cCj = Number(prod.costo_cajon) || 0;

  // Equivalencias proporcionales si alguna presentación tiene precio/costo en 0
  const effPriceCaj = pCaj > 0 ? pCaj : (pPaq > 0 ? pPaq / packMult : pCj / boxMult);
  const effCostCaj = cCaj > 0 ? cCaj : (cPaq > 0 ? cPaq / packMult : cCj / boxMult);

  const effPricePaq = pPaq > 0 ? pPaq : (pCaj > 0 ? pCaj * packMult : pCj / packsPerBox);
  const effCostPaq = cPaq > 0 ? cPaq : (cCaj > 0 ? cCaj * packMult : cCj / packsPerBox);

  const effPriceCj = pCj > 0 ? pCj : (pPaq > 0 ? pPaq * packsPerBox : pCaj * boxMult);
  const effCostCj = cCj > 0 ? cCj : (cPaq > 0 ? cPaq * packsPerBox : cCaj * boxMult);

  let revenue = 0;
  let cost = 0;

  if (mode === 'cajetilla') {
    revenue = totalUnits * effPriceCaj;
    cost = totalUnits * effCostCaj;
  } else if (mode === 'paquete') {
    revenue = (totalUnits / packMult) * effPricePaq;
    cost = (totalUnits / packMult) * effCostPaq;
  } else if (mode === 'cajon') {
    revenue = (totalUnits / boxMult) * effPriceCj;
    cost = (totalUnits / boxMult) * effCostCj;
  } else {
    revenue = (sCj * effPriceCj) + (sPaq * effPricePaq) + (sCaj * effPriceCaj);
    cost = (sCj * effCostCj) + (sPaq * effCostPaq) + (sCaj * effCostCaj);
  }

  const profit = revenue - cost;
  const roiPct = cost > 0 ? (profit / cost) * 100 : (revenue > 0 ? 100 : 0);
  const missingPrice = totalUnits > 0 && revenue <= 0;
  const missingCost = totalUnits > 0 && revenue > 0 && cost <= 0;

  return {
    totalUnits,
    cost,
    revenue,
    profit,
    roiPct,
    missingPrice,
    missingCost,
  };
}

function renderStockProfitAnalytics() {
  const mode = AppState.stockProfitMode || 'actual';
  const rows = AppState.products.map((prod) => ({
    prod,
    val: calculateProductStockValuation(prod, mode),
  }));

  let totalCost = 0;
  let totalRevenue = 0;
  let totalProfit = 0;

  rows.forEach(({ val }) => {
    totalCost += val.cost;
    totalRevenue += val.revenue;
    totalProfit += val.profit;
  });

  const totalRoi = totalCost > 0 ? (totalProfit / totalCost) * 100 : (totalRevenue > 0 ? 100 : 0);

  const elCost = document.getElementById('kpi-stock-cost');
  const elRev = document.getElementById('kpi-stock-revenue');
  const elProf = document.getElementById('kpi-stock-profit');
  const elRoi = document.getElementById('kpi-stock-roi');

  if (elCost) elCost.textContent = money(totalCost);
  if (elRev) elRev.textContent = money(totalRevenue);
  if (elProf) elProf.textContent = money(totalProfit);
  if (elRoi) elRoi.textContent = `${totalRoi.toFixed(1)}%`;

  const tbody = document.getElementById('stock-profit-table-body');
  if (!tbody) return;

  // Ordenar: primero los que tienen mayor ganancia proyectada, luego los que tienen stock, al final agotados
  const sorted = [...rows].sort((a, b) => {
    if ((b.val.totalUnits > 0) !== (a.val.totalUnits > 0)) {
      return b.val.totalUnits > 0 ? 1 : -1;
    }
    return b.val.profit - a.val.profit || b.val.totalUnits - a.val.totalUnits;
  });

  if (!sorted.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">No hay cigarros registrados en el catálogo.</td></tr>`;
    return;
  }

  let html = sorted.map(({ prod, val }) => {
    const isOut = val.totalUnits <= 0;
    const stockBadgeCls = isOut ? 'badge-neutral' : (val.totalUnits <= 20 ? 'badge-warning' : 'badge-info');

    let profitCell = '';
    let marginCell = '';
    if (isOut) {
      profitCell = `<span style="color:var(--text-muted);">S/ 0.00</span>`;
      marginCell = `<span style="color:var(--text-muted);">-</span>`;
    } else if (val.missingPrice) {
      profitCell = `<span class="badge badge-warning">Sin precio configurado</span>`;
      marginCell = `<button type="button" class="btn btn-secondary btn-sm btn-jump-edit-prod" data-id="${esc(prod.id)}">Configurar</button>`;
    } else {
      const profColor = val.profit >= 0 ? 'var(--success)' : 'var(--danger)';
      profitCell = `<strong style="color:${profColor}; font-size:14px;">${val.profit >= 0 ? '+' : ''}${money(val.profit)}</strong>`;
      marginCell = val.missingCost
        ? `<span class="badge badge-warning" title="Costo en S/ 0.00">Sin costo</span>`
        : `<span class="badge ${val.profit >= 0 ? 'badge-success' : 'badge-danger'}">${val.roiPct.toFixed(1)}%</span>`;
    }

    return `
      <tr style="${isOut ? 'opacity:0.55;' : ''}">
        <td>
          <strong>${esc(prod.nombre)}</strong>
          <div style="font-size:11px; color:var(--text-secondary);">${esc(prod.marca || '')}</div>
        </td>
        <td>
          <span class="badge ${stockBadgeCls}">${esc(formatStockReadable(prod))}</span>
          ${!isOut ? `<div style="font-size:10.5px; color:var(--text-muted); margin-top:2px;">${val.totalUnits.toLocaleString()} cajetillas</div>` : ''}
        </td>
        <td>${money(val.cost)}</td>
        <td><strong>${money(val.revenue)}</strong></td>
        <td>${profitCell}</td>
        <td>${marginCell}</td>
      </tr>`;
  }).join('');

  html += `
    <tr style="background:var(--bg-app); font-weight:800; border-top:2px solid var(--border-strong);">
      <td colspan="2">TOTAL INVENTARIO ACTUAL</td>
      <td>${money(totalCost)}</td>
      <td>${money(totalRevenue)}</td>
      <td style="color:var(--success); font-size:15px;">+${money(totalProfit)}</td>
      <td><span class="badge badge-success">${totalRoi.toFixed(1)}%</span></td>
    </tr>`;

  tbody.innerHTML = html;

  tbody.querySelectorAll('.btn-jump-edit-prod').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-id');
      switchView('items-view');
      setTimeout(() => {
        document.querySelector(`.btn-edit-prod[data-id="${CSS.escape(pid)}"]`)?.click();
      }, 60);
    });
  });
}

function resolveOrderItemUnitCost(it) {
  const savedCost = Number(it?.costo) || 0;
  if (savedCost > 0) return savedCost;
  const prod = AppState.products.find((p) =>
    (it?.id && String(p.id) === String(it.id)) ||
    (p.nombre && it?.nombre && p.nombre.trim().toLowerCase() === String(it.nombre).trim().toLowerCase())
  );
  if (!prod) return 0;
  const r = getProductRates(prod);
  const packMult = r.packMult;
  const boxMult = r.useBoxWrap ? r.boxMult : packMult * 20;
  const packsPerBox = Math.max(1, boxMult / packMult);

  const cCaj = Number(prod.costo_cajetilla) || 0;
  const cPaq = Number(prod.costo_paquete) || 0;
  const cCj = Number(prod.costo_cajon) || 0;

  const p = String(it?.presentacion || 'cajetilla').toLowerCase();
  if (p === 'cajon' || p === 'caja') {
    return cCj > 0 ? cCj : (cPaq > 0 ? cPaq * packsPerBox : cCaj * boxMult);
  }
  if (p === 'paquete' || p === 'carton' || p === 'cartón') {
    return cPaq > 0 ? cPaq : (cCaj > 0 ? cCaj * packMult : cCj / packsPerBox);
  }
  return cCaj > 0 ? cCaj : (cPaq > 0 ? cPaq / packMult : cCj / boxMult);
}

function calculateOrderFinancials(order) {
  const saleTotal = Number(order?.total) || 0;
  let costTotal = 0;
  const itemsBreakdown = (order?.items || []).map((it) => {
    const qty = Number(it.qty) || 0;
    const lineSale = Number(it.subtotal) || ((Number(it.precio) || 0) * qty);
    const unitCost = resolveOrderItemUnitCost(it);
    const lineCost = unitCost * qty;
    const lineProfit = lineSale - lineCost;
    costTotal += lineCost;
    return {
      nombre: it.nombre || 'Producto',
      presLabel: it.presentacion_label || getPresentationLabel(it.presentacion),
      qty,
      lineSale,
      lineCost,
      lineProfit,
    };
  });
  const profitTotal = saleTotal - costTotal;
  return { saleTotal, costTotal, profitTotal, itemsBreakdown };
}

function buildSinglePeriodSummary(pk, granularity, archiveMap) {
  const liveValid = AppState.orders.filter((o) => o.estado_pago !== 'Anulado' && getOrderPeriodKey(o, granularity) === pk);
  let liveGross = 0;
  let liveCost = 0;
  liveValid.forEach((o) => {
    const fin = calculateOrderFinancials(o);
    liveGross += fin.saleTotal;
    liveCost += fin.costTotal;
  });
  const liveCount = liveValid.length;

  const arch = archiveMap.get(pk);
  const useArchive = arch && arch.ordersCount > liveCount;

  const count = useArchive ? arch.ordersCount : liveCount;
  const gross = useArchive ? arch.grossSales : liveGross;
  const cost = useArchive ? arch.totalCost : liveCost;
  const profit = useArchive ? arch.netProfit : (liveGross - liveCost);
  const expenses = (AppState.expenses || [])
    .filter((e) => getExpensePeriodKey(e, granularity) === pk)
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const netRealProfit = profit - expenses;
  const label = formatPeriodLabel(pk, granularity);

  return {
    periodKey: pk,
    periodLabel: label,
    monthKey: pk,
    monthLabel: label,
    isArchived: Boolean(arch),
    savedAt: arch?.savedAt || null,
    count,
    gross,
    cost,
    profit,
    expenses,
    netRealProfit,
    liveValid,
    archive: arch || null,
  };
}

function getExpenseCategoryIcon(cat) {
  const c = String(cat || '').toLowerCase();
  if (c.includes('flete')) return '🚚';
  if (c.includes('viát') || c.includes('viat')) return '🍽️';
  if (c.includes('combust')) return '⛽';
  if (c.includes('peaje') || c.includes('pasaj')) return '🛣️';
  return '📦';
}

function renderAnalyticsExpenses(selectedPeriod, gran) {
  const dateInput = document.getElementById('expense-date');
  if (dateInput) {
    if (gran === 'day' && selectedPeriod && selectedPeriod.startsWith('DAY:')) {
      dateInput.value = selectedPeriod.slice(4);
    } else if (!dateInput.value) {
      dateInput.value = getTodayDateKey();
    }
  }

  const list = selectedPeriod === 'all'
    ? [...(AppState.expenses || [])]
    : (AppState.expenses || []).filter((e) => getExpensePeriodKey(e, gran) === selectedPeriod);

  const totalExp = list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const badge = document.getElementById('analytics-expenses-total-badge');
  if (badge) {
    const labelTxt = selectedPeriod === 'all' ? 'Total gastos' : `Gastos (${formatPeriodLabel(selectedPeriod, gran)})`;
    badge.textContent = `${labelTxt}: ${money(totalExp)}`;
  }

  const container = document.getElementById('analytics-expenses-list');
  if (!container) return;

  if (!list.length) {
    container.innerHTML = `<div style="text-align:center; padding:14px; color:var(--text-muted); font-size:12.5px;">No hay gastos registrados en este periodo.</div>`;
    return;
  }

  container.innerHTML = list.map((e) => {
    const dayLbl = formatPeriodLabel(`DAY:${e.expenseDate}`, 'day');
    return `
      <div class="expense-row">
        <div class="expense-row-left">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="badge badge-danger">${getExpenseCategoryIcon(e.category)} ${esc(e.category)}</span>
            <strong>${esc(e.description || e.category)}</strong>
          </div>
          <div style="font-size:11px; color:var(--text-secondary);">
            📅 ${esc(dayLbl)}${e.createdBy ? ` · ${esc(e.createdBy)}` : ''}
          </div>
        </div>
        <div class="expense-row-right">
          <strong style="color:var(--danger); font-size:13.5px;">-${money(e.amount)}</strong>
          <button type="button" class="btn btn-danger-outline btn-sm btn-del-expense" data-exp-id="${esc(e.id)}" style="height:28px; padding:0 8px;" title="Eliminar gasto">🗑️</button>
        </div>
      </div>`;
  }).join('');

  container.querySelectorAll('.btn-del-expense').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-exp-id');
      if (!confirm('¿Eliminar este gasto?')) return;
      try {
        const res = await DataService.posAction({ action: 'delete_expense', id });
        if (res.offline) {
          AppState.expenses = (AppState.expenses || []).filter((x) => String(x.id) !== String(id));
          savePosCache();
        }
        renderAnalytics();
        showToast('🗑️ Gasto eliminado');
      } catch (err) {
        alert('Error al eliminar gasto: ' + err.message);
      }
    });
  });
}

function computePeriodSummaryList(granularity = 'month') {
  const periods = getAvailablePeriodKeys(granularity);
  const archiveMap = new Map((AppState.monthlyArchives || []).map((a) => [a.monthKey, a]));
  return periods.map((pk) => buildSinglePeriodSummary(pk, granularity, archiveMap));
}

function computeMonthlySummaryList() {
  return computePeriodSummaryList('month');
}

async function renderPeriodDetailTickets(periodList, selectedPeriod, gran) {
  const detailBox = document.getElementById('analytics-period-detail-box');
  const titleEl = document.getElementById('analytics-detail-title');
  const subEl = document.getElementById('analytics-detail-subtitle');
  const listEl = document.getElementById('analytics-detail-tickets-list');
  if (!detailBox || !listEl) return;

  if (!AppState.analyticsShowDetail) {
    detailBox.style.display = 'none';
    return;
  }

  detailBox.style.display = 'block';
  const label = selectedPeriod === 'all'
    ? getGranularityAllLabel(gran)
    : formatPeriodLabel(selectedPeriod, gran);

  if (titleEl) titleEl.textContent = `💰 Ganancia por Venta (Ticket) · ${label}`;

  let ordersToShow = selectedPeriod === 'all'
    ? AppState.orders.filter((o) => o.estado_pago !== 'Anulado')
    : AppState.orders.filter((o) => o.estado_pago !== 'Anulado' && getOrderPeriodKey(o, gran) === selectedPeriod);

  // Si se seleccionó un periodo con respaldo en la nube, traer los tickets archivados para no perder ventas borradas
  if (selectedPeriod !== 'all') {
    const pEntry = periodList.find((p) => p.periodKey === selectedPeriod);
    if (pEntry?.isArchived) {
      let archOrders = AppState.archivedPeriodCache[selectedPeriod];
      if (!archOrders && navigator.onLine) {
        try {
          const res = await postPos({ action: 'get_monthly_archive', monthKey: selectedPeriod });
          if (Array.isArray(res?.archive?.orders)) {
            archOrders = res.archive.orders;
            AppState.archivedPeriodCache[selectedPeriod] = archOrders;
          }
        } catch {}
      }
      if (Array.isArray(archOrders) && archOrders.length) {
        const merged = new Map();
        archOrders.forEach((o) => { if (o?.id && o.estado_pago !== 'Anulado') merged.set(String(o.id), o); });
        ordersToShow.forEach((o) => { if (o?.id) merged.set(String(o.id), o); });
        ordersToShow = Array.from(merged.values());
      }
    }
  }

  let totalSale = 0;
  let totalProfit = 0;
  const enriched = ordersToShow.map((o) => {
    const fin = calculateOrderFinancials(o);
    totalSale += fin.saleTotal;
    totalProfit += fin.profitTotal;
    return { order: o, fin };
  });

  if (subEl) {
    subEl.textContent = `${enriched.length} venta(s) · Vendido: ${money(totalSale)} · Ganancia: +${money(totalProfit)}`;
  }

  if (!enriched.length) {
    listEl.innerHTML = `<div style="padding:16px; text-align:center; color:var(--text-muted); font-size:12.5px;">No hay ventas registradas en este día / periodo.</div>`;
    return;
  }

  listEl.innerHTML = enriched.slice(0, 120).map(({ order: o, fin }) => {
    const itemsHtml = fin.itemsBreakdown.length
      ? fin.itemsBreakdown.map((it) => `
          <div class="ticket-profit-item-line">
            <span class="ticket-profit-item-name">${it.qty}× ${esc(it.nombre)} (${esc(it.presLabel)})</span>
            <span class="ticket-profit-item-nums">${money(it.lineSale)} · <span style="color:${it.lineProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${it.lineProfit >= 0 ? '+' : ''}${money(it.lineProfit)}</span></span>
          </div>`).join('')
      : `<div style="color:var(--text-muted);">Sin detalle de productos</div>`;

    const profSign = fin.profitTotal >= 0 ? '+' : '';
    const profColor = fin.profitTotal >= 0 ? 'var(--success)' : 'var(--danger)';

    return `
      <div class="ticket-profit-card">
        <div class="ticket-profit-head">
          <div style="min-width:0;">
            <div class="ticket-profit-folio">${esc(o.folio || o.id)} · ${esc(o.cliente || 'Cliente General')}</div>
            <div class="ticket-profit-meta">${esc(o.fecha || '')}</div>
          </div>
          <span class="badge badge-neutral">${esc(o.metodo || 'Efectivo')}</span>
        </div>

        <div class="ticket-profit-items">${itemsHtml}</div>

        <div class="ticket-profit-foot">
          <div class="ticket-fin-pill">
            <span>Venta</span>
            <strong>${money(fin.saleTotal)}</strong>
          </div>
          <div class="ticket-fin-pill">
            <span>Costo</span>
            <strong>${money(fin.costTotal)}</strong>
          </div>
          <div class="ticket-fin-pill profit">
            <span>Ganancia Ticket</span>
            <strong style="color:${profColor};">${profSign}${money(fin.profitTotal)}</strong>
          </div>
        </div>
      </div>`;
  }).join('');
}

function renderAnalytics() {
  const gran = AppState.analyticsGranularity || 'day';
  const unitName = getGranularityUnitName(gran);

  // Sincronizar pestañas activas de Día / Semana / Mes / Año
  document.querySelectorAll('#analytics-granularity-tabs .subtab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-gran') === gran);
  });

  populateMonthSelectors();
  renderStockProfitAnalytics();

  const archiveMap = new Map((AppState.monthlyArchives || []).map((a) => [a.monthKey, a]));
  const fullPeriodList = computePeriodSummaryList(gran);
  const selectedPeriod = AppState.analyticsMonthFilter || 'all';

  // Si se eligió un día o periodo específico, mostrar ÚNICAMENTE ese día / periodo
  let visiblePeriods = fullPeriodList;
  let activeSingleEntry = null;
  if (selectedPeriod !== 'all') {
    activeSingleEntry = fullPeriodList.find((p) => p.periodKey === selectedPeriod)
      || buildSinglePeriodSummary(selectedPeriod, gran, archiveMap);
    visiblePeriods = [activeSingleEntry];
  }

  // Textos limpios y cortos para celular en la barra única de 3 acciones
  const viewTopBtn = document.getElementById('btn-view-period-detail');
  if (viewTopBtn) {
    viewTopBtn.textContent = AppState.analyticsShowDetail ? '👁️ Ocultar' : '👁️ Ver';
    viewTopBtn.className = `btn ${AppState.analyticsShowDetail ? 'btn-primary' : 'btn-secondary'}`;
  }
  const saveTopBtn = document.getElementById('btn-save-monthly-archive');
  if (saveTopBtn) {
    saveTopBtn.textContent = '💾 Guardar';
  }
  const excelTopBtn = document.getElementById('btn-export-month-analytics');
  if (excelTopBtn) {
    excelTopBtn.textContent = '📥 Excel';
  }

  const headingEl = document.getElementById('analytics-summary-heading');
  const countEl = document.getElementById('analytics-periods-count');
  if (selectedPeriod !== 'all') {
    if (headingEl) headingEl.textContent = `${unitName} seleccionado`;
    if (countEl) countEl.textContent = 'Toca "← Todos" para ver otros';
  } else {
    if (headingEl) headingEl.textContent = `Ventas por ${unitName} (toca uno para verlo solo)`;
    if (countEl) countEl.textContent = `${visiblePeriods.length} ${visiblePeriods.length === 1 ? 'registro' : 'registros'}`;
  }

  // Renderizar lista limpia (sin repetir 3 botones en cada fila; al tocar un día/periodo se filtra SOLO ese y abre sus tickets)
  const listContainer = document.getElementById('analytics-periods-list');
  if (listContainer) {
    if (!visiblePeriods.length) {
      listContainer.innerHTML = `<div style="text-align:center; padding:18px; color:var(--text-muted); background:var(--bg-app); border-radius:10px; font-size:13px;">Aún no hay ventas registradas.</div>`;
    } else {
      listContainer.innerHTML = visiblePeriods.map((p) => {
        const isSel = selectedPeriod === p.periodKey;
        const netVal = p.netRealProfit ?? (p.profit - (p.expenses || 0));
        const netSign = netVal >= 0 ? '+' : '';
        const netColor = netVal >= 0 ? 'var(--success)' : 'var(--danger)';
        return `
          <div class="analytics-period-row ${isSel ? 'selected' : ''}" data-select-pk="${esc(p.periodKey)}">
            <div class="period-row-left">
              <div class="period-row-title">
                <span>${esc(p.periodLabel)}</span>
                ${p.isArchived ? `<span class="badge badge-success" title="Guardado en la nube">☁️</span>` : ''}
              </div>
              <div class="period-row-sub">
                ${p.count > 0 ? `${p.count} ${p.count === 1 ? 'ticket' : 'tickets'}` : 'Sin ventas'}${p.expenses > 0 ? ` · <span style="color:var(--danger); font-weight:700;">Gastos -${money(p.expenses)}</span>` : ''}
              </div>
            </div>

            <div class="period-row-right">
              <div class="period-row-amounts">
                <span class="period-row-sale">${money(p.gross)}</span>
                <span class="period-row-profit" style="color:${netColor};">Neto ${netSign}${money(netVal)}</span>
              </div>
              <span class="period-row-chevron">${isSel && AppState.analyticsShowDetail ? '✓' : 'Ver ›'}</span>
            </div>
          </div>`;
      }).join('');

      listContainer.querySelectorAll('.analytics-period-row[data-select-pk]').forEach((row) => {
        row.addEventListener('click', () => {
          const pk = row.getAttribute('data-select-pk');
          if (AppState.analyticsMonthFilter === pk) {
            AppState.analyticsShowDetail = !AppState.analyticsShowDetail;
          } else {
            AppState.analyticsMonthFilter = pk;
            AppState.analyticsShowDetail = true;
          }
          renderAnalytics();
        });
      });
    }
  }

  // Renderizar detalle de Ganancia por Venta (Ticket) y Gastos del periodo
  renderPeriodDetailTickets(visiblePeriods, selectedPeriod, gran);
  renderAnalyticsExpenses(selectedPeriod, gran);

  // Calcular KPIs del día/periodo seleccionado (o acumulado total)
  let count = 0;
  let gross = 0;
  let profit = 0;
  let expensesTotal = 0;
  let ordersForCharts = [];
  let archivePaymentBreakdown = null;

  const lblSales = document.getElementById('lbl-kpi-sales');
  if (selectedPeriod === 'all') {
    if (lblSales) lblSales.textContent = 'Ventas Totales';
    fullPeriodList.forEach((p) => {
      count += p.count;
      gross += p.gross;
      profit += p.profit;
      expensesTotal += (p.expenses || 0);
    });
    ordersForCharts = AppState.orders.filter((o) => o.estado_pago !== 'Anulado');
  } else {
    if (lblSales) lblSales.textContent = formatPeriodLabel(selectedPeriod, gran);
    if (activeSingleEntry) {
      count = activeSingleEntry.count;
      gross = activeSingleEntry.gross;
      profit = activeSingleEntry.profit;
      expensesTotal = activeSingleEntry.expenses || 0;
      ordersForCharts = activeSingleEntry.liveValid;
      if (!ordersForCharts.length && activeSingleEntry.archive?.paymentBreakdown) {
        archivePaymentBreakdown = activeSingleEntry.archive.paymentBreakdown;
      }
    }
  }

  const avg = count > 0 ? gross / count : 0;
  const netReal = profit - expensesTotal;

  document.getElementById('kpi-gross-sales').textContent = money(gross);
  document.getElementById('kpi-ticket-count').textContent = count;
  document.getElementById('kpi-average-ticket').textContent = money(avg);
  document.getElementById('kpi-profit-margin').textContent = money(profit);
  const elExp = document.getElementById('kpi-expenses-total');
  if (elExp) elExp.textContent = `-${money(expensesTotal)}`;
  const elNet = document.getElementById('kpi-net-profit-real');
  if (elNet) {
    elNet.textContent = money(netReal);
    elNet.style.color = netReal >= 0 ? 'var(--success)' : 'var(--danger)';
  }

  const methods = { Efectivo: 0, 'Yape / Plin': 0, Transferencia: 0, Tarjeta: 0 };
  if (archivePaymentBreakdown) {
    Object.keys(methods).forEach((k) => {
      methods[k] = Number(archivePaymentBreakdown[k]) || 0;
    });
  } else {
    ordersForCharts.forEach((o) => {
      const m = String(o.metodo || 'Efectivo');
      if (m.toLowerCase().includes('yape') || m.toLowerCase().includes('plin')) methods['Yape / Plin'] += Number(o.total) || 0;
      else if (methods[m] !== undefined) methods[m] += Number(o.total) || 0;
    });
  }

  const maxM = Math.max(...Object.values(methods), 1);
  document.getElementById('payment-methods-analytics').innerHTML = Object.entries(methods).map(([k, v]) => `
    <div class="prog-item">
      <div class="prog-head"><span>${esc(k)}</span><span>${money(v)}</span></div>
      <div class="prog-track"><div class="prog-fill" style="width:${(v / maxM) * 100}%"></div></div>
    </div>`).join('');

  const topMap = {};
  ordersForCharts.forEach((o) => {
    (o.items || []).forEach((it) => {
      const key = `${it.nombre}__${it.presentacion}`;
      if (!topMap[key]) topMap[key] = { nombre: it.nombre, pres: it.presentacion, qty: 0, total: 0 };
      topMap[key].qty += Number(it.qty) || 0;
      topMap[key].total += Number(it.subtotal) || 0;
    });
  });

  const top = Object.values(topMap).sort((a, b) => b.total - a.total).slice(0, 7);
  document.getElementById('top-products-analytics').innerHTML = top.length
    ? top.map((t) => `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-radius:8px; background:var(--bg-app);">
        <div><strong>${esc(t.nombre)}</strong><div style="font-size:11.5px; color:var(--text-secondary);">${esc(getPresentationLabel(t.pres))}</div></div>
        <div style="text-align:right;"><span class="badge badge-info">${t.qty} uds</span><div style="font-weight:800; font-size:12.5px; margin-top:2px;">${money(t.total)}</div></div>
      </div>`).join('')
    : `<div style="color:var(--text-muted); padding:16px; text-align:center;">Sin artículos vendidos en este periodo.</div>`;
}

// =========================================================================
// 17. VISTA CONFIGURACIÓN
// =========================================================================
function renderSettingsForm() {
  const s = AppState.settings || DEFAULT_SETTINGS;
  const is58 = s.printerWidth === '58mm';
  document.querySelector('input[name="printer-width"][value="58mm"]').checked = is58;
  document.querySelector('input[name="printer-width"][value="80mm"]').checked = !is58;
  document.getElementById('opt-58mm').classList.toggle('active', is58);
  document.getElementById('opt-80mm').classList.toggle('active', !is58);
  document.getElementById('set-business-name').value = s.businessName || 'DAA LOGISTICS';
  document.getElementById('set-business-sub').value = s.businessSubtitle || '';
  document.getElementById('set-receipt-footer').value = s.receiptFooter || '';
  document.getElementById('set-auto-print').checked = Boolean(s.autoPrint);
  updateConnectionBadge();
}

// =========================================================================
// 18. EXPORTACIONES EN LIBRO DE EXCEL (.XLSX) E IMPORTACIÓN
// =========================================================================
function xlMoney(val) {
  return { v: Number((Number(val) || 0).toFixed(2)), t: 'n', z: '#,##0.00' };
}

function xlInt(val) {
  return { v: Math.round(Number(val) || 0), t: 'n', z: '#,##0' };
}

function xlPct(pctVal) {
  return { v: Number(((Number(pctVal) || 0) / 100).toFixed(4)), t: 'n', z: '0.0%' };
}

function sanitizeSheetName(rawName, usedSet) {
  let clean = String(rawName || 'Hoja')
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) clean = 'Hoja';
  let candidate = clean.slice(0, 31);
  let suffix = 2;
  while (usedSet.has(candidate.toLowerCase())) {
    const tag = ` (${suffix++})`;
    candidate = clean.slice(0, 31 - tag.length) + tag;
  }
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

function autoFitSheetColumns(aoa) {
  const maxLens = [];
  (aoa || []).forEach((row) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, cIdx) => {
      let txt = '';
      if (cell && typeof cell === 'object' && 'v' in cell) {
        txt = typeof cell.v === 'number' ? cell.v.toFixed(2) : String(cell.v ?? '');
      } else if (cell !== null && cell !== undefined) {
        txt = String(cell);
      }
      const len = txt.length;
      if (!maxLens[cIdx] || len > maxLens[cIdx]) {
        maxLens[cIdx] = len;
      }
    });
  });
  return maxLens.map((len) => ({ wch: Math.min(44, Math.max(11, (len || 10) + 3)) }));
}

function ensureXlsxLoaded() {
  if (typeof window !== 'undefined' && window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/xlsx.mini.min.js';
    s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('XLSX no disponible')));
    s.onerror = () => reject(new Error('No se pudo cargar el motor de Excel'));
    document.head.appendChild(s);
  });
}

async function downloadExcelWorkbook(filename, sheets) {
  try {
    const XLSX = await ensureXlsxLoaded();
    const wb = XLSX.utils.book_new();
    const usedNames = new Set();

    (sheets || []).forEach((sh) => {
      const rows = Array.isArray(sh?.rows) && sh.rows.length ? sh.rows : [['Sin datos']];
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = autoFitSheetColumns(rows);
      const sheetName = sanitizeSheetName(sh?.name || 'Datos', usedNames);
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });

    const cleanBase = String(filename || 'Reporte_DaLogistics')
      .replace(/\.(csv|xlsx|xls)$/i, '')
      .replace(/[<>:"/\\|?*]+/g, '_');
    const finalName = `${cleanBase}.xlsx`;

    const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([arrayBuf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = finalName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast(`📗 Libro de Excel descargado: ${finalName}`);
  } catch (err) {
    console.error('Error generando Libro de Excel:', err);
    showToast('Error al generar el Libro de Excel');
  }
}

function buildOrdersWorkbookSheets(ordersList, titleBanner, includePeriodCol = null) {
  const valid = (ordersList || []).filter((o) => o.estado_pago !== 'Anulado');
  let sumSale = 0;
  let sumCost = 0;
  let sumProfit = 0;

  const ticketRows = [
    [titleBanner],
    ['Generado:', new Date().toLocaleString('es-PE')],
    [],
  ];

  const ticketHeader = includePeriodCol
    ? [includePeriodCol.label, 'Folio', 'Fecha y Hora', 'Cliente / Bodega', 'Teléfono', 'Operación', 'Método de Pago', 'Estado', 'Resumen Productos', 'Venta Total (S/)', 'Costo Total (S/)', 'Ganancia Ticket (S/)']
    : ['Folio', 'Fecha y Hora', 'Cliente / Bodega', 'Teléfono', 'Operación', 'Método de Pago', 'Estado', 'Resumen Productos', 'Venta Total (S/)', 'Costo Total (S/)', 'Ganancia Ticket (S/)'];
  ticketRows.push(ticketHeader);

  const detailHeader = includePeriodCol
    ? [includePeriodCol.label, 'Folio', 'Fecha y Hora', 'Cliente / Bodega', 'Método de Pago', 'Estado', 'Producto', 'Presentación', 'Cantidad', 'Precio Unit. (S/)', 'Subtotal Venta (S/)', 'Costo Ítem (S/)', 'Ganancia Ítem (S/)', 'Total Ticket (S/)', 'Ganancia Ticket (S/)']
    : ['Folio', 'Fecha y Hora', 'Cliente / Bodega', 'Método de Pago', 'Estado', 'Producto', 'Presentación', 'Cantidad', 'Precio Unit. (S/)', 'Subtotal Venta (S/)', 'Costo Ítem (S/)', 'Ganancia Ítem (S/)', 'Total Ticket (S/)', 'Ganancia Ticket (S/)'];
  const detailRows = [detailHeader];

  (ordersList || []).forEach((o) => {
    const isVoid = o.estado_pago === 'Anulado';
    const fin = calculateOrderFinancials(o);
    if (!isVoid) {
      sumSale += fin.saleTotal;
      sumCost += fin.costTotal;
      sumProfit += fin.profitTotal;
    }

    const itemsTxt = fin.itemsBreakdown.map((it) => `${it.qty}x ${it.nombre} (${it.presLabel})`).join(', ');
    const pColVal = includePeriodCol ? includePeriodCol.getVal(o) : null;

    const tRow = [
      o.folio || o.id,
      o.fecha || '',
      o.cliente || 'Cliente General',
      o.telefono || '-',
      o.tipo_operacion || 'Venta Directa',
      o.metodo || 'Efectivo',
      o.estado_pago || 'Pagado',
      itemsTxt || '-',
      xlMoney(fin.saleTotal),
      xlMoney(fin.costTotal),
      xlMoney(isVoid ? 0 : fin.profitTotal),
    ];
    if (includePeriodCol) tRow.unshift(pColVal);
    ticketRows.push(tRow);

    if (fin.itemsBreakdown.length) {
      fin.itemsBreakdown.forEach((it, idx) => {
        const rawIt = (o.items || [])[idx] || {};
        const dRow = [
          o.folio || o.id,
          o.fecha || '',
          o.cliente || 'Cliente General',
          o.metodo || 'Efectivo',
          o.estado_pago || 'Pagado',
          it.nombre,
          it.presLabel,
          xlInt(it.qty),
          xlMoney(rawIt.precio || 0),
          xlMoney(it.lineSale),
          xlMoney(it.lineCost),
          xlMoney(isVoid ? 0 : it.lineProfit),
          xlMoney(fin.saleTotal),
          xlMoney(isVoid ? 0 : fin.profitTotal),
        ];
        if (includePeriodCol) dRow.unshift(pColVal);
        detailRows.push(dRow);
      });
    }
  });

  ticketRows.push([]);
  const totalLabelRow = includePeriodCol
    ? ['TOTAL VÁLIDOS', `${valid.length} ticket(s)`, '', '', '', '', '', '', '', xlMoney(sumSale), xlMoney(sumCost), xlMoney(sumProfit)]
    : ['TOTAL VÁLIDOS', `${valid.length} ticket(s)`, '', '', '', '', '', '', xlMoney(sumSale), xlMoney(sumCost), xlMoney(sumProfit)];
  ticketRows.push(totalLabelRow);

  return [
    { name: 'Ganancia por Ticket', rows: ticketRows },
    { name: 'Detalle Productos', rows: detailRows },
  ];
}

async function exportPeriodOrdersCsv(periodKey, granularity = null) {
  const activeGran = granularity || AppState.analyticsGranularity || 'month';
  if (!periodKey || periodKey === 'all') {
    if (AppState.currentView === 'analytics-view') {
      const unitName = getGranularityUnitName(activeGran);
      const periodList = computePeriodSummaryList(activeGran);
      let totTickets = 0;
      let totGross = 0;
      let totCost = 0;
      let totProfit = 0;
      let totExp = 0;
      let totNet = 0;

      const summaryRows = [
        [`REPORTE DE VENTAS Y GASTOS POR ${unitName.toUpperCase()} — DAA LOGISTICS`],
        ['Generado:', new Date().toLocaleString('es-PE')],
        [],
        [unitName, 'Respaldo Nube', 'Tickets Vendidos', 'Total Vendido (S/)', 'Costo Total (S/)', 'Ganancia Ventas (S/)', 'Gastos Día (S/)', 'Ganancia Neta Real (S/)'],
      ];

      periodList.forEach((p) => {
        const exp = p.expenses || 0;
        const net = p.profit - exp;
        totTickets += p.count;
        totGross += p.gross;
        totCost += p.cost;
        totProfit += p.profit;
        totExp += exp;
        totNet += net;
        summaryRows.push([
          p.periodLabel,
          p.isArchived ? 'Guardado en Nube' : 'Sin guardar',
          xlInt(p.count),
          xlMoney(p.gross),
          xlMoney(p.cost),
          xlMoney(p.profit),
          xlMoney(exp),
          xlMoney(net),
        ]);
      });

      summaryRows.push([]);
      summaryRows.push(['TOTAL ACUMULADO', '', xlInt(totTickets), xlMoney(totGross), xlMoney(totCost), xlMoney(totProfit), xlMoney(totExp), xlMoney(totNet)]);

      const expRows = [
        ['GASTOS DIARIOS (FLETE, VIÁTICOS Y OTROS) — DAA LOGISTICS'],
        [],
        ['Fecha', 'Tipo de Gasto', 'Detalle / Motivo', 'Registrado Por', 'Monto (S/)'],
        ...(AppState.expenses || []).map((e) => [e.expenseDate || '', e.category || 'Viáticos', e.description || '-', e.createdBy || '', xlMoney(e.amount)]),
        [],
        ['TOTAL GASTOS', '', '', '', xlMoney(totExp)],
      ];

      const orderSheets = buildOrdersWorkbookSheets(
        AppState.orders,
        `HISTORIAL DE TICKETS AGRUPADOS POR ${unitName.toUpperCase()} — DAA LOGISTICS`,
        {
          label: unitName,
          getVal: (o) => formatPeriodLabel(getOrderPeriodKey(o, activeGran), activeGran),
        }
      );

      await downloadExcelWorkbook(
        `Ventas_Por_${unitName}_DaaLogistics_${getTodayDateKey()}`,
        [{ name: `Resumen por ${unitName}`, rows: summaryRows }, ...orderSheets, { name: 'Gastos Flete y Viaticos', rows: expRows }]
      );
      return;
    }
    await exportAllOrdersCsv();
    return;
  }

  const pkGran = inferGranularityFromKey(periodKey, activeGran);
  let list = AppState.orders.filter((o) => getOrderPeriodKey(o, pkGran) === periodKey);

  // Si hay archivo guardado en la nube para este periodo, combinarlo para incluir pedidos que ya hayan sido borrados del listado activo
  const hasArch = (AppState.monthlyArchives || []).some((a) => a.monthKey === periodKey);
  if (hasArch && navigator.onLine) {
    try {
      const res = await postPos({ action: 'get_monthly_archive', monthKey: periodKey });
      if (Array.isArray(res?.archive?.orders)) {
        const map = new Map();
        res.archive.orders.forEach((o) => { if (o?.id) map.set(String(o.id), o); });
        list.forEach((o) => { if (o?.id) map.set(String(o.id), o); });
        list = Array.from(map.values());
      }
    } catch {}
  }

  const periodExpenses = (AppState.expenses || []).filter((e) => getExpensePeriodKey(e, pkGran) === periodKey);
  const label = formatPeriodLabel(periodKey, pkGran);
  if (!list.length && !periodExpenses.length) {
    showToast(`No hay ventas ni gastos registrados en ${label}`);
    return;
  }

  const sheets = buildOrdersWorkbookSheets(
    list,
    `VENTAS Y GANANCIA POR TICKET — ${label.toUpperCase()}`
  );
  if (periodExpenses.length) {
    const sumExp = periodExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    sheets.push({
      name: 'Gastos del Periodo',
      rows: [
        [`GASTOS (FLETE, VIÁTICOS Y OTROS) — ${label.toUpperCase()}`],
        [],
        ['Fecha', 'Tipo de Gasto', 'Detalle / Motivo', 'Registrado Por', 'Monto (S/)'],
        ...periodExpenses.map((e) => [e.expenseDate || '', e.category || 'Viáticos', e.description || '-', e.createdBy || '', xlMoney(e.amount)]),
        [],
        ['TOTAL GASTOS', '', '', '', xlMoney(sumExp)],
      ],
    });
  }
  const safeLabel = label.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]+/g, '_').replace(/^_|_$/g, '');
  await downloadExcelWorkbook(`Historial_Ventas_${safeLabel}`, sheets);
}

async function exportMonthOrdersCsv(monthKey) {
  return exportPeriodOrdersCsv(monthKey, 'month');
}

async function exportAllOrdersCsv() {
  const monthFilter = AppState.currentView === 'receipts-view' ? (AppState.receiptsMonthFilter || 'all') : 'all';
  if (monthFilter !== 'all') {
    await exportMonthOrdersCsv(monthFilter);
    return;
  }
  if (!AppState.orders.length) {
    showToast('No hay pedidos para exportar');
    return;
  }
  const sheets = buildOrdersWorkbookSheets(
    AppState.orders,
    'HISTORIAL COMPLETO DE VENTAS — DAA LOGISTICS',
    {
      label: 'Mes',
      getVal: (o) => formatMonthLabel(getOrderMonthKey(o)),
    }
  );
  await downloadExcelWorkbook(`Historial_Ventas_DaaLogistics_${getTodayDateKey()}`, sheets);
}

async function exportSingleOrderCsv(order) {
  if (!order) return;
  const fin = calculateOrderFinancials(order);
  const rows = [
    ['COMPROBANTE / PEDIDO — DAA LOGISTICS'],
    ['Folio:', order.folio || order.id, 'Fecha:', order.fecha || ''],
    ['Cliente:', order.cliente || 'Cliente General', 'Teléfono:', order.telefono || '-'],
    ['Operación:', order.tipo_operacion || 'Venta Directa', 'Método Pago:', order.metodo || 'Efectivo'],
    ['Estado:', order.estado_pago || 'Pagado', 'Vendedor:', order.vendedor || 'BILO'],
    [],
    ['Producto', 'Presentación', 'Cantidad', 'Precio Unit. (S/)', 'Subtotal Venta (S/)', 'Costo Ítem (S/)', 'Ganancia Ítem (S/)'],
  ];

  fin.itemsBreakdown.forEach((it, idx) => {
    const rawIt = (order.items || [])[idx] || {};
    rows.push([
      it.nombre,
      it.presLabel,
      xlInt(it.qty),
      xlMoney(rawIt.precio || 0),
      xlMoney(it.lineSale),
      xlMoney(it.lineCost),
      xlMoney(it.lineProfit),
    ]);
  });

  rows.push([]);
  if (Number(order.descuento) > 0) {
    rows.push(['', '', '', 'Descuento:', xlMoney(-Math.abs(Number(order.descuento) || 0))]);
  }
  if (Number(order.flete) > 0) {
    rows.push(['', '', '', 'Flete:', xlMoney(order.flete)]);
  }
  rows.push(['', '', '', 'TOTAL VENTA (S/):', xlMoney(fin.saleTotal), xlMoney(fin.costTotal), xlMoney(fin.profitTotal)]);

  await downloadExcelWorkbook(`Pedido_${order.folio || order.id}`, [
    { name: `Pedido ${order.folio || ''}`.trim(), rows },
  ]);
}

async function exportProviderOrderCsv() {
  const lowRows = [
    ['HOJA DE PEDIDO A PROVEEDORES (BAJO STOCK / AGOTADOS) — DAA LOGISTICS'],
    ['Fecha:', new Date().toLocaleString('es-PE')],
    [],
    ['Producto', 'Tipo', 'Marca', 'Categoría', 'Stock Disponible', 'Unidades Base', 'Costo Caja / Cartón (S/)', 'Estado'],
  ];
  const allRows = [
    ['INVENTARIO COMPLETO DE STOCK — DAA LOGISTICS'],
    ['Producto', 'Tipo', 'Marca', 'Categoría', 'Stock Disponible', 'Unidades Base', 'Costo Caja / Cartón (S/)', 'Estado'],
  ];

  let lowCount = 0;
  const sorted = [...AppState.products].sort((a, b) => getProductTotalUnits(a) - getProductTotalUnits(b));
  sorted.forEach((p) => {
    const u = getProductTotalUnits(p);
    const tipo = inferProductType(p).toUpperCase();
    const status = u <= 0 ? 'AGOTADO' : (u <= 20 ? 'BAJO STOCK' : 'OK');
    const row = [
      p.nombre,
      tipo,
      p.marca || 'General',
      inferCategory(p),
      formatStockReadable(p),
      xlInt(u),
      xlMoney(p.costo_paquete || p.costo_cajetilla || 0),
      status,
    ];
    allRows.push(row);
    if (u <= 20) {
      lowRows.push(row);
      lowCount++;
    }
  });

  if (lowCount === 0) {
    lowRows.push(['Todos los productos tienen buen nivel de stock (> 20 unidades base).']);
  }

  await downloadExcelWorkbook(`Pedido_Proveedores_${getTodayDateKey()}`, [
    { name: 'Pedir a Proveedores', rows: lowRows },
    { name: 'Todo el Stock', rows: allRows },
  ]);
}

async function exportCatalogExcel() {
  if (!AppState.products.length) {
    showToast('No hay productos en el catálogo');
    return;
  }
  const rows = [
    ['CATÁLOGO E INVENTARIO DE PRODUCTOS — DAA LOGISTICS'],
    ['Exportado:', new Date().toLocaleString('es-PE')],
    [],
    [
      'Producto', 'Tipo', 'Marca', 'Categoría', 'Código Barras', 'Stock Actual',
      'Precio Unidad/Caj. (S/)', 'Costo Unidad/Caj. (S/)', 'Stock Unidad/Caj.',
      'Precio Caja/Cartón (S/)', 'Costo Caja/Cartón (S/)', 'Stock Caja/Cartón',
      'Precio Cajón (S/)', 'Costo Cajón (S/)', 'Stock Cajón',
    ],
  ];

  AppState.products.forEach((p) => {
    rows.push([
      p.nombre,
      inferProductType(p).toUpperCase(),
      p.marca || 'General',
      inferCategory(p),
      p.codigo_barras || '',
      formatStockReadable(p),
      xlMoney(p.precio_cajetilla),
      xlMoney(p.costo_cajetilla),
      xlInt(p.stock_cajetilla),
      xlMoney(p.precio_paquete),
      xlMoney(p.costo_paquete),
      xlInt(p.stock_paquete),
      xlMoney(p.precio_cajon),
      xlMoney(p.costo_cajon),
      xlInt(p.stock_cajon),
    ]);
  });

  await downloadExcelWorkbook(`Catalogo_Productos_DaaLogistics_${getTodayDateKey()}`, [
    { name: 'Catálogo Productos', rows },
  ]);
}

async function exportShiftsExcel() {
  const allShifts = [];
  if (AppState.activeShift) allShifts.push(AppState.activeShift);
  if (Array.isArray(AppState.shiftHistory)) allShifts.push(...AppState.shiftHistory);

  if (!allShifts.length) {
    showToast('No hay turnos registrados para exportar');
    return;
  }

  const rows = [
    ['HISTORIAL DE TURNOS Y ARQUEOS DE CAJA — DAA LOGISTICS'],
    ['Exportado:', new Date().toLocaleString('es-PE')],
    [],
    [
      'ID Turno', 'Estado', 'Responsable', 'Apertura', 'Cierre',
      'Fondo Inicial (S/)', 'Ventas Efectivo (S/)', 'Yape / Plin (S/)',
      'Transferencia (S/)', 'Tarjeta (S/)', 'Ingresos Extra (S/)',
      'Salidas / Gastos (S/)', 'Efectivo Esperado (S/)', 'Efectivo Contado (S/)',
      'Diferencia (S/)', 'Notas',
    ],
  ];

  allShifts.forEach((sh) => {
    rows.push([
      String(sh.id || ''),
      sh.status === 'open' ? 'ABIERTO' : 'CERRADO',
      sh.userName || 'BILO',
      sh.openedAt ? new Date(sh.openedAt).toLocaleString('es-PE') : '',
      sh.closedAt ? new Date(sh.closedAt).toLocaleString('es-PE') : '-',
      xlMoney(sh.openingCash),
      xlMoney(sh.salesCash),
      xlMoney(sh.salesYapePlin),
      xlMoney(sh.salesTransfer),
      xlMoney(sh.salesCard),
      xlMoney(sh.cashIn),
      xlMoney(sh.cashOut),
      xlMoney(sh.expectedCash),
      sh.status === 'open' ? '-' : xlMoney(sh.actualCash),
      sh.status === 'open' ? '-' : xlMoney(sh.difference),
      sh.notes || '',
    ]);
  });

  await downloadExcelWorkbook(`Turnos_Caja_DaaLogistics_${getTodayDateKey()}`, [
    { name: 'Turnos y Arqueos', rows },
  ]);
}

async function exportClientsCsv() {
  if (!AppState.clients.length) {
    showToast('No hay clientes registrados');
    return;
  }
  const clientRows = [
    ['Nombre', 'Teléfono', 'Zona', 'Correo', 'Dirección'],
  ];
  const specialRows = [
    ['Cliente / Bodega', 'Zona', 'Producto', 'Precio Especial Unidad/Caj. (S/)', 'Precio Especial Caja/Cartón (S/)', 'Precio Especial Cajón (S/)'],
  ];

  AppState.clients.forEach((c) => {
    clientRows.push([
      c.nombre || '',
      c.telefono || '-',
      c.zona || 'GENERAL',
      c.email || '',
      c.address || '',
    ]);
    const spMap = c.precios_especiales || {};
    Object.entries(spMap).forEach(([pid, prices]) => {
      if (!prices) return;
      const prod = AppState.products.find((p) => String(p.id) === String(pid));
      specialRows.push([
        c.nombre || '',
        c.zona || 'GENERAL',
        prod ? prod.nombre : `ID ${pid}`,
        prices.cajetilla != null ? xlMoney(prices.cajetilla) : '-',
        prices.paquete != null ? xlMoney(prices.paquete) : '-',
        prices.cajon != null ? xlMoney(prices.cajon) : '-',
      ]);
    });
  });

  const sheets = [{ name: 'Directorio Clientes', rows: clientRows }];
  if (specialRows.length > 1) {
    sheets.push({ name: 'Tarifas Especiales', rows: specialRows });
  }
  await downloadExcelWorkbook(`Clientes_DaaLogistics_${getTodayDateKey()}`, sheets);
}

async function exportAnalyticsCsv() {
  const valid = AppState.orders.filter((o) => o.estado_pago !== 'Anulado');
  let gross = 0;
  let soldCost = 0;
  valid.forEach((o) => {
    const fin = calculateOrderFinancials(o);
    gross += fin.saleTotal;
    soldCost += fin.costTotal;
  });

  const mode = AppState.stockProfitMode || 'actual';
  let totStockCost = 0;
  let totStockRev = 0;
  let totStockProf = 0;

  const stockTableRows = [];
  AppState.products.forEach((p) => {
    const v = calculateProductStockValuation(p, mode);
    totStockCost += v.cost;
    totStockRev += v.revenue;
    totStockProf += v.profit;
    stockTableRows.push([
      p.nombre,
      inferProductType(p).toUpperCase(),
      p.marca || 'General',
      formatStockReadable(p),
      xlInt(v.totalUnits),
      xlMoney(v.cost),
      xlMoney(v.revenue),
      xlMoney(v.profit),
      xlPct(v.roiPct),
    ]);
  });

  const totalRoi = totStockCost > 0 ? (totStockProf / totStockCost) * 100 : 0;

  const stockSheetRows = [
    ['GANANCIA PROYECTADA CON TU STOCK ACTUAL — DAA LOGISTICS'],
    ['Generado:', new Date().toLocaleString('es-PE'), 'Modo Valuación:', mode.toUpperCase()],
    [],
    ['Capital Invertido (Costo Stock S/)', 'Venta Total Estimada (S/)', 'Ganancia Neta con tu Stock (S/)', 'Rentabilidad sobre Costo'],
    [xlMoney(totStockCost), xlMoney(totStockRev), xlMoney(totStockProf), xlPct(totalRoi)],
    [],
    ['Producto', 'Tipo', 'Marca', 'Stock Disponible', 'Unidades Base', 'Costo Total (S/)', 'Venta Estimada (S/)', 'Ganancia Neta (S/)', 'Rentabilidad (%)'],
    ...stockTableRows,
    [],
    ['TOTAL INVENTARIO ACTUAL', '', '', '', '', xlMoney(totStockCost), xlMoney(totStockRev), xlMoney(totStockProf), xlPct(totalRoi)],
  ];

  const buildPeriodSheet = (granKey, sheetTitle) => {
    const uName = getGranularityUnitName(granKey);
    const list = computePeriodSummaryList(granKey);
    let tCount = 0;
    let tGross = 0;
    let tCost = 0;
    let tProf = 0;
    let tExp = 0;
    let tNet = 0;
    const rows = [
      [`RESUMEN DE VENTAS Y GASTOS POR ${uName.toUpperCase()} — DAA LOGISTICS`],
      [],
      [uName, 'Respaldo Nube', 'Tickets Vendidos', 'Total Vendido (S/)', 'Costo Total (S/)', 'Ganancia Ventas (S/)', 'Gastos Día (S/)', 'Ganancia Neta Real (S/)'],
    ];
    list.forEach((p) => {
      const exp = p.expenses || 0;
      const net = p.profit - exp;
      tCount += p.count;
      tGross += p.gross;
      tCost += p.cost;
      tProf += p.profit;
      tExp += exp;
      tNet += net;
      rows.push([
        p.periodLabel,
        p.isArchived ? 'Guardado en Nube' : 'Sin guardar',
        xlInt(p.count),
        xlMoney(p.gross),
        xlMoney(p.cost),
        xlMoney(p.profit),
        xlMoney(exp),
        xlMoney(net),
      ]);
    });
    rows.push([]);
    rows.push(['TOTAL ACUMULADO', '', xlInt(tCount), xlMoney(tGross), xlMoney(tCost), xlMoney(tProf), xlMoney(tExp), xlMoney(tNet)]);
    return { name: sheetTitle, rows };
  };

  const expRows = [
    ['GASTOS DIARIOS (FLETE, VIÁTICOS, COMBUSTIBLE) — DAA LOGISTICS'],
    [],
    ['Fecha', 'Tipo de Gasto', 'Detalle / Motivo', 'Registrado Por', 'Monto (S/)'],
  ];
  let sumAllExp = 0;
  (AppState.expenses || []).forEach((e) => {
    sumAllExp += Number(e.amount) || 0;
    expRows.push([
      e.expenseDate || '',
      e.category || 'Viáticos',
      e.description || '-',
      e.createdBy || '',
      xlMoney(e.amount),
    ]);
  });
  expRows.push([]);
  expRows.push(['TOTAL GASTOS', '', '', '', xlMoney(sumAllExp)]);

  const sheets = [
    { name: 'Ganancia Stock Actual', rows: stockSheetRows },
    buildPeriodSheet('day', 'Ventas por Dia'),
    buildPeriodSheet('week', 'Ventas por Semana'),
    buildPeriodSheet('month', 'Ventas por Mes'),
    buildPeriodSheet('year', 'Ventas por Ano'),
    { name: 'Gastos Flete y Viaticos', rows: expRows },
  ];

  await downloadExcelWorkbook(`Analiticas_DaaLogistics_${getTodayDateKey()}`, sheets);
}

async function downloadOfflinePOS() {
  try {
    const res = await fetch('/offline-template.html');
    let html = await res.text();
    html = html.replace('__CLIENTS_DATA__', JSON.stringify(AppState.clients));
    html = html.replace('__PRODUCTS_DATA__', JSON.stringify(AppState.products));
    downloadFile('BILO_POS_Offline.html', html);
  } catch (e) {
    showToast('Error generando POS Offline');
  }
}

function handleOfflineUploadFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const loaded = JSON.parse(e.target.result);
      const uploadedOrders = Array.isArray(loaded) ? loaded : (Array.isArray(loaded.orders) ? loaded.orders : []);
      const uploadedProducts = Array.isArray(loaded) ? [] : (Array.isArray(loaded.products) ? loaded.products : []);
      let addedOrders = 0;
      let addedProds = 0;
      const newProdIds = {};

      uploadedProducts.forEach((pr) => {
        if (pr && pr.id && !AppState.products.find((p) => String(p.id) === String(pr.id))) {
          AppState.products.push(pr);
          newProdIds[pr.id] = true;
          addedProds++;
        }
      });

      uploadedOrders.forEach((o) => {
        if (!AppState.orders.find((ex) => ex.id === o.id)) {
          AppState.orders.unshift({ estado_pago: 'Pagado', ...o });
          addedOrders++;
          (o.items || []).forEach((it) => {
            if (!newProdIds[it.id]) adjustStockForOrderItems([it], -1);
          });
        }
      });

      if (addedOrders > 0 || addedProds > 0) {
        await DataService.persistStore({ products: true, orders: true });
        renderPosGrid();
        renderReceiptsTable();
        showToast(`☁️ Sincronizados ${addedOrders} pedidos y ${addedProds} productos`);
      } else {
        showToast('No había pedidos nuevos en el archivo');
      }
    } catch {
      showToast('Archivo offline inválido');
    }
  };
  reader.readAsText(file);
}

// =========================================================================
// 19. IMAGEN DE PRODUCTO (REDIMENSIONADO BASE64)
// =========================================================================
function resizeImageToBase64(file, cb) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const MAX = 160;
      let w = img.width;
      let h = img.height;
      if (w > h && w > MAX) { h *= MAX / w; w = MAX; }
      else if (h > MAX) { w *= MAX / h; h = MAX; }
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      cb(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

// =========================================================================
// 20. EVENT LISTENERS E INICIALIZACIÓN
// =========================================================================
function bindEvents() {
  // Drawer
  document.getElementById('btn-open-drawer')?.addEventListener('click', openDrawer);
  document.getElementById('btn-close-drawer')?.addEventListener('click', closeDrawer);
  document.getElementById('drawer-backdrop')?.addEventListener('click', closeDrawer);
  document.querySelectorAll('.drawer-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.getAttribute('data-view')));
  });

  // Shift pill en topbar
  document.getElementById('topbar-shift-pill')?.addEventListener('click', () => switchView('shift-view'));

  // Conn pill -> forzar sync
  document.getElementById('conn-status-pill')?.addEventListener('click', () => {
    DataService.flushSyncQueue(false);
  });

  // Tema día/noche
  const themeBtn = document.getElementById('btn-theme-toggle');
  if (localStorage.getItem('dalogistics_theme') === 'night') {
    document.body.classList.add('night-theme');
    if (themeBtn) themeBtn.textContent = '☀️';
  }
  themeBtn?.addEventListener('click', () => {
    document.body.classList.toggle('night-theme');
    const isNight = document.body.classList.contains('night-theme');
    localStorage.setItem('dalogistics_theme', isNight ? 'night' : 'light');
    themeBtn.textContent = isNight ? '☀️' : '🌙';
  });

  // Logout
  const doLogout = async () => {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch {}
    window.location.href = '/';
  };
  document.getElementById('btn-topbar-logout')?.addEventListener('click', doLogout);
  document.getElementById('btn-drawer-logout')?.addEventListener('click', doLogout);

  // Cerrar modales genéricos
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg && bg.id !== 'modal-receipt-preview') {
        bg.classList.remove('open');
      }
    });
  });

  // Filtros POS
  document.getElementById('pos-category-select')?.addEventListener('change', (e) => {
    AppState.activeCategory = e.target.value;
    renderPosGrid();
  });

  document.querySelectorAll('#pos-pres-strip .pres-filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      AppState.activePresentationFilter = btn.getAttribute('data-pres') || 'all';
      renderPosGrid();
    });
  });

  const searchIn = document.getElementById('pos-search-input');
  const clearSearchBtn = document.getElementById('btn-clear-search');
  searchIn?.addEventListener('input', (e) => {
    AppState.searchQuery = e.target.value;
    clearSearchBtn?.classList.toggle('show', e.target.value.length > 0);
    renderPosGrid();
  });
  searchIn?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && searchIn.value.trim()) {
      const q = searchIn.value.trim().toLowerCase();
      const exact = AppState.products.find((p) => (p.codigo_barras || '').toLowerCase() === q);
      if (exact) {
        e.preventDefault();
        openTierModal(exact);
        searchIn.value = '';
        AppState.searchQuery = '';
        clearSearchBtn?.classList.remove('show');
        renderPosGrid();
      }
    }
  });
  clearSearchBtn?.addEventListener('click', () => {
    searchIn.value = '';
    AppState.searchQuery = '';
    clearSearchBtn.classList.remove('show');
    renderPosGrid();
  });

  // Ticket móvil / tablet abrir y cerrar
  const openMobileTicket = () => {
    document.getElementById('pos-ticket-pane')?.classList.add('mobile-open');
    document.getElementById('mobile-ticket-backdrop')?.classList.add('open');
  };
  const closeMobileTicket = () => {
    document.getElementById('pos-ticket-pane')?.classList.remove('mobile-open');
    document.getElementById('mobile-ticket-backdrop')?.classList.remove('open');
  };
  document.getElementById('mobile-ticket-bar')?.addEventListener('click', openMobileTicket);
  document.getElementById('btn-close-mobile-ticket')?.addEventListener('click', closeMobileTicket);
  document.getElementById('mobile-ticket-backdrop')?.addEventListener('click', closeMobileTicket);

  // Cliente en Ticket
  const cSearch = document.getElementById('ticket-client-search');
  const zSelect = document.getElementById('ticket-zone-select');
  cSearch?.addEventListener('input', renderClientDropdown);
  cSearch?.addEventListener('focus', renderClientDropdown);
  zSelect?.addEventListener('change', renderClientDropdown);
  document.addEventListener('click', (e) => {
    const dd = document.getElementById('ticket-client-dropdown');
    if (dd && !cSearch?.contains(e.target) && !dd.contains(e.target) && !zSelect?.contains(e.target)) {
      dd.style.display = 'none';
    }
  });

  document.getElementById('btn-clear-ticket-client')?.addEventListener('click', () => {
    selectTicketClient(null);
    showToast('Cliente restablecido a Cliente General');
  });

  document.getElementById('btn-quick-client-prices')?.addEventListener('click', () => {
    if (AppState.selectedClient) openClientPricesModal(AppState.selectedClient.id);
  });

  // Tipo de operación
  document.querySelectorAll('#op-type-group .op-type-btn').forEach((b) => {
    b.addEventListener('click', () => setOperationType(b.getAttribute('data-op')));
  });
  document.getElementById('flete-value')?.addEventListener('input', renderTicket);

  // Acciones Ticket
  document.getElementById('btn-clear-ticket')?.addEventListener('click', () => {
    if (AppState.cart.length && !confirm('¿Vaciar el ticket actual?')) return;
    resetTicket();
  });
  document.getElementById('btn-open-saved-tickets')?.addEventListener('click', openSavedTicketsModal);
  document.getElementById('btn-open-ticket-discount')?.addEventListener('click', openTicketDiscountModal);
  document.getElementById('btn-save-ticket')?.addEventListener('click', saveTicketAsPending);
  document.getElementById('btn-charge-ticket')?.addEventListener('click', openCheckoutModal);

  // Atajo F12 -> Cobrar
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F12' && AppState.currentView === 'pos-view' && AppState.cart.length > 0) {
      e.preventDefault();
      openCheckoutModal();
    }
  });

  // Modal Tier
  document.querySelectorAll('#tier-buttons-grid .tier-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectTierOption(btn.getAttribute('data-tier')));
  });
  document.getElementById('tier-price-input')?.addEventListener('input', updateTierSubtotal);
  document.getElementById('tier-qty-input')?.addEventListener('input', updateTierSubtotal);
  document.getElementById('tier-qty-minus')?.addEventListener('click', () => {
    const inp = document.getElementById('tier-qty-input');
    inp.value = Math.max(1, (parseInt(inp.value, 10) || 1) - 1);
    updateTierSubtotal();
  });
  document.getElementById('tier-qty-plus')?.addEventListener('click', () => {
    const inp = document.getElementById('tier-qty-input');
    inp.value = (parseInt(inp.value, 10) || 1) + 1;
    updateTierSubtotal();
  });
  document.querySelectorAll('.quick-qty-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const inp = document.getElementById('tier-qty-input');
      inp.value = (parseInt(inp.value, 10) || 0) + parseInt(chip.getAttribute('data-add-qty'), 10);
      updateTierSubtotal();
    });
  });
  document.getElementById('btn-tier-confirm')?.addEventListener('click', confirmTierAddToCart);

  // Modal Line Edit
  ['line-edit-qty', 'line-edit-price', 'line-disc-type', 'line-disc-val'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateLineEditPreview);
    document.getElementById(id)?.addEventListener('change', updateLineEditPreview);
  });
  document.getElementById('btn-line-delete')?.addEventListener('click', () => {
    if (AppState.lineEditIndex > -1) {
      AppState.cart.splice(AppState.lineEditIndex, 1);
      closeModal('modal-line-edit');
      renderPosGrid();
      renderTicket();
    }
  });
  document.getElementById('btn-line-save')?.addEventListener('click', () => {
    const item = AppState.cart[AppState.lineEditIndex];
    if (!item) return;
    item.qty = Math.max(1, parseInt(document.getElementById('line-edit-qty').value, 10) || 1);
    item.activePrice = Math.max(0, parseFloat(document.getElementById('line-edit-price').value) || 0);
    item.discountType = document.getElementById('line-disc-type').value;
    item.discountVal = Math.max(0, parseFloat(document.getElementById('line-disc-val').value) || 0);
    closeModal('modal-line-edit');
    renderPosGrid();
    renderTicket();
  });

  // Modal Ticket Discount
  document.getElementById('btn-td-clear')?.addEventListener('click', () => {
    AppState.ticketDiscount = { type: 'none', val: 0, label: '' };
    closeModal('modal-ticket-discount');
    renderTicket();
  });
  document.getElementById('btn-td-apply')?.addEventListener('click', () => {
    const t = document.getElementById('td-type').value;
    const v = Math.max(0, parseFloat(document.getElementById('td-value').value) || 0);
    AppState.ticketDiscount = { type: v > 0 ? t : 'none', val: v, label: 'Descuento' };
    closeModal('modal-ticket-discount');
    renderTicket();
  });

  // Modal Checkout
  document.querySelectorAll('#checkout-methods-grid .pay-method-tile').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.getAttribute('data-method');
      AppState.checkoutMethod = m;
      document.querySelectorAll('#checkout-methods-grid .pay-method-tile').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('checkout-cash-box').style.display = m === 'Efectivo' ? 'flex' : 'none';
      updateCheckoutChange();
    });
  });
  document.getElementById('checkout-cash-received')?.addEventListener('input', updateCheckoutChange);
  document.getElementById('btn-confirm-checkout')?.addEventListener('click', confirmCheckout);

  // Crédito en Checkout
  document.getElementById('btn-credit-no')?.addEventListener('click', () => setCheckoutCreditMode(false));
  document.getElementById('btn-credit-yes')?.addEventListener('click', () => {
    requestCreditNotificationPermission();
    setCheckoutCreditMode(true);
  });
  document.getElementById('checkout-credit-amount')?.addEventListener('input', updateCheckoutCreditSummary);
  document.getElementById('btn-credit-full')?.addEventListener('click', () => {
    document.getElementById('checkout-credit-amount').value = getTicketTotals().total.toFixed(2);
    updateCheckoutCreditSummary();
  });
  document.getElementById('btn-credit-half')?.addEventListener('click', () => {
    document.getElementById('checkout-credit-amount').value = (getTicketTotals().total / 2).toFixed(2);
    updateCheckoutCreditSummary();
  });

  // Créditos: notificación en Ventas, WhatsApp y registrar pago desde Recibos
  document.getElementById('btn-jump-credits-receipts')?.addEventListener('click', () => goToCreditsInReceipts());
  document.getElementById('btn-rd-wsp')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    sendCreditWhatsapp(o);
  });
  document.getElementById('btn-rd-pay-credit')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    openPayCreditModal(o);
  });
  document.getElementById('btn-confirm-pay-credit')?.addEventListener('click', confirmPayCredit);

  // Modal Receipt Preview
  document.getElementById('btn-preview-print')?.addEventListener('click', () => {
    if (AppState.lastReceiptOrder) printThermalOrder(AppState.lastReceiptOrder);
  });
  document.getElementById('btn-preview-pdf')?.addEventListener('click', () => {
    if (AppState.lastReceiptOrder) downloadReceiptPdf(AppState.lastReceiptOrder);
  });
  const closePreview = () => closeModal('modal-receipt-preview');
  document.getElementById('btn-new-sale')?.addEventListener('click', closePreview);
  document.getElementById('btn-close-receipt-preview')?.addEventListener('click', closePreview);

  // Recibos / Historial
  document.querySelectorAll('#receipts-status-tabs .subtab-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#receipts-status-tabs .subtab-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      AppState.receiptsFilter = b.getAttribute('data-filter');
      renderReceiptsTable();
    });
  });
  document.getElementById('receipts-search-input')?.addEventListener('input', renderReceiptsTable);
  document.getElementById('receipts-month-select')?.addEventListener('change', (e) => {
    AppState.receiptsMonthFilter = e.target.value;
    renderReceiptsTable();
  });
  document.getElementById('btn-save-month-from-receipts')?.addEventListener('click', () => {
    saveMonthHistoryToCloud(AppState.receiptsMonthFilter || 'all');
  });
  document.getElementById('receipts-select-all')?.addEventListener('change', (e) => {
    toggleSelectAllVisibleReceipts(e.target.checked);
  });
  document.getElementById('receipts-select-all-top')?.addEventListener('change', (e) => {
    toggleSelectAllVisibleReceipts(e.target.checked);
  });
  document.getElementById('btn-bulk-clear-selection')?.addEventListener('click', () => {
    AppState.selectedBulkIds = [];
    renderReceiptsTable();
  });
  document.getElementById('btn-open-bulk-delete')?.addEventListener('click', () => {
    openBulkDeleteModal(AppState.selectedBulkIds);
  });
  document.getElementById('btn-confirm-bulk-delete')?.addEventListener('click', confirmBulkDeleteOrders);

  document.getElementById('btn-sync-offline-file')?.addEventListener('click', () => document.getElementById('offline-upload-input').click());
  document.getElementById('offline-upload-input')?.addEventListener('change', (e) => {
    handleOfflineUploadFile(e.target.files[0]);
    e.target.value = '';
  });
  document.getElementById('btn-export-all-orders')?.addEventListener('click', exportAllOrdersCsv);

  document.getElementById('btn-rd-charge')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    if (o) loadPendingOrderIntoCart(o);
  });
  document.getElementById('btn-rd-print')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    if (o) printThermalOrder(o);
  });
  document.getElementById('btn-rd-pdf')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    if (o) downloadReceiptPdf(o);
  });
  document.getElementById('btn-rd-edit')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    if (o) openEditOrderModal(o);
  });
  document.getElementById('btn-rd-excel')?.addEventListener('click', () => {
    const o = AppState.orders.find((x) => x.id === AppState.selectedReceiptId);
    if (o) exportSingleOrderCsv(o);
  });
  document.getElementById('btn-rd-void')?.addEventListener('click', voidSelectedReceipt);
  document.getElementById('btn-rd-delete-single')?.addEventListener('click', () => {
    if (AppState.selectedReceiptId) openBulkDeleteModal([AppState.selectedReceiptId]);
  });

  // Modal Editar Pedido
  document.getElementById('btn-add-edit-item')?.addEventListener('click', () => {
    AppState.editOrderItems.push({ id: 'manual_' + Date.now(), nombre: '', presentacion: 'cajetilla', qty: 1, precio: 0, costo: 0, subtotal: 0 });
    renderEditOrderItems();
  });
  document.getElementById('edit-order-discount')?.addEventListener('input', updateEditOrderTotal);
  document.getElementById('btn-save-edit-order')?.addEventListener('click', saveEditedOrder);

  // Turno / Caja
  document.getElementById('form-open-shift')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const openingCash = parseFloat(document.getElementById('shift-opening-cash').value) || 0;
    const notes = document.getElementById('shift-opening-notes').value.trim();
    try {
      const res = await DataService.posAction({ action: 'open_shift', openingCash, notes });
      if (res.offline) {
        AppState.activeShift = {
          id: 'OFFLINE',
          userName: AppState.session.nombre,
          status: 'open',
          openedAt: new Date().toISOString(),
          openingCash,
          cashMovements: [],
          cashIn: 0,
          cashOut: 0,
          salesCash: 0,
          salesYapePlin: 0,
          salesTransfer: 0,
          salesCard: 0,
          salesCount: 0,
          refundsTotal: 0,
          expectedCash: openingCash,
          notes,
        };
        savePosCache();
      }
      renderShiftView();
      showToast('🔓 Turno abierto correctamente');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('form-cash-movement')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('mov-type').value;
    const amount = parseFloat(document.getElementById('mov-amount').value) || 0;
    const reason = document.getElementById('mov-reason').value.trim();
    if (amount <= 0 || !reason) return;
    try {
      const res = await DataService.posAction({ action: 'cash_movement', type, amount, reason });
      if (res.offline && AppState.activeShift) {
        AppState.activeShift.cashMovements.push({ id: 'm_' + Date.now(), type, amount, reason, timestamp: new Date().toISOString() });
        if (type === 'in') { AppState.activeShift.cashIn += amount; AppState.activeShift.expectedCash += amount; }
        else { AppState.activeShift.cashOut += amount; AppState.activeShift.expectedCash -= amount; }
        savePosCache();
      }
      document.getElementById('mov-amount').value = '';
      document.getElementById('mov-reason').value = '';
      renderShiftView();
      showToast('Movimiento registrado');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('shift-actual-cash')?.addEventListener('input', updateShiftDiffPreview);
  document.getElementById('form-close-shift')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirm('¿Confirmas el cierre del turno actual y el arqueo de caja?')) return;
    const actualCash = parseFloat(document.getElementById('shift-actual-cash').value) || 0;
    const notes = document.getElementById('shift-close-notes').value.trim();
    try {
      const res = await DataService.posAction({ action: 'close_shift', actualCash, notes });
      if (res.offline && AppState.activeShift) {
        const closed = { ...AppState.activeShift, status: 'closed', closedAt: new Date().toISOString(), actualCash, difference: actualCash - AppState.activeShift.expectedCash, notes };
        AppState.shiftHistory.unshift(closed);
        AppState.activeShift = null;
        savePosCache();
      }
      document.getElementById('shift-actual-cash').value = '';
      document.getElementById('shift-close-notes').value = '';
      renderShiftView();
      showToast('🔒 Turno cerrado correctamente');
    } catch (err) {
      showToast(err.message);
    }
  });
  document.getElementById('btn-export-shifts-excel')?.addEventListener('click', exportShiftsExcel);

  // Artículos y Descuentos subtabs
  document.querySelectorAll('#items-subtabs .subtab-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#items-subtabs .subtab-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      const sub = b.getAttribute('data-sub');
      document.getElementById('items-products-panel').style.display = sub === 'products' ? 'block' : 'none';
      document.getElementById('items-discounts-panel').style.display = sub === 'discounts' ? 'block' : 'none';
    });
  });

  // Swatches de color cajetilla
  document.querySelectorAll('#prod-color-swatches .color-swatch-btn').forEach((b) => {
    b.addEventListener('click', () => setSelectedPackColor(b.getAttribute('data-color')));
  });
  document.getElementById('prod-color-input')?.addEventListener('input', (e) => setSelectedPackColor(e.target.value));

  // Imagen producto
  document.getElementById('prod-image-file')?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) {
      resizeImageToBase64(e.target.files[0], (b64) => {
        AppState.uploadedImageBase64 = b64;
        const prev = document.getElementById('img-form-preview');
        prev.src = b64;
        prev.style.display = 'block';
        document.getElementById('btn-remove-form-img').style.display = 'inline-flex';
        document.querySelector('#img-form-preview-container .preview-placeholder').style.display = 'none';
      });
    }
  });
  document.getElementById('btn-remove-form-img')?.addEventListener('click', () => {
    AppState.uploadedImageBase64 = '';
    const prev = document.getElementById('img-form-preview');
    prev.src = '';
    prev.style.display = 'none';
    document.getElementById('btn-remove-form-img').style.display = 'none';
    document.querySelector('#img-form-preview-container .preview-placeholder').style.display = 'block';
    document.getElementById('prod-image-file').value = '';
  });

  // Selector de tipo de producto (Cigarros, Cajas de Chicle, Cajas de Cuete, Otro)
  document.querySelectorAll('#prod-type-tabs .subtab-btn').forEach((b) => {
    b.addEventListener('click', () => setFormProductType(b.getAttribute('data-ptype'), false));
  });

  document.getElementById('btn-clear-catalog-form')?.addEventListener('click', clearCatalogForm);
  document.getElementById('catalog-search-input')?.addEventListener('input', renderCatalogTable);
  document.getElementById('catalog-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-product-id').value;
    const tipo = document.getElementById('prod-type')?.value || 'cigarro';
    const udsPorPaquete = tipo === 'cigarro' ? 10 : Math.max(1, parseInt(document.getElementById('prod-uds-paquete')?.value, 10) || 12);
    const paqPorCajon = tipo === 'cigarro' ? 50 : Math.max(0, parseInt(document.getElementById('prod-paq-cajon')?.value, 10) || 0);

    const prod = {
      id: id || String(Date.now()),
      tipo_producto: tipo,
      uds_por_paquete: udsPorPaquete,
      paquetes_por_cajon: paqPorCajon,
      nombre: document.getElementById('prod-name').value.trim(),
      marca: document.getElementById('prod-brand').value.trim() || 'General',
      categoria: document.getElementById('prod-category').value,
      codigo_barras: document.getElementById('prod-barcode').value.trim(),
      color: AppState.selectedPackColor,
      descripcion: document.getElementById('prod-desc').value.trim(),
      flete: parseFloat(document.getElementById('prod-flete').value) || 0,
      precio_cajetilla: parseFloat(document.getElementById('price-cajetilla').value) || 0,
      costo_cajetilla: parseFloat(document.getElementById('cost-cajetilla').value) || 0,
      stock_cajetilla: parseInt(document.getElementById('stock-cajetilla').value, 10) || 0,
      precio_paquete: parseFloat(document.getElementById('price-paquete').value) || 0,
      costo_paquete: parseFloat(document.getElementById('cost-paquete').value) || 0,
      stock_paquete: parseInt(document.getElementById('stock-paquete').value, 10) || 0,
      precio_cajon: parseFloat(document.getElementById('price-cajon').value) || 0,
      costo_cajon: parseFloat(document.getElementById('cost-cajon').value) || 0,
      stock_cajon: parseInt(document.getElementById('stock-cajon').value, 10) || 0,
      ruta_imagen: AppState.uploadedImageBase64,
    };

    if (id) {
      const idx = AppState.products.findIndex((p) => String(p.id) === String(id));
      if (idx > -1) AppState.products[idx] = prod;
    } else {
      AppState.products.push(prod);
    }

    await DataService.persistStore({ products: true });
    clearCatalogForm();
    renderCatalogTable();
    renderBrandsStrip();
    renderPosGrid();
    showToast(`Producto "${prod.nombre}" guardado`);
  });

  // Exportar / Importar Inventario Excel, JSON & Proveedores
  document.getElementById('btn-export-catalog-excel')?.addEventListener('click', exportCatalogExcel);
  document.getElementById('btn-download-order-sheet')?.addEventListener('click', exportProviderOrderCsv);
  document.getElementById('btn-export-inventory')?.addEventListener('click', () => {
    downloadFile(`Inventario_DaaLogistics_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({
      products: AppState.products,
      orders: AppState.orders,
      exportDate: new Date().toISOString(),
      appName: 'DaLogistics',
    }, null, 2));
  });
  document.getElementById('btn-import-inventory')?.addEventListener('click', () => document.getElementById('file-import-inventory').click());
  document.getElementById('file-import-inventory')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = JSON.parse(ev.target.result);
        if (data.appName !== 'DaLogistics' || !Array.isArray(data.products)) throw new Error('Formato inválido');
        if (!confirm(`¿Importar ${data.products.length} productos?`)) return;
        AppState.products = data.products;
        if (Array.isArray(data.orders)) AppState.orders = data.orders;
        await DataService.persistStore({ products: true, orders: true });
        renderCatalogTable();
        renderBrandsStrip();
        renderPosGrid();
        showToast('Inventario importado');
      } catch (err) {
        showToast('Error al importar JSON');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Formulario Descuentos
  document.getElementById('btn-clear-discount-form')?.addEventListener('click', () => {
    document.getElementById('edit-discount-id').value = '';
    document.getElementById('disc-name').value = '';
    document.getElementById('disc-type').value = 'percent';
    document.getElementById('disc-value').value = '';
  });
  document.getElementById('discount-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nombre = document.getElementById('disc-name').value.trim();
    const tipo = document.getElementById('disc-type').value;
    const valor = parseFloat(document.getElementById('disc-value').value) || 0;
    if (!nombre || valor <= 0) return;
    const res = await DataService.posAction({ action: 'save_discount', nombre, tipo, valor, activo: true });
    if (res.offline) {
      AppState.discounts.push({ id: Date.now(), nombre, tipo, valor, activo: true });
      savePosCache();
    }
    document.getElementById('btn-clear-discount-form').click();
    renderDiscountsTable();
    showToast('Descuento guardado');
  });

  // Clientes
  document.getElementById('btn-clear-client-form')?.addEventListener('click', clearClientForm);
  document.getElementById('client-search-input')?.addEventListener('input', renderClientsTable);
  document.getElementById('client-dir-zone-select')?.addEventListener('change', renderClientsTable);
  document.getElementById('btn-export-clients-excel')?.addEventListener('click', exportClientsCsv);
  document.getElementById('btn-import-clients-excel')?.addEventListener('click', () => document.getElementById('file-import-clients').click());
  document.getElementById('file-import-clients')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      let rows = [];
      const isExcel = /\.(xlsx|xls)$/i.test(file.name || '');
      if (isExcel) {
        const XLSX = await ensureXlsxLoaded();
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
      } else {
        const text = await file.text();
        rows = text.split(/\r?\n/).map((line) => {
          const delim = line.includes(';') ? ';' : ',';
          return line.split(delim).map((s) => s.replace(/^"|"$/g, '').trim());
        });
      }

      let count = 0;
      const byName = new Map(AppState.clients.map((c) => [(c.nombre || '').toUpperCase(), c]));
      rows.forEach((cols) => {
        if (!Array.isArray(cols) || !cols.length) return;
        const name = String(cols[0] ?? '').trim();
        if (!name || name.toLowerCase() === 'nombre' || name.toUpperCase().includes('DIRECTORIO')) return;
        const key = name.toUpperCase();
        const prev = byName.get(key);
        byName.set(key, {
          ...(prev || {}),
          id: prev ? prev.id : `client_${Date.now()}_${count}`,
          nombre: name,
          telefono: String(cols[1] ?? '').trim() || prev?.telefono || '-',
          zona: (String(cols[2] ?? '').trim() || prev?.zona || 'GENERAL').toUpperCase(),
          email: String(cols[3] ?? '').trim() || prev?.email || '',
          address: String(cols[4] ?? '').trim() || prev?.address || '',
        });
        count++;
      });

      if (count > 0) {
        AppState.clients = Array.from(byName.values());
        await DataService.persistStore({ clients: true });
        populateZoneSelects();
        renderClientsTable();
        showToast(`📗 ${count} clientes importados desde Excel`);
      } else {
        showToast('No se encontraron filas válidas en el archivo');
      }
    } catch (err) {
      console.error('Error importando clientes:', err);
      showToast('Archivo Excel / CSV inválido');
    }
    e.target.value = '';
  });

  document.getElementById('btn-search-map')?.addEventListener('click', () => {
    const lat = parseFloat(document.getElementById('c-lat').value);
    const lng = parseFloat(document.getElementById('c-lng').value);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      showCoordinatesOnMap(lat, lng);
    } else {
      showCoordinatesOnMap(-7.06, -76.59);
    }
  });

  document.getElementById('client-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-client-id').value;
    const nombre = document.getElementById('c-name').value.trim();
    const telefono = document.getElementById('c-phone').value.trim() || '-';
    const zona = (document.getElementById('c-zona').value.trim() || 'GENERAL').toUpperCase();
    const email = document.getElementById('c-email').value.trim();
    const address = document.getElementById('c-address').value.trim();
    const lat = document.getElementById('c-lat').value;
    const lng = document.getElementById('c-lng').value;

    if (id) {
      const idx = AppState.clients.findIndex((c) => String(c.id) === String(id));
      if (idx > -1) {
        AppState.clients[idx] = { ...AppState.clients[idx], nombre, telefono, zona, email, address, lat, lng };
      }
    } else {
      AppState.clients.push({ id: 'client_' + Date.now(), nombre, telefono, zona, email, address, lat, lng, precios_especiales: {} });
    }

    await DataService.persistStore({ clients: true });
    clearClientForm();
    populateZoneSelects();
    renderClientsTable();
    showToast(`Cliente "${nombre}" guardado`);
  });

  document.getElementById('btn-save-client-prices')?.addEventListener('click', saveClientPrices);

  // Analíticas: modos Día / Semana / Mes / Año, calendario de día específico, ver ganancia por ticket, guardar y Excel
  document.getElementById('btn-export-analytics-excel')?.addEventListener('click', exportAnalyticsCsv);
  document.querySelectorAll('#analytics-granularity-tabs .subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextGran = btn.getAttribute('data-gran') || 'day';
      AppState.analyticsGranularity = nextGran;
      AppState.analyticsMonthFilter = 'all';
      AppState.analyticsShowDetail = false;
      renderAnalytics();
    });
  });
  document.getElementById('analytics-day-picker')?.addEventListener('change', (e) => {
    const val = String(e.target.value || '').trim();
    AppState.analyticsMonthFilter = /^\d{4}-\d{2}-\d{2}$/.test(val) ? `DAY:${val}` : 'all';
    renderAnalytics();
  });
  document.getElementById('analytics-month-select')?.addEventListener('change', (e) => {
    AppState.analyticsMonthFilter = e.target.value;
    renderAnalytics();
  });
  document.getElementById('btn-view-period-detail')?.addEventListener('click', () => {
    AppState.analyticsShowDetail = !AppState.analyticsShowDetail;
    renderAnalytics();
    if (AppState.analyticsShowDetail) {
      setTimeout(() => {
        document.getElementById('analytics-period-detail-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    }
  });
  document.getElementById('btn-close-period-detail')?.addEventListener('click', () => {
    AppState.analyticsShowDetail = false;
    renderAnalytics();
  });
  document.getElementById('btn-reset-analytics-period')?.addEventListener('click', () => {
    AppState.analyticsMonthFilter = 'all';
    AppState.analyticsShowDetail = false;
    renderAnalytics();
  });
  document.getElementById('btn-save-monthly-archive')?.addEventListener('click', () => {
    savePeriodHistoryToCloud(AppState.analyticsMonthFilter || 'all', AppState.analyticsGranularity || 'day');
  });
  document.getElementById('btn-export-month-analytics')?.addEventListener('click', () => {
    exportPeriodOrdersCsv(AppState.analyticsMonthFilter || 'all', AppState.analyticsGranularity || 'day');
  });
  document.getElementById('stock-profit-mode-select')?.addEventListener('change', (e) => {
    AppState.stockProfitMode = e.target.value || 'actual';
    renderStockProfitAnalytics();
  });

  // Formulario de Gastos por Día (Flete, Viáticos, Combustible, Otros)
  document.getElementById('analytics-expense-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const expenseDate = document.getElementById('expense-date')?.value || getTodayDateKey();
    const category = document.getElementById('expense-category')?.value || 'Viáticos';
    const amount = parseFloat(document.getElementById('expense-amount')?.value) || 0;
    const description = (document.getElementById('expense-desc')?.value || '').trim();
    if (amount <= 0) {
      showToast('Ingresa un monto mayor a S/ 0.00');
      return;
    }
    const btn = document.getElementById('btn-add-expense');
    if (btn) btn.disabled = true;
    try {
      const res = await DataService.posAction({
        action: 'save_expense',
        expenseDate,
        category,
        description,
        amount,
      });
      if (res.offline) {
        if (!Array.isArray(AppState.expenses)) AppState.expenses = [];
        AppState.expenses.unshift({
          id: 'exp_' + Date.now(),
          expenseDate,
          category,
          description,
          amount,
          createdBy: AppState.session?.nombre || 'BILO',
          createdAt: new Date().toISOString(),
        });
        savePosCache();
      }
      document.getElementById('expense-amount').value = '';
      document.getElementById('expense-desc').value = '';
      renderAnalytics();
      showToast(`💸 Gasto de ${money(amount)} (${category}) registrado`);
    } catch (err) {
      alert('No se pudo guardar el gasto: ' + err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Configuración
  document.querySelectorAll('input[name="printer-width"]').forEach((r) => {
    r.addEventListener('change', () => {
      const is58 = r.value === '58mm';
      document.getElementById('opt-58mm').classList.toggle('active', is58);
      document.getElementById('opt-80mm').classList.toggle('active', !is58);
    });
  });

  document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const printerWidth = document.querySelector('input[name="printer-width"]:checked')?.value || '80mm';
    const payload = {
      action: 'save_settings',
      printerWidth,
      businessName: document.getElementById('set-business-name').value.trim() || 'DAA LOGISTICS',
      businessSubtitle: document.getElementById('set-business-sub').value.trim(),
      receiptFooter: document.getElementById('set-receipt-footer').value.trim(),
      autoPrint: document.getElementById('set-auto-print').checked,
    };
    AppState.settings = {
      printerWidth: payload.printerWidth,
      businessName: payload.businessName,
      businessSubtitle: payload.businessSubtitle,
      receiptFooter: payload.receiptFooter,
      autoPrint: payload.autoPrint,
    };
    savePosCache();
    applyPrinterWidthClass();
    await DataService.posAction(payload);
    showToast('Configuración guardada');
  });

  document.getElementById('btn-test-print')?.addEventListener('click', () => {
    printThermalOrder({
      folio: 'PRUEBA-001',
      fecha: new Date().toLocaleString('es-PE'),
      cliente: 'Bodega de Prueba',
      tipo_operacion: 'Venta Directa',
      metodo: 'Efectivo',
      vendedor: AppState.session.nombre,
      subtotal: 75,
      descuento: 0,
      total: 75,
      monto_recibido: 100,
      vuelto: 25,
      items: [{ nombre: 'Marlboro Rojo', presentacion: 'paquete', qty: 1, precio: 75, subtotal: 75 }],
    });
  });

  document.getElementById('btn-force-sync')?.addEventListener('click', async () => {
    await DataService.flushSyncQueue(false);
    await DataService.init();
    renderBrandsStrip();
    renderPosGrid();
    renderTicket();
    showToast('Datos actualizados desde Neon');
  });

  document.getElementById('btn-download-offline-html')?.addEventListener('click', downloadOfflinePOS);

  // Listeners de conectividad del navegador
  window.addEventListener('online', () => {
    AppState.isOnline = true;
    updateConnectionBadge();
    DataService.flushSyncQueue(false);
  });
  window.addEventListener('offline', () => {
    AppState.isOnline = false;
    updateConnectionBadge();
    showToast('Modo offline activado — las ventas se guardarán localmente');
  });

  // Reintento periódico si hay cola pendiente
  setInterval(() => {
    if (navigator.onLine && readQueue().length > 0) {
      DataService.flushSyncQueue(true);
    }
  }, 30000);

  // Alarma de cobros de créditos (revisa cada 30 segundos)
  setInterval(checkCreditAlarms, 30000);
}

// =========================================================================
// ARRANQUE DE LA APLICACIÓN
// =========================================================================
(async function initPOS() {
  bindEvents();
  await DataService.init();
  applyPrinterWidthClass();
  populateZoneSelects();
  updateTopbarUserAndShift();
  renderBrandsStrip();
  renderPosGrid();
  renderTicket();
  checkCreditAlarms();
})();
