import { NextResponse } from 'next/server';
import { prisma, leerSesion } from '../../../lib/preventa';

export const dynamic = 'force-dynamic';

const POS_DDL = [
  `CREATE TABLE IF NOT EXISTS "pos_shifts" (
    "id" SERIAL NOT NULL,
    "user_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),
    "opening_cash" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cash_movements" JSONB NOT NULL DEFAULT '[]',
    "sales_cash" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sales_yape_plin" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sales_transfer" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sales_card" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sales_count" INTEGER NOT NULL DEFAULT 0,
    "refunds_total" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "expected_cash" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actual_cash" DOUBLE PRECISION,
    "difference" DOUBLE PRECISION,
    "notes" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "pos_shifts_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "pos_shifts_status_opened_at_idx" ON "pos_shifts"("status", "opened_at")`,
  `CREATE TABLE IF NOT EXISTS "pos_discounts" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'percent',
    "valor" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_discounts_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE TABLE IF NOT EXISTS "pos_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "printer_width" TEXT NOT NULL DEFAULT '80mm',
    "business_name" TEXT NOT NULL DEFAULT 'DAA LOGISTICS',
    "business_subtitle" TEXT NOT NULL DEFAULT 'Distribuidora de Cigarros',
    "receipt_footer" TEXT NOT NULL DEFAULT '¡Gracias por su preferencia!',
    "auto_print" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_settings_pkey" PRIMARY KEY ("id")
  )`,
  `INSERT INTO "pos_settings" ("id", "printer_width", "business_name", "business_subtitle", "receipt_footer", "auto_print")
   VALUES (1, '80mm', 'DAA LOGISTICS', 'Distribuidora de Cigarros', '¡Gracias por su preferencia!', false)
   ON CONFLICT ("id") DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS "pos_monthly_archives" (
    "month_key" TEXT NOT NULL,
    "month_label" TEXT NOT NULL,
    "orders_count" INTEGER NOT NULL DEFAULT 0,
    "gross_sales" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_cost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "net_profit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "payment_breakdown" JSONB NOT NULL DEFAULT '{}',
    "orders_snapshot" JSONB NOT NULL DEFAULT '[]',
    "saved_by" TEXT NOT NULL DEFAULT '',
    "saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_monthly_archives_pkey" PRIMARY KEY ("month_key")
  )`,
  `CREATE TABLE IF NOT EXISTS "pos_expenses" (
    "id" SERIAL NOT NULL,
    "expense_date" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Viáticos',
    "description" TEXT NOT NULL DEFAULT '',
    "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_by" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pos_expenses_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "pos_expenses_date_idx" ON "pos_expenses"("expense_date" DESC)`,
];

let posTablesReady = null;
function ensurePosTables() {
  if (!posTablesReady) {
    posTablesReady = (async () => {
      for (const sql of POS_DDL) {
        await prisma.$executeRawUnsafe(sql);
      }
    })().catch((err) => {
      posTablesReady = null;
      throw err;
    });
  }
  return posTablesReady;
}

async function resolveSession(request) {
  const authCookie = request.cookies.get('bilo_auth')?.value;
  if (!authCookie) return null;

  const isAdmin = authCookie === 'admin' || authCookie === 'authenticated';
  const isWorker = authCookie === 'worker';
  const isPreventa = authCookie === 'preventa';

  if (!isAdmin && !isWorker && !isPreventa) return null;

  try {
    const pvSes = await leerSesion(request);
    if (pvSes) {
      return {
        role: isAdmin ? 'admin' : pvSes.role,
        nombre: isAdmin ? 'BILO (Admin)' : pvSes.nombre,
        username: isAdmin ? 'BILO' : (pvSes.vendedorId || pvSes.nombre),
      };
    }
  } catch {
    // Fallback to cookie role
  }

  if (isAdmin) return { role: 'admin', nombre: 'BILO (Admin)', username: 'BILO' };
  if (isWorker) return { role: 'worker', nombre: 'Repartidor', username: 'trabajo' };
  return { role: 'preventa', nombre: 'Preventista', username: 'preventa' };
}

function mapShift(r) {
  if (!r) return null;
  const movements = Array.isArray(r.cash_movements) ? r.cash_movements : [];
  const cashIn = movements.filter((m) => m.type === 'in').reduce((s, m) => s + (Number(m.amount) || 0), 0);
  const cashOut = movements.filter((m) => m.type === 'out').reduce((s, m) => s + (Number(m.amount) || 0), 0);
  const openingCash = Number(r.opening_cash) || 0;
  const salesCash = Number(r.sales_cash) || 0;
  const expectedCash = Number((openingCash + salesCash + cashIn - cashOut).toFixed(2));

  return {
    id: r.id,
    userName: r.user_name,
    status: r.status,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    openingCash,
    cashMovements: movements,
    cashIn: Number(cashIn.toFixed(2)),
    cashOut: Number(cashOut.toFixed(2)),
    salesCash,
    salesYapePlin: Number(r.sales_yape_plin) || 0,
    salesTransfer: Number(r.sales_transfer) || 0,
    salesCard: Number(r.sales_card) || 0,
    salesCount: Number(r.sales_count) || 0,
    refundsTotal: Number(r.refunds_total) || 0,
    expectedCash,
    actualCash: r.actual_cash !== null && r.actual_cash !== undefined ? Number(r.actual_cash) : null,
    difference: r.difference !== null && r.difference !== undefined ? Number(r.difference) : null,
    notes: r.notes || '',
  };
}

