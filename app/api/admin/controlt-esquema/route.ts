import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { controltClient } from '@/lib/controlt-service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/controlt-esquema  (solo ADMIN)
 * Diagnóstico: lista los CAMPOS reales que devuelve cada endpoint de ControlT, con un
 * ejemplo enmascarado (sin nombres, teléfonos ni documentos). Sirve para diseñar reglas
 * de monitoreo sobre datos que realmente existen.
 */

const SENSIBLE = /(name|nombre|driver|conductor|phone|tel|document|cedula|email|correo|identification)/i;

function describir(valor: any, clave: string): string {
  if (valor === null || valor === undefined) return 'null';
  if (Array.isArray(valor)) return `array[${valor.length}]`;
  const tipo = typeof valor;
  if (tipo === 'object') return `object{${Object.keys(valor).slice(0, 12).join(',')}}`;
  if (SENSIBLE.test(clave)) return `${tipo} (oculto)`;
  const s = String(valor);
  return `${tipo}: ${s.length > 60 ? s.slice(0, 60) + '…' : s}`;
}

function esquema(lista: any[]): Record<string, string> {
  const campos: Record<string, string> = {};
  for (const item of lista.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    for (const [k, v] of Object.entries(item)) {
      // Preferir un ejemplo no nulo
      if (!(k in campos) || campos[k] === 'null') campos[k] = describir(v, k);
    }
  }
  return campos;
}

function lista(data: any): any[] {
  const l = data?.result || data?.data?.records || (Array.isArray(data) ? data : []);
  return Array.isArray(l) ? l : [];
}

export async function GET() {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  if (!controltClient.isConfigured()) {
    return NextResponse.json({ success: false, error: 'ControlT no configurado' }, { status: 503 });
  }

  const salida: Record<string, any> = {};
  try {
    const viajes = await controltClient.getSummaryTrips(5, 1);
    const lv = lista(viajes);
    salida.viajes_resumeForUI = { info: viajes?.info ?? null, registros: lv.length, campos: esquema(lv) };

    const alarmas = await controltClient.getAlarmsToAttend(5, 1);
    const la = lista(alarmas);
    salida.alarmas_pendientes_attendForUI = { info: alarmas?.info ?? null, registros: la.length, campos: esquema(la) };

    const atendidas = await controltClient.getAttendedAlarms(5, 1, '');
    const lat = lista(atendidas);
    salida.alarmas_atendidas = { registros: lat.length, campos: esquema(lat) };

    const idViaje = lv[0]?.id_monitoring_order;
    if (idViaje) {
      const bitacora = await controltClient.getTripBinnacle(idViaje, 10, 1);
      const lb = lista(bitacora);
      salida.bitacora_viaje = { registros: lb.length, campos: esquema(lb), crudoSiNoEsLista: lb.length ? undefined : describir(bitacora, 'bitacora') };
    }

    const idAlarma = la[0]?.id_monitoring_orders_alarm ?? la[0]?.id_monitoring_order_alarm;
    if (idAlarma) {
      const novedades = await controltClient.getNoveltiesByAlarm(idAlarma);
      const ln = lista(novedades);
      // El catálogo de novedades no es sensible: se devuelve completo para conocer IDs y códigos
      salida.catalogo_novedades = { registros: ln.length, items: ln.slice(0, 40), crudoSiNoEsLista: ln.length ? undefined : novedades };
    }

    const placa = lv[0]?.license_plate;
    if (placa) {
      const gps = await controltClient.getCurrentPosition(placa);
      salida.posicion_gps = { campos: gps && typeof gps === 'object' ? esquema([gps?.result ?? gps]) : describir(gps, 'gps') };
    }

    return NextResponse.json({ success: true, generado: new Date().toISOString(), ...salida });
  } catch (err: any) {
    console.error('[controlt-esquema]', err);
    return NextResponse.json({ success: false, error: err.message, parcial: salida }, { status: 500 });
  }
}
