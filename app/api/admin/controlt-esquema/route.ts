import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { controltClient } from '@/lib/controlt-service';
import { normalizarTexto, elegirNovedadEnRuta } from '@/lib/fleet-repository';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/controlt-esquema  (solo ADMIN)
 * Diagnóstico: lista los CAMPOS reales que devuelve cada endpoint de ControlT, con un
 * ejemplo enmascarado (sin nombres, teléfonos ni documentos). Sirve para diseñar reglas
 * de monitoreo sobre datos que realmente existen.
 */

const SENSIBLE = /(name|nombre|driver|conductor|phone|tel|document|cedula|email|correo|identification)/i;
/** Campos de usuarios internos (despachador, revisor, creador): se muestran si son correos corporativos. */
const CAMPO_USUARIO = /(user|usuario|despach|dispatch|creat|coordin|attended|review|assign)/i;
const CAMPO_CONDUCTOR = /(driver|conductor)/i;

/** Campo de un usuario interno de la empresa (despachador, revisor, quien atendió): se muestra al admin. */
function esCorreoInterno(clave: string, valor: any): boolean {
  return CAMPO_USUARIO.test(clave) && !CAMPO_CONDUCTOR.test(clave) && typeof valor === 'string';
}

function describir(valor: any, clave: string): string {
  if (valor === null || valor === undefined) return 'null';
  if (Array.isArray(valor)) return `array[${valor.length}]`;
  const tipo = typeof valor;
  if (tipo === 'object') return `object{${Object.keys(valor).slice(0, 12).join(',')}}`;
  if (esCorreoInterno(clave, valor)) return valor.trim() === '' ? `${tipo}: (vacío)` : `${tipo}: ${valor}`;
  if (tipo === 'string' && String(valor).trim() === '') return 'string: (vacío)';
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

/** Recorre un objeto anidado (hasta 3 niveles) y devuelve ruta → descripción enmascarada. */
function aplanar(valor: any, ruta = '', nivel = 0, salida: Record<string, string> = {}): Record<string, string> {
  if (nivel > 3 || Object.keys(salida).length > 150) return salida;
  if (Array.isArray(valor)) {
    salida[ruta || '(raíz)'] = `array[${valor.length}]`;
    if (valor.length > 0) aplanar(valor[0], `${ruta}[0]`, nivel + 1, salida);
    return salida;
  }
  if (valor && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor)) {
      const r = ruta ? `${ruta}.${k}` : k;
      if (v && typeof v === 'object') aplanar(v, r, nivel + 1, salida);
      else salida[r] = describir(v, k);
    }
    return salida;
  }
  salida[ruta || '(raíz)'] = describir(valor, ruta);
  return salida;
}

/** Valores de campos de usuario interno encontrados en cualquier nivel (para ubicar al despachador). */
function usuariosInternos(valor: any, ruta = '', nivel = 0, salida: Record<string, string> = {}): Record<string, string> {
  if (nivel > 4) return salida;
  if (Array.isArray(valor)) {
    valor.slice(0, 5).forEach((v, i) => usuariosInternos(v, `${ruta}[${i}]`, nivel + 1, salida));
  } else if (valor && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor)) {
      const r = ruta ? `${ruta}.${k}` : k;
      if (v && typeof v === 'object') usuariosInternos(v, r, nivel + 1, salida);
      else if (esCorreoInterno(k, v)) salida[r] = String(v).trim() === '' ? '(vacío)' : String(v);
    }
  }
  return salida;
}

function lista(data: any): any[] {
  const l = data?.result || data?.data?.records || (Array.isArray(data) ? data : []);
  return Array.isArray(l) ? l : [];
}

export async function GET(request: Request) {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  if (!controltClient.isConfigured()) {
    return NextResponse.json({ success: false, error: 'ControlT no configurado' }, { status: 503 });
  }

  const salida: Record<string, any> = {};
  try {
    const viajes = await controltClient.getSummaryTrips(5, 1);
    const lv = lista(viajes);

    // --- Despachador: DetailsAlarm por viaje, comparado con el campo username del resumen ---
    const idPedido = new URL(request.url).searchParams.get('id');
    const muestra = await controltClient.getSummaryTrips(50, 1);
    const lm = lista(muestra);
    const conteoUsername: Record<string, number> = {};
    for (const v of lm) {
      const u = typeof v?.username === 'string' && v.username.trim() !== '' ? v.username : '(vacío)';
      conteoUsername[u] = (conteoUsername[u] || 0) + 1;
    }
    const ids: string[] = idPedido
      ? [idPedido.replace(/[^0-9]/g, '')]
      : lm.slice(0, 3).map((v) => String(v.id_monitoring_order)).filter(Boolean);
    const detalles = [];
    for (const id of ids) {
      const det = await controltClient.getAlarmDetails(id);
      const delResumen = lm.find((v) => String(v.id_monitoring_order) === id);
      detalles.push({
        idMonitoringOrder: id,
        viaje: delResumen?.trip_number ?? null,
        usernameEnResumen: typeof delResumen?.username === 'string' ? delResumen.username || '(vacío)' : null,
        usuariosEnDetalle: usuariosInternos(det),
        fechasEnDetalle: Object.fromEntries(
          Object.entries(aplanar(det)).filter(([k, v]) => /(date|fecha|load|unload|cargue|descargue|appointment|cita)/i.test(k) && v !== 'null')
        ),
        campos: aplanar(det),
      });
    }
    salida.despachador = {
      nota: 'usuariosEnDetalle: correos internos de DetailsAlarm (compáralos con usernameEnResumen). fechasEnDetalle: fechas de cargue/descargue (se piden con Time-Zone -05:00).',
      usernameEnResumen_primeros50: conteoUsername,
      detalleAlarmaPorViaje: detalles,
    };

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

    // Catálogo de una LLAMADA DE SEGUIMIENTO (cada tipo de alarma tiene su propio catálogo)
    const todasAlarmas = lista(await controltClient.getAlarmsToAttend(100, 1));
    const seguimiento = todasAlarmas.find((a: any) => normalizarTexto(a?.alarm_name).includes('SEGUIMIENTO')) || la[0];
    const idAlarma = seguimiento?.id_monitoring_orders_alarm ?? seguimiento?.id_monitoring_order_alarm;
    if (idAlarma) {
      const novedades = await controltClient.getNoveltiesByAlarm(idAlarma);
      const ln = lista(novedades);
      // El catálogo de novedades no es sensible: se devuelve completo para conocer IDs y códigos
      const elegida = seguimiento ? await elegirNovedadEnRuta(seguimiento) : null;
      salida.catalogo_novedades = {
        alarmaConsultada: { id: String(idAlarma), tipo: seguimiento?.alarm_name ?? null },
        novedadQueUsaraElPiloto: elegida,
        registros: ln.length,
        enRuta: ln.filter((n: any) => normalizarTexto(n?.name).startsWith('EN RUTA')),
        items: ln.slice(0, 100).map((n: any) => ({ idNovelty: n.idNovelty, name: n.name, code: n.code })),
        crudoSiNoEsLista: ln.length ? undefined : novedades,
      };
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