function mapSettings(r) {
  if (!r) {
    return {
      printerWidth: '80mm',
      businessName: 'DAA LOGISTICS',
      businessSubtitle: 'Distribuidora de Cigarros',
      receiptFooter: '¡Gracias por su preferencia!',
      autoPrint: false,
    };
  }
  return {
    printerWidth: r.printer_width || '80mm',
    businessName: r.business_name || 'DAA LOGISTICS',
    businessSubtitle: r.business_subtitle || 'Distribuidora de Cigarros',
    receiptFooter: r.receipt_footer || '¡Gracias por su preferencia!',
    autoPrint: Boolean(r.auto_print),
  };
}

// -----------------------------------------------------------------------------
// INVENTARIO EN SERVIDOR (soporta Cigarros, Cajas de Chicle, Cajas de Cuete y Otros)
// -----------------------------------------------------------------------------
function productRates(p) {
  const tipo = p?.tipo_producto || 'cigarro';
  if (tipo === 'cigarro') {
    return { packMult: 10, boxMult: 500, useBoxWrap: true };
  }
  const udsPorCaja = Math.max(1, parseInt(p?.uds_por_paquete, 10) || 10);
  const cajasPorCajon = Math.max(0, parseInt(p?.paquetes_por_cajon, 10) || 0);
  const hasBox = cajasPorCajon > 0 || (Number(p?.precio_cajon) || 0) > 0 || (parseInt(p?.stock_cajon, 10) || 0) > 0;
  const effCajas = hasBox ? (cajasPorCajon > 0 ? cajasPorCajon : 20) : 0;
  const useBoxWrap = effCajas > 0;
  return {
    packMult: udsPorCaja,
    boxMult: useBoxWrap ? udsPorCaja * effCajas : udsPorCaja * 1000000,
    useBoxWrap,
  };
}

function multiplier(pres, p) {
  const r = productRates(p);
  if (pres === 'cajon') return r.boxMult;
  if (pres === 'paquete') return r.packMult;
  return 1;
}

function totalUnits(p) {
  const r = productRates(p);
  return (parseInt(p.stock_cajetilla, 10) || 0) +
    (parseInt(p.stock_paquete, 10) || 0) * r.packMult +
    (parseInt(p.stock_cajon, 10) || 0) * r.boxMult;
}

function setUnits(p, units) {
  const r = productRates(p);
  const u = Math.max(0, Math.floor(units));
  if (r.useBoxWrap) {
    p.stock_cajon = Math.floor(u / r.boxMult);
    const rem = u % r.boxMult;
    p.stock_paquete = Math.floor(rem / r.packMult);
    p.stock_cajetilla = rem % r.packMult;
  } else {
    p.stock_cajon = 0;
    p.stock_paquete = Math.floor(u / r.packMult);
    p.stock_cajetilla = u % r.packMult;
  }
}

/** direction -1 descuenta, +1 devuelve. Devuelve advertencias de stock insuficiente. */
function applyStock(products, items, direction) {
  const warnings = [];
  for (const it of items || []) {
    const p = products.find((x) => String(x.id) === String(it.id));
    if (!p) continue;
    const delta = (parseInt(it.qty, 10) || 0) * multiplier(it.presentacion, p);
    const next = totalUnits(p) + direction * delta;
    if (next < 0) warnings.push(`Stock insuficiente de ${p.nombre}: faltaron ${-next} unidades (quedó en 0).`);
    setUnits(p, next);
  }
  return warnings;
}

function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

const TX_OPTS = { maxWait: 10000, timeout: 20000 };
const PRES_OK = new Set(['cajetilla', 'paquete', 'cajon']);

/** Normaliza el pedido y recalcula importes en el servidor (no se confía en los totales del cliente). */
function sanitizeOrder(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Pedido inválido');
  const id = String(raw.id || '').trim();
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(id)) throw new Error('ID de pedido inválido');
  if (!Array.isArray(raw.items) || raw.items.length === 0) throw new Error('El pedido no tiene artículos');
  if (raw.items.length > 300) throw new Error('Demasiados artículos');

  const items = raw.items.map((it) => {
    const qty = Math.max(0, parseInt(it.qty, 10) || 0);
    const precio = Math.max(0, num(it.precio));
    const gross = qty * precio;
    const descuento = Math.min(gross, Math.max(0, num(it.descuento)));
    return {
      id: String(it.id ?? ''),
      nombre: String(it.nombre || '').slice(0, 120),
      marca: String(it.marca || '').slice(0, 80),
      presentacion: PRES_OK.has(it.presentacion) ? it.presentacion : 'cajetilla',
      ...(it.presentacion_label ? { presentacion_label: String(it.presentacion_label).slice(0, 40) } : {}),
      ...(it.tipo_producto ? { tipo_producto: String(it.tipo_producto).slice(0, 20) } : {}),
      qty,
      precio: Number(precio.toFixed(2)),
      costo: Math.max(0, num(it.costo)),
      descuento: Number(descuento.toFixed(2)),
      subtotal: Number((gross - descuento).toFixed(2)),
    };
  }).filter((it) => it.qty > 0 && it.nombre);
  if (!items.length) throw new Error('El pedido no tiene artículos válidos');

  const gross = items.reduce((s, it) => s + it.qty * it.precio, 0);
  const descuento = Math.min(gross, Math.max(0, num(raw.descuento)));
  const flete = Math.max(0, num(raw.flete));
  const total = Number((gross - descuento + flete).toFixed(2));

  const esCredito = Boolean(raw.es_credito) || raw.estado_pago === 'Crédito';
  const rawSaldo = esCredito ? Math.min(total, Math.max(0, Number(num(raw.saldo_pendiente).toFixed(2)))) : 0;

  let estado = 'Pagado';
  let saldoPendiente = 0;
  let montoPagado = total;

  if (raw.estado_pago === 'Pendiente' && !esCredito) {
    estado = 'Pendiente';
    montoPagado = 0;
  } else if (esCredito && rawSaldo > 0.004) {
    estado = 'Crédito';
    saldoPendiente = rawSaldo;
    montoPagado = Number(Math.max(0, total - rawSaldo).toFixed(2));
  }

  return {
    ...raw,
    id,
    items,
    subtotal: Number(gross.toFixed(2)),
    descuento: Number(descuento.toFixed(2)),
    flete: Number(flete.toFixed(2)),
    total,
    estado_pago: estado,
    es_credito: esCredito,
    saldo_pendiente: saldoPendiente,
    monto_pagado: montoPagado,
    credito_hora: esCredito ? String(raw.credito_hora || '').trim().slice(0, 16) : '',
    credito_fecha: esCredito ? String(raw.credito_fecha || '').trim().slice(0, 16) : '',
    pagos_credito: Array.isArray(raw.pagos_credito) ? raw.pagos_credito : [],
    metodo: estado === 'Pendiente' ? 'Pendiente' : String(raw.metodo || 'Efectivo').slice(0, 40),
    rev: String(raw.rev || Date.now()),
    stockDeducted: true,
  };
}

