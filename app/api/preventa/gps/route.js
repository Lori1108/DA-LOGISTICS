// =============================================================================
// API GPS EN SEGUNDO PLANO (24/7) - Compatible con Traccar Client / GPSLogger
//   GET  /api/preventa/gps?id=preventa1&key=<token>&lat=-7.06&lon=-76.58
//   POST /api/preventa/gps?id=preventa1&key=<token>&lat=-7.06&lon=-76.58
//   (también soporta JSON body { id, key, lat, lon/lng })
//
// Permite que el celular del preventista envíe su ubicación en tiempo real
// aunque cierre el navegador o bloquee la pantalla.
// =============================================================================
import { NextResponse } from 'next/server';
import {
  prisma,
  ensureTables,
  VENDEDORES,
  hoyLima,
  verificarGpsToken,
} from '../../../../lib/preventa';

export const dynamic = 'force-dynamic';

function parseCoord(v, max) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

async function handleGps(request) {
  try {
    const url = new URL(request.url);
    const sp = url.searchParams;

    let body = {};
    if (request.method === 'POST') {
      const ct = request.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        body = await request.json().catch(() => ({}));
      } else if (ct.includes('application/x-www-form-urlencoded')) {
        const txt = await request.text().catch(() => '');
        const form = new URLSearchParams(txt);
        body = Object.fromEntries(form.entries());
      }
    }

    const rawId = sp.get('id') || sp.get('vendedor') || body.id || body.vendedor || '';
    const vendedorId = String(rawId).trim().toLowerCase();
    const key = String(sp.get('key') || body.key || '').trim();

    if (!VENDEDORES[vendedorId] || !verificarGpsToken(vendedorId, key)) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    // Soportar lat/lon/lng tanto de OsmAnd/Traccar como de GPSLogger o OwnTracks
    const lat = parseCoord(
      sp.get('lat') ?? body.lat ?? body.location?.coords?.latitude,
      90
    );
    const lng = parseCoord(
      sp.get('lon') ?? sp.get('lng') ?? body.lon ?? body.lng ?? body.location?.coords?.longitude,
      180
    );

    if (lat === null || lng === null || (lat === 0 && lng === 0)) {
      return NextResponse.json({ error: 'Coordenadas inválidas' }, { status: 400 });
    }

    await ensureTables();
    const fecha = hoyLima();

    await prisma.$executeRaw`
      INSERT INTO preventa_gps (vendedor_id, fecha, lat, lng, created_at)
      SELECT ${vendedorId}, ${fecha}, ${lat}, ${lng}, (now() AT TIME ZONE 'UTC')
      WHERE NOT EXISTS (
        SELECT 1 FROM preventa_gps
        WHERE vendedor_id = ${vendedorId} AND fecha = ${fecha}
          AND created_at > (now() AT TIME ZONE 'UTC') - interval '10 seconds')`;

    return NextResponse.json({ ok: true, vendedorId, fecha });
  } catch (e) {
    console.error('API /api/preventa/gps error:', e);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

export async function GET(request) {
  return handleGps(request);
}

export async function POST(request) {
  return handleGps(request);
}