function getOrderPaidAmount(ord) {
  if (!ord || ord.estado_pago === 'Pendiente' || ord.estado_pago === 'Anulado') return 0;
  if (ord.estado_pago === 'Crédito' || ord.es_credito) {
    if (ord.monto_pagado !== undefined && ord.monto_pagado !== null) {
      return Math.max(0, num(ord.monto_pagado));
    }
    return Math.max(0, num(ord.total) - num(ord.saldo_pendiente));
  }
  return Math.max(0, num(ord.total));
}

function methodColumn(metodo) {
  const m = String(metodo || '').toLowerCase();
  if (m.includes('yape') || m.includes('plin')) return 'sales_yape_plin';
  if (m.includes('transfer')) return 'sales_transfer';
  if (m.includes('tarj')) return 'sales_card';
  return 'sales_cash';
}

/** Suma (sign=+1) o resta (sign=-1) una venta en el turno abierto, dentro de la transacción. */
async function applyToShift(tx, shiftRow, metodo, total, sign) {
  const s = { ...shiftRow };
  const col = methodColumn(metodo);
  s[col] = Math.max(0, num(s[col]) + sign * total);
  const movements = Array.isArray(s.cash_movements) ? s.cash_movements : [];
  const cashIn = movements.filter((m) => m.type === 'in').reduce((a, m) => a + num(m.amount), 0);
  const cashOut = movements.filter((m) => m.type === 'out').reduce((a, m) => a + num(m.amount), 0);
  const expected = Number((num(s.opening_cash) + num(s.sales_cash) + cashIn - cashOut).toFixed(2));
  const count = Math.max(0, num(s.sales_count) + (sign > 0 ? 1 : 0));
  const refunds = Number((num(s.refunds_total) + (sign < 0 ? total : 0)).toFixed(2));
  await tx.$executeRaw`
    UPDATE pos_shifts SET
      sales_cash = ${Number(num(s.sales_cash).toFixed(2))},
      sales_yape_plin = ${Number(num(s.sales_yape_plin).toFixed(2))},
      sales_transfer = ${Number(num(s.sales_transfer).toFixed(2))},
      sales_card = ${Number(num(s.sales_card).toFixed(2))},
      sales_count = ${count},
      refunds_total = ${refunds},
      expected_cash = ${expected}
    WHERE id = ${s.id}`;
}

async function lockStore(tx) {
  const rows = await tx.$queryRaw`SELECT products, orders FROM "StoreData" WHERE id = 1 FOR UPDATE`;
  if (!rows.length) throw new Error('No existe StoreData');
  return {
    products: Array.isArray(rows[0].products) ? rows[0].products : [],
    orders: Array.isArray(rows[0].orders) ? rows[0].orders : [],
  };
}

async function saveStore(tx, products, orders) {
  await tx.$executeRaw`
    UPDATE "StoreData"
    SET products = ${JSON.stringify(products)}::jsonb,
        orders = ${JSON.stringify(orders)}::jsonb,
        "updatedAt" = NOW()
    WHERE id = 1`;
}

/**
 * Registra o actualiza un pedido (venta cobrada, pedido guardado, o edición) de forma atómica:
 * el stock se calcula con la versión del pedido guardada en el servidor, así reintentos y
 * cobros de pedidos guardados nunca descuentan dos veces.
 */
async function commitOrder(rawOrder, session) {
  const incoming = sanitizeOrder(rawOrder);
  return prisma.$transaction(async (tx) => {
    const { products, orders } = await lockStore(tx);
    const idx = orders.findIndex((o) => o && o.id === incoming.id);
    const prev = idx > -1 ? orders[idx] : null;

    if (prev && prev.estado_pago === 'Anulado') {
      throw Object.assign(new Error('Este pedido ya fue anulado y no puede modificarse.'), { status: 409 });
    }
    // Reintento de la misma operación (cola offline): ya aplicado
    if (prev && prev.rev && prev.rev === incoming.rev) {
      return { order: prev, products, warnings: [], duplicate: true };
    }

    // Devolver lo que descontó la versión anterior y descontar la nueva
    if (prev && prev.stockDeducted !== false) applyStock(products, prev.items, +1);
    const warnings = applyStock(products, incoming.items, -1);

    const prevPaidAmt = getOrderPaidAmount(prev);
    const nowPaidAmt = getOrderPaidAmount(incoming);
    const deltaPaid = Number((nowPaidAmt - prevPaidAmt).toFixed(2));

    const shiftRows = await tx.$queryRaw`
      SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE`;
    const shift = shiftRows[0] || null;

    const stored = {
      ...(prev || {}),
      ...incoming,
      folio: prev?.folio || incoming.folio || `PED-${incoming.id}`,
      vendedor: incoming.vendedor || session.nombre,
      turno_id: nowPaidAmt > 0 ? (prev?.turno_id ?? shift?.id ?? null) : (prev?.turno_id ?? null),
      syncedAt: new Date().toISOString(),
    };

    if (shift && deltaPaid > 0.004) {
      await applyToShift(tx, shift, stored.metodo, deltaPaid, +1);
    }

    if (idx > -1) orders[idx] = stored;
    else orders.unshift(stored);

    await saveStore(tx, products, orders);
    return { order: stored, products, warnings };
  }, TX_OPTS);
}

async function voidOrder(orderId) {
  const id = String(orderId || '');
  return prisma.$transaction(async (tx) => {
    const { products, orders } = await lockStore(tx);
    const idx = orders.findIndex((o) => o && o.id === id);
    if (idx === -1) throw Object.assign(new Error('Pedido no encontrado'), { status: 404 });
    const prev = orders[idx];
    if (prev.estado_pago === 'Anulado') return { order: prev, products, duplicate: true };

    // Pedidos antiguos sin marca stockDeducted también descontaron stock al venderse
    if (prev.stockDeducted !== false) applyStock(products, prev.items, +1);

    const paidAmt = getOrderPaidAmount(prev);
    if (paidAmt > 0.004 && prev.turno_id) {
      const shiftRows = await tx.$queryRaw`
        SELECT * FROM pos_shifts WHERE id = ${Number(prev.turno_id)} AND status = 'open' FOR UPDATE`;
      if (shiftRows[0]) await applyToShift(tx, shiftRows[0], prev.metodo, paidAmt, -1);
    }

    const stored = {
      ...prev,
      estado_pago: 'Anulado',
      deliveryStatus: 'Anulado',
      stockDeducted: false,
      voidedAt: new Date().toISOString(),
    };
    orders[idx] = stored;
    await saveStore(tx, products, orders);
    return { order: stored, products };
  }, TX_OPTS);
}

/**
 * Elimina múltiples pedidos de forma atómica.
 * Si restoreStock === true, devuelve al inventario las unidades de los pedidos que no estaban anulados.
 */
async function bulkDeleteOrders(rawIds, restoreStock) {
  if (!Array.isArray(rawIds) || !rawIds.length) {
    throw Object.assign(new Error('No se seleccionaron ventas para eliminar'), { status: 400 });
  }
  const idSet = new Set(rawIds.map((x) => String(x || '').trim()).filter(Boolean));
  if (!idSet.size) {
    throw Object.assign(new Error('IDs inválidos'), { status: 400 });
  }

  return prisma.$transaction(async (tx) => {
    const { products, orders } = await lockStore(tx);
    const toDelete = [];
    const remaining = [];

    for (const o of orders) {
      if (o && idSet.has(String(o.id))) {
        toDelete.push(o);
      } else {
        remaining.push(o);
      }
    }

    if (!toDelete.length) {
      return { deletedCount: 0, products, orders: remaining };
    }

    if (restoreStock) {
      const shiftRows = await tx.$queryRaw`
        SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE`;
      let openShift = shiftRows[0] || null;

      for (const ord of toDelete) {
        if (ord.estado_pago !== 'Anulado' && ord.stockDeducted !== false) {
          applyStock(products, ord.items, +1);
        }
        const paidAmt = getOrderPaidAmount(ord);
        if (paidAmt > 0.004 && openShift && ord.turno_id && Number(ord.turno_id) === Number(openShift.id)) {
          await applyToShift(tx, openShift, ord.metodo, paidAmt, -1);
          const refreshed = await tx.$queryRaw`SELECT * FROM pos_shifts WHERE id = ${openShift.id}`;
          openShift = refreshed[0] || openShift;
        }
      }
    }

    await saveStore(tx, products, remaining);
    return { deletedCount: toDelete.length, products, orders: remaining };
  }, TX_OPTS);
}

async function payCreditOrder(body, session) {
  const id = String(body.id || '').trim();
  if (!id) throw Object.assign(new Error('ID de pedido inválido'), { status: 400 });
  const reqAmount = Math.max(0, Number(num(body.amount).toFixed(2)));
  if (reqAmount <= 0) throw Object.assign(new Error('El monto a cobrar debe ser mayor a S/ 0.00'), { status: 400 });
  const metodo = String(body.metodo || 'Efectivo').trim().slice(0, 40);

  return prisma.$transaction(async (tx) => {
    const { products, orders } = await lockStore(tx);
    const idx = orders.findIndex((o) => o && String(o.id) === id);
    if (idx === -1) throw Object.assign(new Error('Pedido no encontrado'), { status: 404 });
    const prev = orders[idx];
    if (prev.estado_pago === 'Anulado') {
      throw Object.assign(new Error('No se puede cobrar un pedido anulado'), { status: 409 });
    }

    const total = Math.max(0, num(prev.total));
    const currentSaldo = prev.saldo_pendiente !== undefined
      ? Math.max(0, num(prev.saldo_pendiente))
      : Math.max(0, total - getOrderPaidAmount(prev));

    if (currentSaldo <= 0.004) {
      return { order: prev, products, abono: 0 };
    }

    const abono = Number(Math.min(currentSaldo, reqAmount).toFixed(2));
    const nuevoSaldo = Number(Math.max(0, currentSaldo - abono).toFixed(2));
    const nuevoPagado = Number(Math.min(total, total - nuevoSaldo).toFixed(2));
    const nowComplete = nuevoSaldo <= 0.004;

    const shiftRows = await tx.$queryRaw`
      SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1 FOR UPDATE`;
    const shift = shiftRows[0] || null;

    if (shift && abono > 0) {
      await applyToShift(tx, shift, metodo, abono, +1);
    }

    const pagosHist = Array.isArray(prev.pagos_credito) ? [...prev.pagos_credito] : [];
    pagosHist.push({
      id: 'ab_' + Date.now(),
      monto: abono,
      metodo,
      cobradoPor: session.nombre,
      fecha: new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' }),
      timestamp: new Date().toISOString(),
    });

    const stored = {
      ...prev,
      es_credito: true,
      saldo_pendiente: nowComplete ? 0 : nuevoSaldo,
      monto_pagado: nowComplete ? total : nuevoPagado,
      estado_pago: nowComplete ? 'Pagado' : 'Crédito',
      pagos_credito: pagosHist,
      turno_id: prev.turno_id ?? shift?.id ?? null,
      syncedAt: new Date().toISOString(),
    };

    orders[idx] = stored;
    await saveStore(tx, products, orders);
    return { order: stored, products, abono };
  }, TX_OPTS);
}

async function saveMonthlyArchive(body, session) {
  const monthKey = String(body.monthKey || '').trim();
  if (!/^(DAY:\d{4}-\d{2}-\d{2}|WEEK:\d{4}-\d{2}-\d{2}|\d{4}-(0[1-9]|1[0-2])|YEAR:\d{4})$/.test(monthKey)) {
    throw Object.assign(new Error('Periodo inválido'), { status: 400 });
  }
  const monthLabel = String(body.monthLabel || monthKey).trim().slice(0, 90);
  const incomingOrders = Array.isArray(body.orders) ? body.orders : [];

  // Combinar con cualquier respaldo previo de ese mismo mes (por id de pedido) para no perder ventas ya borradas del listado activo
  const existingRows = await prisma.$queryRaw`
    SELECT orders_snapshot FROM pos_monthly_archives WHERE month_key = ${monthKey} LIMIT 1`;
  const prevOrders = Array.isArray(existingRows[0]?.orders_snapshot) ? existingRows[0].orders_snapshot : [];

  const mergedMap = new Map();
  for (const o of prevOrders) {
    if (o && o.id) mergedMap.set(String(o.id), o);
  }
  for (const o of incomingOrders) {
    if (o && o.id) mergedMap.set(String(o.id), o);
  }

  const allOrders = Array.from(mergedMap.values());
  const validOrders = allOrders.filter((o) => o.estado_pago !== 'Anulado');

  const ordersCount = validOrders.length;
  let grossSales = 0;
  let totalCost = 0;
  const paymentBreakdown = { Efectivo: 0, 'Yape / Plin': 0, Transferencia: 0, Tarjeta: 0, Pendiente: 0 };

  for (const o of validOrders) {
    const tot = num(o.total);
    grossSales += tot;
    for (const it of o.items || []) {
      totalCost += num(it.costo) * num(it.qty);
    }
    const m = String(o.metodo || 'Efectivo');
    const mLow = m.toLowerCase();
    if (mLow.includes('yape') || mLow.includes('plin')) paymentBreakdown['Yape / Plin'] += tot;
    else if (mLow.includes('transfer')) paymentBreakdown.Transferencia += tot;
    else if (mLow.includes('tarj')) paymentBreakdown.Tarjeta += tot;
    else if (mLow.includes('pend')) paymentBreakdown.Pendiente += tot;
    else paymentBreakdown.Efectivo += tot;
  }

  grossSales = Number(grossSales.toFixed(2));
  totalCost = Number(totalCost.toFixed(2));
  const netProfit = Number((grossSales - totalCost).toFixed(2));

  await prisma.$executeRaw`
    INSERT INTO pos_monthly_archives (
      month_key, month_label, orders_count, gross_sales, total_cost, net_profit,
      payment_breakdown, orders_snapshot, saved_by, saved_at
    ) VALUES (
      ${monthKey}, ${monthLabel}, ${ordersCount}, ${grossSales}, ${totalCost}, ${netProfit},
      ${JSON.stringify(paymentBreakdown)}::jsonb, ${JSON.stringify(allOrders)}::jsonb, ${session.nombre}, NOW()
    )
    ON CONFLICT (month_key) DO UPDATE SET
      month_label = EXCLUDED.month_label,
      orders_count = EXCLUDED.orders_count,
      gross_sales = EXCLUDED.gross_sales,
      total_cost = EXCLUDED.total_cost,
      net_profit = EXCLUDED.net_profit,
      payment_breakdown = EXCLUDED.payment_breakdown,
      orders_snapshot = EXCLUDED.orders_snapshot,
      saved_by = EXCLUDED.saved_by,
      saved_at = NOW()`;
}

async function loadState(session) {
  const [openRows, historyRows, discountRows, settingRows, archiveRows, expenseRows] = await Promise.all([
    prisma.$queryRaw`
      SELECT * FROM pos_shifts
      WHERE status = 'open'
      ORDER BY opened_at DESC
      LIMIT 1`,
    prisma.$queryRaw`
      SELECT * FROM pos_shifts
      WHERE status = 'closed'
      ORDER BY closed_at DESC
      LIMIT 25`,
    prisma.$queryRaw`
      SELECT id, nombre, tipo, valor, activo, created_at
      FROM pos_discounts
      ORDER BY id ASC`,
    prisma.$queryRaw`
      SELECT * FROM pos_settings
      WHERE id = 1
      LIMIT 1`,
    prisma.$queryRaw`
      SELECT month_key, month_label, orders_count, gross_sales, total_cost, net_profit, payment_breakdown, saved_by, saved_at
      FROM pos_monthly_archives
      ORDER BY month_key DESC`,
    prisma.$queryRaw`
      SELECT id, expense_date, category, description, amount, created_by, created_at
      FROM pos_expenses
      ORDER BY expense_date DESC, id DESC
      LIMIT 500`,
  ]);

  return {
    session,
    activeShift: openRows.length ? mapShift(openRows[0]) : null,
    shiftHistory: historyRows.map(mapShift),
    discounts: discountRows.map((d) => ({
      id: d.id,
      nombre: d.nombre,
      tipo: d.tipo,
      valor: Number(d.valor) || 0,
      activo: Boolean(d.activo),
    })),
    settings: mapSettings(settingRows[0]),
    monthlyArchives: archiveRows.map((a) => ({
      monthKey: a.month_key,
      monthLabel: a.month_label,
      ordersCount: Number(a.orders_count) || 0,
      grossSales: Number(a.gross_sales) || 0,
      totalCost: Number(a.total_cost) || 0,
      netProfit: Number(a.net_profit) || 0,
      paymentBreakdown: a.payment_breakdown || {},
      savedBy: a.saved_by || '',
      savedAt: a.saved_at,
    })),
    expenses: expenseRows.map((e) => ({
      id: e.id,
      expenseDate: e.expense_date,
      category: e.category || 'Viáticos',
      description: e.description || '',
      amount: Number(e.amount) || 0,
      createdBy: e.created_by || '',
      createdAt: e.created_at,
    })),
  };
}

export async function GET(request) {
  try {
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: 'NO_AUTORIZADO' }, { status: 401 });
    }
    await ensurePosTables();
    const state = await loadState(session);
    return NextResponse.json(state);
  } catch (error) {
    console.error('GET /api/pos error:', error);
    return NextResponse.json({ error: error.message || 'Error interno' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const session = await resolveSession(request);
    if (!session) {
      return NextResponse.json({ error: 'NO_AUTORIZADO' }, { status: 401 });
    }
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'SIN_PERMISO' }, { status: 403 });
    }

    await ensurePosTables();
    const body = await request.json();
    const action = body?.action;

    if (action === 'open_shift') {
      const existing = await prisma.$queryRaw`SELECT id FROM pos_shifts WHERE status = 'open' LIMIT 1`;
      if (existing.length > 0) {
        return NextResponse.json({ error: 'Ya existe un turno abierto.' }, { status: 400 });
      }
      const openingCash = Math.max(0, Number(body.openingCash) || 0);
      const notes = String(body.notes || '').slice(0, 300);
      await prisma.$executeRaw`
        INSERT INTO pos_shifts (user_name, status, opened_at, opening_cash, expected_cash, notes)
        VALUES (${session.nombre}, 'open', NOW(), ${openingCash}, ${openingCash}, ${notes})`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'cash_movement') {
      const openRows = await prisma.$queryRaw`
        SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`;
      if (!openRows.length) {
        return NextResponse.json({ error: 'No hay un turno abierto.' }, { status: 400 });
      }
      const shift = openRows[0];
      const type = body.type === 'out' ? 'out' : 'in';
      const amount = Math.max(0, Number(body.amount) || 0);
      if (amount <= 0) {
        return NextResponse.json({ error: 'El monto debe ser mayor a 0.' }, { status: 400 });
      }
      const reason = String(body.reason || (type === 'in' ? 'Ingreso de efectivo' : 'Salida de efectivo')).trim().slice(0, 160);
      const movements = Array.isArray(shift.cash_movements) ? [...shift.cash_movements] : [];
      movements.push({
        id: 'mov_' + Date.now(),
        type,
        amount: Number(amount.toFixed(2)),
        reason,
        user: session.nombre,
        timestamp: new Date().toISOString(),
      });

      const cashIn = movements.filter((m) => m.type === 'in').reduce((s, m) => s + (Number(m.amount) || 0), 0);
      const cashOut = movements.filter((m) => m.type === 'out').reduce((s, m) => s + (Number(m.amount) || 0), 0);
      const expectedCash = Number(((Number(shift.opening_cash) || 0) + (Number(shift.sales_cash) || 0) + cashIn - cashOut).toFixed(2));

      await prisma.$executeRaw`
        UPDATE pos_shifts
        SET cash_movements = ${JSON.stringify(movements)}::jsonb,
            expected_cash = ${expectedCash}
        WHERE id = ${shift.id}`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'commit_order') {
      const result = await commitOrder(body.order, session);
      return NextResponse.json({ success: true, ...result, ...(await loadState(session)) });
    }

    if (action === 'void_order') {
      const result = await voidOrder(body.id);
      return NextResponse.json({ success: true, ...result, ...(await loadState(session)) });
    }

    if (action === 'pay_credit') {
      const result = await payCreditOrder(body, session);
      return NextResponse.json({ success: true, ...result, ...(await loadState(session)) });
    }

    if (action === 'bulk_delete_orders') {
      const result = await bulkDeleteOrders(body.ids, Boolean(body.restoreStock));
      return NextResponse.json({ success: true, ...result, ...(await loadState(session)) });
    }

    if (action === 'save_monthly_archive') {
      await saveMonthlyArchive(body, session);
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'get_monthly_archive') {
      const mk = String(body.monthKey || '').trim();
      const rows = await prisma.$queryRaw`
        SELECT * FROM pos_monthly_archives WHERE month_key = ${mk} LIMIT 1`;
      if (!rows.length) {
        return NextResponse.json({ error: 'Archivo mensual no encontrado' }, { status: 404 });
      }
      return NextResponse.json({
        success: true,
        archive: {
          monthKey: rows[0].month_key,
          monthLabel: rows[0].month_label,
          ordersCount: Number(rows[0].orders_count) || 0,
          grossSales: Number(rows[0].gross_sales) || 0,
          totalCost: Number(rows[0].total_cost) || 0,
          netProfit: Number(rows[0].net_profit) || 0,
          paymentBreakdown: rows[0].payment_breakdown || {},
          orders: Array.isArray(rows[0].orders_snapshot) ? rows[0].orders_snapshot : [],
          savedBy: rows[0].saved_by || '',
          savedAt: rows[0].saved_at,
        },
      });
    }

    if (action === 'delete_monthly_archive') {
      const mk = String(body.monthKey || '').trim();
      await prisma.$executeRaw`DELETE FROM pos_monthly_archives WHERE month_key = ${mk}`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'record_sale') {
      const openRows = await prisma.$queryRaw`
        SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`;
      if (!openRows.length) {
        return NextResponse.json({ success: true, skipped: true, ...(await loadState(session)) });
      }
      const shift = openRows[0];
      const total = Math.max(0, Number(body.total) || 0);
      const metodoRaw = String(body.metodo || 'Efectivo').toLowerCase();

      let salesCash = Number(shift.sales_cash) || 0;
      let salesYape = Number(shift.sales_yape_plin) || 0;
      let salesTransfer = Number(shift.sales_transfer) || 0;
      let salesCard = Number(shift.sales_card) || 0;

      if (metodoRaw.includes('yape') || metodoRaw.includes('plin')) {
        salesYape += total;
      } else if (metodoRaw.includes('transfer')) {
        salesTransfer += total;
      } else if (metodoRaw.includes('tarj')) {
        salesCard += total;
      } else {
        salesCash += total;
      }

      const movements = Array.isArray(shift.cash_movements) ? shift.cash_movements : [];
      const cashIn = movements.filter((m) => m.type === 'in').reduce((s, m) => s + (Number(m.amount) || 0), 0);
      const cashOut = movements.filter((m) => m.type === 'out').reduce((s, m) => s + (Number(m.amount) || 0), 0);
      const expectedCash = Number(((Number(shift.opening_cash) || 0) + salesCash + cashIn - cashOut).toFixed(2));

      await prisma.$executeRaw`
        UPDATE pos_shifts
        SET sales_cash = ${Number(salesCash.toFixed(2))},
            sales_yape_plin = ${Number(salesYape.toFixed(2))},
            sales_transfer = ${Number(salesTransfer.toFixed(2))},
            sales_card = ${Number(salesCard.toFixed(2))},
            sales_count = ${(Number(shift.sales_count) || 0) + 1},
            expected_cash = ${expectedCash}
        WHERE id = ${shift.id}`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'record_refund') {
      const openRows = await prisma.$queryRaw`
        SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`;
      if (!openRows.length) {
        return NextResponse.json({ success: true, skipped: true, ...(await loadState(session)) });
      }
      const shift = openRows[0];
      const total = Math.max(0, Number(body.total) || 0);
      const metodoRaw = String(body.metodo || 'Efectivo').toLowerCase();

      let salesCash = Number(shift.sales_cash) || 0;
      let salesYape = Number(shift.sales_yape_plin) || 0;
      let salesTransfer = Number(shift.sales_transfer) || 0;
      let salesCard = Number(shift.sales_card) || 0;

      if (metodoRaw.includes('yape') || metodoRaw.includes('plin')) {
        salesYape = Math.max(0, salesYape - total);
      } else if (metodoRaw.includes('transfer')) {
        salesTransfer = Math.max(0, salesTransfer - total);
      } else if (metodoRaw.includes('tarj')) {
        salesCard = Math.max(0, salesCard - total);
      } else {
        salesCash = Math.max(0, salesCash - total);
      }

      const movements = Array.isArray(shift.cash_movements) ? shift.cash_movements : [];
      const cashIn = movements.filter((m) => m.type === 'in').reduce((s, m) => s + (Number(m.amount) || 0), 0);
      const cashOut = movements.filter((m) => m.type === 'out').reduce((s, m) => s + (Number(m.amount) || 0), 0);
      const expectedCash = Number(((Number(shift.opening_cash) || 0) + salesCash + cashIn - cashOut).toFixed(2));
      const refundsTotal = Number(((Number(shift.refunds_total) || 0) + total).toFixed(2));

      await prisma.$executeRaw`
        UPDATE pos_shifts
        SET sales_cash = ${Number(salesCash.toFixed(2))},
            sales_yape_plin = ${Number(salesYape.toFixed(2))},
            sales_transfer = ${Number(salesTransfer.toFixed(2))},
            sales_card = ${Number(salesCard.toFixed(2))},
            refunds_total = ${refundsTotal},
            expected_cash = ${expectedCash}
        WHERE id = ${shift.id}`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'close_shift') {
      const openRows = await prisma.$queryRaw`
        SELECT * FROM pos_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`;
      if (!openRows.length) {
        return NextResponse.json({ error: 'No hay turno abierto para cerrar.' }, { status: 400 });
      }
      const shift = openRows[0];
      const mapped = mapShift(shift);
      const actualCash = Math.max(0, Number(body.actualCash) || 0);
      const difference = Number((actualCash - mapped.expectedCash).toFixed(2));
      const notes = String(body.notes ?? shift.notes ?? '').slice(0, 400);

      await prisma.$executeRaw`
        UPDATE pos_shifts
        SET status = 'closed',
            closed_at = NOW(),
            expected_cash = ${mapped.expectedCash},
            actual_cash = ${actualCash},
            difference = ${difference},
            notes = ${notes}
        WHERE id = ${shift.id}`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'save_discount') {
      const nombre = String(body.nombre || '').trim().slice(0, 80);
      if (!nombre) {
        return NextResponse.json({ error: 'El nombre del descuento es obligatorio.' }, { status: 400 });
      }
      const tipo = body.tipo === 'fixed' ? 'fixed' : 'percent';
      const valor = Math.max(0, Number(body.valor) || 0);
      const activo = body.activo !== false;

      if (body.id) {
        const idNum = parseInt(body.id, 10);
        await prisma.$executeRaw`
          UPDATE pos_discounts
          SET nombre = ${nombre}, tipo = ${tipo}, valor = ${valor}, activo = ${activo}
          WHERE id = ${idNum}`;
      } else {
        await prisma.$executeRaw`
          INSERT INTO pos_discounts (nombre, tipo, valor, activo)
          VALUES (${nombre}, ${tipo}, ${valor}, ${activo})`;
      }
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'delete_discount') {
      const idNum = parseInt(body.id, 10);
      if (Number.isFinite(idNum)) {
        await prisma.$executeRaw`DELETE FROM pos_discounts WHERE id = ${idNum}`;
      }
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'save_expense') {
      const expenseDate = String(body.expenseDate || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) {
        return NextResponse.json({ error: 'Fecha de gasto inválida (use YYYY-MM-DD).' }, { status: 400 });
      }
      const category = String(body.category || 'Viáticos').trim().slice(0, 60) || 'Viáticos';
      const description = String(body.description || '').trim().slice(0, 180);
      const amount = Number((Math.max(0, num(body.amount))).toFixed(2));
      if (amount <= 0) {
        return NextResponse.json({ error: 'El monto del gasto debe ser mayor a S/ 0.00.' }, { status: 400 });
      }
      await prisma.$executeRaw`
        INSERT INTO pos_expenses (expense_date, category, description, amount, created_by)
        VALUES (${expenseDate}, ${category}, ${description}, ${amount}, ${session.nombre})`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'delete_expense') {
      const idNum = parseInt(body.id, 10);
      if (Number.isFinite(idNum)) {
        await prisma.$executeRaw`DELETE FROM pos_expenses WHERE id = ${idNum}`;
      }
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    if (action === 'save_settings') {
      const printerWidth = body.printerWidth === '58mm' ? '58mm' : '80mm';
      const businessName = String(body.businessName || 'DAA LOGISTICS').trim().slice(0, 80);
      const businessSubtitle = String(body.businessSubtitle || '').trim().slice(0, 120);
      const receiptFooter = String(body.receiptFooter || '').trim().slice(0, 200);
      const autoPrint = Boolean(body.autoPrint);

      await prisma.$executeRaw`
        INSERT INTO pos_settings (id, printer_width, business_name, business_subtitle, receipt_footer, auto_print, updated_at)
        VALUES (1, ${printerWidth}, ${businessName}, ${businessSubtitle}, ${receiptFooter}, ${autoPrint}, NOW())
        ON CONFLICT (id) DO UPDATE SET
          printer_width = EXCLUDED.printer_width,
          business_name = EXCLUDED.business_name,
          business_subtitle = EXCLUDED.business_subtitle,
          receipt_footer = EXCLUDED.receipt_footer,
          auto_print = EXCLUDED.auto_print,
          updated_at = NOW()`;
      return NextResponse.json({ success: true, ...(await loadState(session)) });
    }

    return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 });
  } catch (error) {
    console.error('POST /api/pos error:', error);
    const status = error.status || (/inválid|no tiene|Demasiados/.test(error.message || '') ? 400 : 500);
    return NextResponse.json({ error: error.message || 'Error interno' }, { status });
  }
}
