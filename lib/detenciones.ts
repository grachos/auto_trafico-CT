/**
 * DETENCIONES Y TRAZABILIDAD (requerimientos 1.3, 2.1 y 2.3)
 *
 * ControlT entrega en el resumen de viajes la última posición GPS (latitude/longitude), la hora de ese
 * reporte (latest_gps_report, UTC) y el último evento (p. ej. «Entrada a zona prohibida - ZONA PROHIBIDA EL COPEY»).
 * La velocidad del resumen siempre viene en 0, así que el movimiento se deduce comparando la posición
 * entre ciclos del cron (cada 5 min):
 *  - Si el vehículo se desplazó más de RADIO metros → en movimiento; se cierra la detención abierta.
 *  - Si sigue dentro del radio → detenido desde el primer reporte en ese punto (hora GPS).
 *
 * Con eso:
 *  1.3  Detención en zona prohibida: detenido ≥ N min con el último evento de ControlT dentro de una zona prohibida.
 *       Se avisa una vez y se registra coordenadas, ubicación, inicio y duración (al cerrar).
 *  2.1  Sin trazabilidad: viaje en tránsito sin reportar posición hace más de N min (no aplica en pernocte).
 *  2.3  Recurrencia: toda detención ≥ N min queda registrada (vehículo, conductor, punto). Se avisa cuando un
 *       viaje acumula muchas detenciones en pocas horas y se marca la reincidencia en zonas prohibidas.
 * Los umbrales se pueden ajustar en configuracion_sistema (claves en CONFIG).
 */
import type { Pool } from 'mysql2/promise';
import { getMySqlPool, getConfiguracion } from './db';
import { normalizarTexto, parseFechaControlT, formatoDuracion } from './fleet-repository';
import { controltClient } from './controlt-service';
import { destinoDeViaje, enviarADestino, type DestinoAlerta } from './notificaciones';

const CONFIG = {
  detencionMin: ['detencion_minutos', 5],
  sinGpsMin: ['sin_gps_minutos', 5],
  radioM: ['detencion_radio_metros', 200],
  recurrenciaParadas: ['recurrencia_paradas', 4],
  recurrenciaHoras: ['recurrencia_horas', 6],
} as const;

const MAX_LINEAS_POR_SECCION = 12;
/** Si el GPS no reportó en este tiempo no se puede afirmar que el vehículo esté detenido o en movimiento. */
const GPS_VIGENTE_MIN = 20;

export type TipoDetencion = 'DETENCION' | 'DETENCION_PROHIBIDA' | 'SIN_GPS' | 'PARADAS_RECURRENTES';

let tablasListas = false;
async function asegurarTablas(p: Pool): Promise<void> {
  if (tablasListas) return;
  const ddl = [
    `CREATE TABLE IF NOT EXISTS posicion_viaje (
       id_monitoreo VARCHAR(30) NOT NULL PRIMARY KEY,
       nro_viaje VARCHAR(20) NULL,
       placa VARCHAR(10) NULL,
       latitud DOUBLE NOT NULL,
       longitud DOUBLE NOT NULL,
       gps_en DATETIME NOT NULL,
       quieto_desde DATETIME NULL,
       quieto_lat DOUBLE NULL,
       quieto_lon DOUBLE NULL,
       movido_en DATETIME NULL,
       actualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS eventos_detencion (
       id INT AUTO_INCREMENT PRIMARY KEY,
       tipo VARCHAR(20) NOT NULL,
       estado VARCHAR(10) NOT NULL DEFAULT 'ABIERTO',
       id_monitoreo VARCHAR(30) NOT NULL,
       nro_viaje VARCHAR(20) NULL,
       placa VARCHAR(10) NULL,
       conductor VARCHAR(150) NULL,
       telefono VARCHAR(30) NULL,
       cliente VARCHAR(150) NULL,
       latitud DOUBLE NULL,
       longitud DOUBLE NULL,
       ubicacion VARCHAR(255) NULL,
       zona VARCHAR(150) NULL,
       inicio DATETIME NOT NULL,
       fin DATETIME NULL,
       duracion_min INT NULL,
       detalle VARCHAR(255) NULL,
       notificado TINYINT(1) NOT NULL DEFAULT 0,
       creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       INDEX idx_ed_estado (estado, tipo),
       INDEX idx_ed_viaje (id_monitoreo, tipo),
       INDEX idx_ed_placa (placa, tipo, inicio)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS viajes_finalizados (
       nro_viaje VARCHAR(20) NOT NULL PRIMARY KEY,
       finalizado TINYINT(1) NOT NULL DEFAULT 0,
       consultado TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];
  for (const sql of ddl) {
    try {
      await p.execute(sql);
    } catch (err: any) {
      console.warn('[Detenciones] No se pudo ejecutar CREATE TABLE (ejecuta sql/009_detenciones.sql):', err.code || err.message);
    }
  }
  tablasListas = true;
}

async function leerConfig() {
  const num = async ([clave, def]: readonly [string, number]) => {
    const n = Number(String(await getConfiguracion(clave, String(def)).catch(() => String(def))).replace(',', '.'));
    return isFinite(n) && n > 0 ? n : def;
  };
  return {
    detencionMin: await num(CONFIG.detencionMin),
    sinGpsMin: await num(CONFIG.sinGpsMin),
    radioM: await num(CONFIG.radioM),
    recurrenciaParadas: await num(CONFIG.recurrenciaParadas),
    recurrenciaHoras: await num(CONFIG.recurrenciaHoras),
  };
}

/** Distancia en metros entre dos coordenadas. */
export function distanciaMetros(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Zona prohibida según el último evento de ControlT:
 * «Entrada a zona prohibida - ZONA PROHIBIDA EL COPEY - …» → dentro; «Salida de zona prohibida …» → fuera.
 */
export function zonaProhibida(ultimoEvento: any): { dentro: boolean; zona: string | null } {
  const ev = normalizarTexto(ultimoEvento);
  if (!/ZONA PROHIBIDA|PUNTO ROJO|ZONA RESTRINGIDA|PUNTO PROHIBIDO/.test(ev)) return { dentro: false, zona: null };
  if (/^SALIDA|SALE DE|FIN DE/.test(ev)) return { dentro: false, zona: null };
  const partes = String(ultimoEvento || '').split(' - ').map((s) => s.trim()).filter(Boolean);
  const zona = partes.find((s, i) => i > 0 && /ZONA|PUNTO/i.test(s)) || partes[1] || partes[0] || null;
  return { dentro: true, zona: zona ? zona.slice(0, 150) : null };
}

function aMysql(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** Hora local de Colombia (UTC−5): «14:05» si es hoy, si no «02/12 14:05». */
export function horaLocal(d: Date, ahora: Date = new Date()): string {
  const loc = new Date(d.getTime() - 5 * 3600_000);
  const hoy = new Date(ahora.getTime() - 5 * 3600_000);
  const hh = `${String(loc.getUTCHours()).padStart(2, '0')}:${String(loc.getUTCMinutes()).padStart(2, '0')}`;
  if (loc.toISOString().slice(0, 10) === hoy.toISOString().slice(0, 10)) return hh;
  return `${String(loc.getUTCDate()).padStart(2, '0')}/${String(loc.getUTCMonth() + 1).padStart(2, '0')} ${hh}`;
}

/** Quita caracteres que rompen el Markdown de Telegram. */
const limpio = (v: any) => String(v ?? '').replace(/[*_`\[\]]/g, '').replace(/\s+/g, ' ').trim();
const recortar = (v: any, n: number) => String(v ?? '').slice(0, n);
const mapa = (lat: number, lon: number) => `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;

interface ViajeGps {
  idMonitoreo: string;
  nroViaje: string;
  placa: string;
  conductor: string;
  telefono: string;
  cliente: string;
  ubicacion: string;
  lat: number;
  lon: number;
  gpsEn: Date | null;
  enTransito: boolean;
  pernocte: boolean;
  zona: { dentro: boolean; zona: string | null };
}

function leerViaje(r: any): ViajeGps | null {
  if (r?.id_monitoring_order === undefined || r?.id_monitoring_order === null) return null;
  const lat = Number(String(r.latitude ?? '').replace(',', '.'));
  const lon = Number(String(r.longitude ?? '').replace(',', '.'));
  const novedad = normalizarTexto(r.novelty);
  return {
    idMonitoreo: recortar(r.id_monitoring_order, 30),
    nroViaje: recortar(r.trip_number, 20),
    placa: recortar(String(r.license_plate || '').toUpperCase(), 10),
    conductor: recortar(r.full_driver || r.driver_name, 150),
    telefono: recortar(r.driver_phone, 30),
    cliente: recortar(normalizarTexto(r.company_customer_name), 150),
    ubicacion: recortar(r.current_address_location, 255),
    lat,
    lon,
    gpsEn: ultimoReporte(r),
    enTransito: normalizarTexto(r.state_travel) === 'EN TRANSITO',
    pernocte: novedad.includes('PERNOCT'),
    zona: zonaProhibida(r.last_event),
  };
}

/**
 * Hora del último reporte: la más reciente entre la hora del equipo GPS (latest_gps_report) y la hora en que
 * ControlT lo recibió (latest_gps_report_Controlt). Algunos proveedores envían la hora del equipo atrasada.
 */
function ultimoReporte(r: any): Date | null {
  const limite = Date.now() + 10 * 60000; // descarta fechas en el futuro
  const fechas = [parseFechaControlT(r.latest_gps_report), parseFechaControlT(r.latest_gps_report_Controlt)].filter(
    (d): d is Date => d !== null && d.getTime() <= limite
  );
  if (!fechas.length) return null;
  return new Date(Math.max(...fechas.map((d) => d.getTime())));
}

const coordenadaValida = (v: ViajeGps) =>
  isFinite(v.lat) && isFinite(v.lon) && !(v.lat === 0 && v.lon === 0) && Math.abs(v.lat) <= 90 && Math.abs(v.lon) <= 180;

export interface ResumenDetenciones {
  /** Viajes en tránsito recibidos y cuántos no traen coordenadas o fecha GPS válidas. */
  enTransito: number;
  sinPosicionValida: number;
  conPosicion: number;
  enMovimiento: number;
  detenidos: number;
  sinGps: number;
  /** Viajes que el resumen muestra en tránsito pero ControlT ya tiene finalizados (no se alertan). */
  finalizadosEnControlT: number;
  /** Consulta de viajes finalizados en ControlT: consultas hechas, con error y pendientes para el siguiente ciclo. */
  verificacionFinalizados: { consultados: number; errores: number; pendientes: number; ejemplos: string[] };
  /** Antigüedad del último reporte GPS de los viajes en tránsito (para calibrar umbrales). */
  edadGps: { hasta5min: number; de5a20min: number; de20a60min: number; de1a24h: number; masDe24h: number };
  /** Muestra de los valores crudos de GPS que entrega ControlT (para verificar fechas y zona horaria). */
  muestraGps: { placa: string; viaje: string; latest_gps_report: any; latest_gps_report_Controlt: any; minutos: number | null }[];
  nuevas: { detencionProhibida: number; sinGps: number; recurrentes: number; detenciones: number };
  cerradas: number;
}

/**
 * Procesa un ciclo del cron: actualiza la posición de cada viaje, abre y cierra eventos y envía avisos agrupados.
 * @param completo  true si se descargaron todas las páginas (solo así se cierran eventos de viajes que ya no aparecen)
 * @param notificar false si las alertas están en pausa (los eventos se registran igual)
 */
export async function procesarDetenciones(
  viajesCrudos: any[],
  completo: boolean,
  notificar: boolean,
  ahora: Date = new Date()
): Promise<ResumenDetenciones> {
  const resumen: ResumenDetenciones = {
    enTransito: 0,
    sinPosicionValida: 0,
    conPosicion: 0,
    enMovimiento: 0,
    detenidos: 0,
    sinGps: 0,
    finalizadosEnControlT: 0,
    verificacionFinalizados: { consultados: 0, errores: 0, pendientes: 0, ejemplos: [] },
    edadGps: { hasta5min: 0, de5a20min: 0, de20a60min: 0, de1a24h: 0, masDe24h: 0 },
    muestraGps: [],
    nuevas: { detencionProhibida: 0, sinGps: 0, recurrentes: 0, detenciones: 0 },
    cerradas: 0,
  };
  const p = getMySqlPool();
  if (!p || viajesCrudos.length === 0) return resumen;
  await asegurarTablas(p);
  const cfg = await leerConfig();

  const viajes = viajesCrudos.map(leerViaje).filter((v): v is ViajeGps => v !== null);
  for (const r of viajesCrudos) {
    if (resumen.muestraGps.length >= 5) break;
    if (normalizarTexto(r?.state_travel) !== 'EN TRANSITO') continue;
    const g = ultimoReporte(r);
    resumen.muestraGps.push({
      placa: String(r.license_plate || ''),
      viaje: String(r.trip_number || ''),
      latest_gps_report: r.latest_gps_report ?? null,
      latest_gps_report_Controlt: r.latest_gps_report_Controlt ?? null,
      minutos: g ? Math.round((ahora.getTime() - g.getTime()) / 60000) : null,
    });
  }
  const ids = viajes.map((v) => v.idMonitoreo);

  // Estado anterior y eventos abiertos de los viajes del ciclo
  const previas = new Map<string, any>();
  const abiertos = new Map<string, any[]>();
  for (let i = 0; i < ids.length; i += 300) {
    const lote = ids.slice(i, i + 300);
    if (!lote.length) continue;
    const marcas = lote.map(() => '?').join(',');
    const [pos]: any = await p.query(`SELECT * FROM posicion_viaje WHERE id_monitoreo IN (${marcas})`, lote);
    for (const r of pos || []) previas.set(String(r.id_monitoreo), r);
    const [ev]: any = await p.query(`SELECT * FROM eventos_detencion WHERE estado = 'ABIERTO' AND id_monitoreo IN (${marcas})`, lote);
    for (const r of ev || []) {
      const k = String(r.id_monitoreo);
      if (!abiertos.has(k)) abiertos.set(k, []);
      abiertos.get(k)!.push(r);
    }
  }

  const cerrar = async (ev: any, fin: Date | null, motivo: string) => {
    const finSql = fin ? aMysql(fin) : null;
    await p.execute(
      `UPDATE eventos_detencion
       SET estado = 'CERRADO', fin = COALESCE(?, fin, UTC_TIMESTAMP()),
           duracion_min = GREATEST(0, TIMESTAMPDIFF(MINUTE, inicio, COALESCE(?, fin, UTC_TIMESTAMP()))),
           detalle = COALESCE(detalle, ?)
       WHERE id = ? AND estado = 'ABIERTO'`,
      [finSql, finSql, motivo.slice(0, 255), ev.id]
    );
    resumen.cerradas++;
  };

  const abrir = async (tipo: TipoDetencion, v: ViajeGps, datos: { lat: number; lon: number; inicio: Date; zona?: string | null; detalle?: string }) => {
    const [ins]: any = await p.execute(
      `INSERT INTO eventos_detencion (tipo, id_monitoreo, nro_viaje, placa, conductor, telefono, cliente, latitud, longitud, ubicacion, zona, inicio, detalle)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tipo, v.idMonitoreo, v.nroViaje, v.placa, v.conductor, v.telefono, v.cliente, datos.lat, datos.lon, v.ubicacion,
       datos.zona ?? null, aMysql(datos.inicio), datos.detalle ? datos.detalle.slice(0, 255) : null]
    );
    return Number(ins.insertId);
  };

  // Avisos agrupados por destinatario
  type Grupo = { destino: DestinoAlerta; prohibidas: string[]; sinGps: string[]; recurrentes: string[]; ids: number[] };
  const grupos = new Map<string, Grupo>();
  const cacheDestinos = new Map<string, DestinoAlerta>();
  const grupo = async (v: ViajeGps) => {
    const destino = await destinoDeViaje(v.idMonitoreo, v.cliente, cacheDestinos);
    if (!grupos.has(destino.clave)) grupos.set(destino.clave, { destino, prohibidas: [], sinGps: [], recurrentes: [], ids: [] });
    return grupos.get(destino.clave)!;
  };
  const contacto = (v: ViajeGps) => (v.conductor ? ` Conductor: ${limpio(v.conductor)}${v.telefono ? ` (${limpio(v.telefono)})` : ''}.` : '');
  const cabecera = (v: ViajeGps) => `• \`${limpio(v.placa)}\` viaje \`${limpio(v.nroViaje)}\`${v.cliente ? ` (${limpio(v.cliente)})` : ''}`;

  // Viajes en tránsito sin reporte reciente: se confirma en ControlT si en realidad ya están finalizados
  const ahoraMs = ahora.getTime();
  const sospechosos = viajes
    .filter((v) => v.enTransito && v.nroViaje && v.gpsEn && (ahoraMs - v.gpsEn.getTime()) / 60000 > cfg.sinGpsMin)
    .map((v) => ({ nro: v.nroViaje, idMonitoreo: v.idMonitoreo }));
  const finalizados = await consultarFinalizados(p, sospechosos);
  resumen.verificacionFinalizados = {
    consultados: finalizados.consultados,
    errores: finalizados.errores,
    pendientes: finalizados.pendientes.size,
    // Viajes que el resumen trae «en tránsito» pero ControlT ya finalizó (para revisar el caso en ControlT)
    ejemplos: Array.from(finalizados.finalizados).slice(0, 10),
  };

  for (const v of viajes) {
    const eventos = abiertos.get(v.idMonitoreo) || [];
    const abierto = (tipo: TipoDetencion) => eventos.find((e) => e.tipo === tipo);

    // Fuera de tránsito (cargue, descargue, finalizado): se cierran sus eventos y no se evalúa
    if (!v.enTransito) {
      for (const e of eventos) await cerrar(e, v.gpsEn, `El viaje pasó a otro estado`);
      continue;
    }
    resumen.enTransito++;
    if (!coordenadaValida(v) || !v.gpsEn) {
      resumen.sinPosicionValida++;
      continue;
    }
    resumen.conPosicion++;

    // ---------------- 2.1 Sin trazabilidad ----------------
    const minutosSinGps = (ahora.getTime() - v.gpsEn.getTime()) / 60000;
    const sinGpsAbierto = abierto('SIN_GPS');
    const e = resumen.edadGps;
    if (minutosSinGps <= 5) e.hasta5min++;
    else if (minutosSinGps <= 20) e.de5a20min++;
    else if (minutosSinGps <= 60) e.de20a60min++;
    else if (minutosSinGps <= 1440) e.de1a24h++;
    else e.masDe24h++;

    // El resumen puede seguir mostrando «en tránsito» viajes que ControlT ya finalizó
    if (finalizados.finalizados.has(v.nroViaje)) {
      resumen.finalizadosEnControlT++;
      for (const ev of eventos) await cerrar(ev, null, 'Viaje finalizado en ControlT');
      continue;
    }
    if (minutosSinGps > cfg.sinGpsMin && !v.pernocte) {
      resumen.sinGps++;
      // Sin confirmar todavía si está finalizado (límite de consultas por ciclo): se avisa en el siguiente ciclo
      if (!sinGpsAbierto && !finalizados.pendientes.has(v.nroViaje)) {
        const id = await abrir('SIN_GPS', v, { lat: v.lat, lon: v.lon, inicio: v.gpsEn, detalle: `Último reporte ${horaLocal(v.gpsEn, ahora)}` });
        resumen.nuevas.sinGps++;
        const g = await grupo(v);
        g.sinGps.push(
          `${cabecera(v)}: último reporte a las ${horaLocal(v.gpsEn, ahora)} (hace ${formatoDuracion(minutosSinGps)}) en ${limpio(v.ubicacion) || 'ubicación sin nombre'}. [Mapa](${mapa(v.lat, v.lon)})${contacto(v)}`
        );
        g.ids.push(id);
      }
    } else if (sinGpsAbierto) {
      await cerrar(sinGpsAbierto, v.gpsEn, v.pernocte ? 'Vehículo en pernocte' : 'Volvió a reportar posición');
    }

    // ---------------- Movimiento ----------------
    const prev = previas.get(v.idMonitoreo);
    let quietoDesde: Date | null = null;
    let quietoLat = v.lat;
    let quietoLon = v.lon;
    let movidoEn: Date | null = prev ? toDate(prev.movido_en) : null;
    const prevGps: Date | null = prev ? toDate(prev.gps_en) : null;

    if (prev && prevGps) {
      const nuevoReporte = v.gpsEn.getTime() > prevGps.getTime();
      const ancla = prev.quieto_desde ? { lat: Number(prev.quieto_lat), lon: Number(prev.quieto_lon) } : { lat: Number(prev.latitud), lon: Number(prev.longitud) };
      const dist = distanciaMetros(ancla.lat, ancla.lon, v.lat, v.lon);
      if (dist > cfg.radioM) {
        // Se movió: termina la detención (aprox. en el último reporte en el punto anterior)
        movidoEn = v.gpsEn;
        for (const e of eventos.filter((e) => e.tipo === 'DETENCION' || e.tipo === 'DETENCION_PROHIBIDA')) {
          await cerrar(e, prevGps, 'El vehículo reanudó la marcha');
        }
      } else if (prev.quieto_desde) {
        quietoDesde = toDate(prev.quieto_desde);
        quietoLat = ancla.lat;
        quietoLon = ancla.lon;
      } else if (nuevoReporte) {
        // Primer reporte repetido en el mismo punto: detenido desde el reporte anterior
        quietoDesde = prevGps;
        quietoLat = ancla.lat;
        quietoLon = ancla.lon;
      }
    }

    await p.execute(
      `INSERT INTO posicion_viaje (id_monitoreo, nro_viaje, placa, latitud, longitud, gps_en, quieto_desde, quieto_lat, quieto_lon, movido_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE nro_viaje = VALUES(nro_viaje), placa = VALUES(placa), latitud = VALUES(latitud), longitud = VALUES(longitud),
         gps_en = VALUES(gps_en), quieto_desde = VALUES(quieto_desde), quieto_lat = VALUES(quieto_lat), quieto_lon = VALUES(quieto_lon),
         movido_en = VALUES(movido_en)`,
      [v.idMonitoreo, v.nroViaje, v.placa, v.lat, v.lon, aMysql(v.gpsEn), quietoDesde ? aMysql(quietoDesde) : null,
       quietoDesde ? quietoLat : null, quietoDesde ? quietoLon : null, movidoEn ? aMysql(movidoEn) : null]
    );

    const gpsVigente = minutosSinGps <= GPS_VIGENTE_MIN;
    if (!quietoDesde) {
      if (gpsVigente && prev) resumen.enMovimiento++;
      continue;
    }
    if (gpsVigente) resumen.detenidos++;
    const minutosDetenido = (v.gpsEn.getTime() - quietoDesde.getTime()) / 60000;
    if (minutosDetenido < cfg.detencionMin) continue;

    // ---------------- Detención (registro para recurrencia) y 1.3 zona prohibida ----------------
    const detencion = abierto('DETENCION');
    const prohibida = abierto('DETENCION_PROHIBIDA');
    if (v.zona.dentro && !prohibida) {
      if (detencion) await cerrar(detencion, null, 'Pasó a detención en zona prohibida');
      const id = await abrir('DETENCION_PROHIBIDA', v, { lat: quietoLat, lon: quietoLon, inicio: quietoDesde, zona: v.zona.zona });
      resumen.nuevas.detencionProhibida++;
      const reinc = await reincidencia(p, v, ahora);
      const g = await grupo(v);
      g.prohibidas.push(
        `${cabecera(v)} en *${limpio(v.zona.zona) || 'zona prohibida'}*: detenido desde las ${horaLocal(quietoDesde, ahora)} (${formatoDuracion(minutosDetenido)}). ` +
          `${limpio(v.ubicacion) || 'Ubicación sin nombre'}. [Mapa](${mapa(quietoLat, quietoLon)})${contacto(v)}${reinc}`
      );
      g.ids.push(id);
    } else if (!v.zona.dentro && !prohibida && !detencion) {
      await abrir('DETENCION', v, { lat: quietoLat, lon: quietoLon, inicio: quietoDesde, detalle: v.pernocte ? 'Pernocte' : undefined });
      resumen.nuevas.detenciones++;

      // ---------------- 2.3 Paradas recurrentes del viaje ----------------
      if (!v.pernocte) {
        const [[cuenta]]: any = await p.query(
          `SELECT COUNT(*) AS n FROM eventos_detencion
           WHERE id_monitoreo = ? AND tipo IN ('DETENCION','DETENCION_PROHIBIDA') AND (detalle IS NULL OR detalle <> 'Pernocte')
             AND inicio >= (? - INTERVAL ${Math.round(cfg.recurrenciaHoras)} HOUR)`,
          [v.idMonitoreo, aMysql(ahora)]
        );
        const [[yaAvisado]]: any = await p.query(
          `SELECT COUNT(*) AS n FROM eventos_detencion
           WHERE id_monitoreo = ? AND tipo = 'PARADAS_RECURRENTES' AND creado >= (CURRENT_TIMESTAMP - INTERVAL ${Math.round(cfg.recurrenciaHoras)} HOUR)`,
          [v.idMonitoreo]
        );
        const n = Number(cuenta?.n || 0);
        if (n >= cfg.recurrenciaParadas && Number(yaAvisado?.n || 0) === 0) {
          const id = await abrir('PARADAS_RECURRENTES', v, {
            lat: quietoLat,
            lon: quietoLon,
            inicio: quietoDesde,
            detalle: `${n} detenciones de más de ${cfg.detencionMin} min en ${cfg.recurrenciaHoras} h`,
          });
          // Es un aviso puntual: queda cerrado para el reporte
          await p.execute(`UPDATE eventos_detencion SET estado = 'CERRADO', fin = inicio WHERE id = ?`, [id]);
          resumen.nuevas.recurrentes++;
          const g = await grupo(v);
          g.recurrentes.push(
            `${cabecera(v)}: ${n} detenciones de más de ${cfg.detencionMin} min en las últimas ${cfg.recurrenciaHoras} h. ` +
              `Ahora detenido en ${limpio(v.ubicacion) || 'ubicación sin nombre'} desde las ${horaLocal(quietoDesde, ahora)}. [Mapa](${mapa(quietoLat, quietoLon)})${contacto(v)}`
          );
          g.ids.push(id);
        }
      }
    }
  }

  // Viajes que ya no reporta ControlT (solo si la descarga fue completa)
  if (completo) {
    const vistos = new Set(ids);
    const [rows]: any = await p.query(`SELECT * FROM eventos_detencion WHERE estado = 'ABIERTO'`);
    for (const e of rows || []) if (!vistos.has(String(e.id_monitoreo))) await cerrar(e, null, 'El viaje ya no aparece activo en ControlT');
  }
  try {
    await p.execute(`DELETE FROM posicion_viaje WHERE actualizado < (CURRENT_TIMESTAMP - INTERVAL 3 DAY)`);
    await p.execute(`DELETE FROM eventos_detencion WHERE creado < (CURRENT_TIMESTAMP - INTERVAL 120 DAY)`);
  } catch {}

  // Envío agrupado por destinatario
  if (notificar) {
    for (const g of Array.from(grupos.values())) {
      const seccion = (titulo: string, lineas: string[]) => {
        if (!lineas.length) return '';
        const vis = lineas.slice(0, MAX_LINEAS_POR_SECCION);
        const resto = lineas.length - vis.length;
        return `*${titulo} (${lineas.length}):*\n${vis.join('\n')}${resto > 0 ? `\n…y ${resto} más en la Bandeja.` : ''}\n\n`;
      };
      const cuerpo =
        seccion(`Detenidos más de ${cfg.detencionMin} min en zona prohibida`, g.prohibidas) +
        seccion(`Sin reportar posición hace más de ${cfg.sinGpsMin} min`, g.sinGps) +
        seccion('Detenciones frecuentes', g.recurrentes);
      if (!cuerpo) continue;
      const titulo = g.destino.tipo === 'DESPACHADOR' ? `viajes de ${g.destino.despachador}` : 'flota';
      const texto = `🛑 *Detenciones y trazabilidad — ${titulo}*\n\n${cuerpo}Verifica con el conductor y registra la novedad en ControlT.`;
      const textoDespachador = `🛑 *Detenciones y trazabilidad — tus viajes (${g.destino.despachador})*\n\n${cuerpo}Verifica con el conductor.`;
      const r = await enviarADestino(g.destino, texto, undefined, textoDespachador);
      if (r.enviados > 0 && g.ids.length) {
        await p.query(`UPDATE eventos_detencion SET notificado = 1 WHERE id IN (${g.ids.map(() => '?').join(',')})`, g.ids);
      }
    }
  }
  return resumen;
}

const MAX_CONSULTAS_FINALIZADOS = 30;
const REVISAR_NO_FINALIZADO_MIN = 60;

/** Lista de registros de una respuesta de ControlT (los endpoints usan formas distintas). */
function registros(data: any): any[] {
  const candidatos = [data, data?.result, data?.data, data?.records, data?.items, data?.data?.records, data?.result?.records, data?.result?.data];
  for (const c of candidatos) if (Array.isArray(c)) return c;
  return [];
}

/** true si algún campo del registro corresponde al número de viaje. */
function registroEsViaje(r: any, nro: string): boolean {
  if (!r || typeof r !== 'object') return false;
  return Object.values(r).some((val) => typeof val === 'string' || typeof val === 'number' ? String(val).split(/[,\s]+/).includes(nro) : false);
}

/** true si la bitácora del viaje tiene la novedad «Viaje Finalizado» o un estado finalizado. */
function bitacoraFinalizada(data: any): boolean {
  return registros(data).some(
    (r) => normalizarTexto(r?.type_novelty) === 'VIAJE FINALIZADO' || /FINALIZ/.test(normalizarTexto(r?.travel_status))
  );
}

/**
 * ¿Cuáles de estos viajes ya están finalizados en ControlT? Dos fuentes:
 *  1. reports-api Tracking/AllFinished (buscando por número de viaje).
 *  2. La bitácora del viaje: novedad «Viaje Finalizado» (p. ej. registrada a mano por el auxiliar).
 * Guarda el resultado: un viaje finalizado no se vuelve a consultar; uno que no lo está se revisa cada hora.
 */
async function consultarFinalizados(
  p: Pool,
  viajesSospechosos: { nro: string; idMonitoreo: string }[]
): Promise<{ finalizados: Set<string>; pendientes: Set<string>; consultados: number; errores: number }> {
  const salida = { finalizados: new Set<string>(), pendientes: new Set<string>(), consultados: 0, errores: 0 };
  const idPorNro = new Map(viajesSospechosos.filter((v) => v.nro).map((v) => [v.nro, v.idMonitoreo]));
  const unicos = Array.from(idPorNro.keys());
  if (!unicos.length) return salida;

  const guardados = new Map<string, { finalizado: boolean; revisar: boolean }>();
  for (let i = 0; i < unicos.length; i += 300) {
    const lote = unicos.slice(i, i + 300);
    const [rows]: any = await p.query(
      `SELECT nro_viaje, finalizado, (consultado < (CURRENT_TIMESTAMP - INTERVAL ${REVISAR_NO_FINALIZADO_MIN} MINUTE)) AS revisar
       FROM viajes_finalizados WHERE nro_viaje IN (${lote.map(() => '?').join(',')})`,
      lote
    );
    for (const r of rows || []) guardados.set(String(r.nro_viaje), { finalizado: Number(r.finalizado) === 1, revisar: Number(r.revisar) === 1 });
  }

  const porConsultar: string[] = [];
  for (const nro of unicos) {
    const g = guardados.get(nro);
    if (g?.finalizado) salida.finalizados.add(nro);
    else if (!g || g.revisar) porConsultar.push(nro);
  }
  const lote = porConsultar.slice(0, MAX_CONSULTAS_FINALIZADOS);
  // Los que no alcanzan a consultarse y nunca se han consultado esperan al siguiente ciclo
  for (const nro of porConsultar.slice(MAX_CONSULTAS_FINALIZADOS)) if (!guardados.has(nro)) salida.pendientes.add(nro);

  for (let i = 0; i < lote.length; i += 5) {
    await Promise.all(
      lote.slice(i, i + 5).map(async (nro) => {
        const data: any = await controltClient.getFinishedTrips(nro).catch(() => null);
        const okLista = data !== null && !data?.__httpStatus;
        let finalizado = okLista && registros(data).some((r) => registroEsViaje(r, nro));
        let okBitacora = false;
        if (!finalizado) {
          const id = idPorNro.get(nro);
          const bit: any = id ? await controltClient.getTripBinnacle(id, 50, 1).catch(() => null) : null;
          okBitacora = bit !== null && bit !== undefined && !bit?.__httpStatus;
          if (okBitacora && bitacoraFinalizada(bit)) finalizado = true;
        }
        if (!okLista && !okBitacora && !finalizado) {
          salida.errores++;
          return; // sin respuesta de ninguna fuente: se trata como no finalizado (se alerta) y se reintenta
        }
        salida.consultados++;
        if (finalizado) salida.finalizados.add(nro);
        await p.execute(
          `INSERT INTO viajes_finalizados (nro_viaje, finalizado, consultado) VALUES (?, ?, CURRENT_TIMESTAMP)
           ON DUPLICATE KEY UPDATE finalizado = VALUES(finalizado), consultado = CURRENT_TIMESTAMP`,
          [nro, finalizado ? 1 : 0]
        );
      })
    );
  }
  try {
    await p.execute(`DELETE FROM viajes_finalizados WHERE consultado < (CURRENT_TIMESTAMP - INTERVAL 60 DAY)`);
  } catch {}
  return salida;
}

function toDate(v: any): Date | null {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const d = new Date(String(v).replace(' ', 'T') + (String(v).includes('Z') ? '' : 'Z'));
  return isNaN(d.getTime()) ? null : d;
}

/** Texto de reincidencia en zonas prohibidas (vehículo y conductor, últimos 7 días). */
async function reincidencia(p: Pool, v: ViajeGps, ahora: Date): Promise<string> {
  try {
    const [[r]]: any = await p.query(
      `SELECT
         SUM(placa = ?) AS por_placa,
         SUM(? <> '' AND conductor = ?) AS por_conductor
       FROM eventos_detencion
       WHERE tipo = 'DETENCION_PROHIBIDA' AND inicio >= (? - INTERVAL 7 DAY)`,
      [v.placa, v.conductor, v.conductor, aMysql(ahora)]
    );
    const placa = Number(r?.por_placa || 0);
    const cond = Number(r?.por_conductor || 0);
    const partes: string[] = [];
    if (placa >= 2) partes.push(`el vehículo suma ${placa} detenciones en zonas prohibidas en 7 días`);
    if (cond >= 2 && cond !== placa) partes.push(`el conductor suma ${cond}`);
    return partes.length ? ` ⚠️ Reincidente: ${partes.join('; ')}.` : '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Consultas para la Bandeja y Telegram
// ---------------------------------------------------------------------------

export interface EventoDetencion {
  id: number;
  tipo: TipoDetencion;
  estado: 'ABIERTO' | 'CERRADO';
  idMonitoreo: string;
  nroViaje: string;
  placa: string;
  conductor: string;
  telefono: string;
  cliente: string;
  latitud: number | null;
  longitud: number | null;
  ubicacion: string;
  zona: string | null;
  inicio: string;
  fin: string | null;
  duracionMin: number;
  detalle: string | null;
}

function mapEvento(r: any): EventoDetencion {
  const inicio = toDate(r.inicio);
  const fin = toDate(r.fin);
  return {
    id: Number(r.id),
    tipo: r.tipo,
    estado: r.estado,
    idMonitoreo: String(r.id_monitoreo),
    nroViaje: r.nro_viaje || '',
    placa: r.placa || '',
    conductor: r.conductor || '',
    telefono: r.telefono || '',
    cliente: r.cliente || '',
    latitud: r.latitud === null ? null : Number(r.latitud),
    longitud: r.longitud === null ? null : Number(r.longitud),
    ubicacion: r.ubicacion || '',
    zona: r.zona || null,
    inicio: inicio ? inicio.toISOString() : '',
    fin: fin ? fin.toISOString() : null,
    duracionMin:
      r.duracion_min !== null && r.duracion_min !== undefined
        ? Number(r.duracion_min)
        : inicio
        ? Math.max(0, Math.round((Date.now() - inicio.getTime()) / 60000))
        : 0,
    detalle: r.detalle || null,
  };
}

/** Eventos abiertos que requieren atención: zonas prohibidas y vehículos sin GPS. */
export async function listarDetencionesVigentes(): Promise<EventoDetencion[]> {
  const p = getMySqlPool();
  if (!p) return [];
  await asegurarTablas(p);
  try {
    const [rows]: any = await p.query(
      `SELECT * FROM eventos_detencion
       WHERE estado = 'ABIERTO' AND tipo IN ('DETENCION_PROHIBIDA','SIN_GPS')
       ORDER BY (tipo = 'DETENCION_PROHIBIDA') DESC, inicio ASC LIMIT 300`
    );
    return (rows || []).map(mapEvento);
  } catch (err: any) {
    console.warn('[Detenciones] Error listando:', err.code || err.message);
    return [];
  }
}

export interface ReporteRecurrencia {
  dias: number;
  puntos: { latitud: number; longitud: number; ubicacion: string; detenciones: number; vehiculos: number; enZonaProhibida: number; minutosTotales: number }[];
  vehiculos: { placa: string; detenciones: number; enZonaProhibida: number; minutosTotales: number }[];
  conductores: { conductor: string; detenciones: number; enZonaProhibida: number }[];
}

/**
 * Reporte de reincidencia (2.3): puntos donde más se detienen (cuadrícula de ~1 km), vehículos y conductores.
 * No cuenta pernoctes.
 */
export async function reporteRecurrencia(dias = 7): Promise<ReporteRecurrencia> {
  const vacio: ReporteRecurrencia = { dias, puntos: [], vehiculos: [], conductores: [] };
  const p = getMySqlPool();
  if (!p) return vacio;
  await asegurarTablas(p);
  const d = Math.max(1, Math.min(60, Math.round(dias)));
  const base = `FROM eventos_detencion
    WHERE tipo IN ('DETENCION','DETENCION_PROHIBIDA') AND (detalle IS NULL OR detalle <> 'Pernocte')
      AND inicio >= (UTC_TIMESTAMP() - INTERVAL ${d} DAY)`;
  const duracion = `COALESCE(duracion_min, TIMESTAMPDIFF(MINUTE, inicio, UTC_TIMESTAMP()))`;
  try {
    const [puntos]: any = await p.query(
      `SELECT ROUND(latitud, 2) AS lat, ROUND(longitud, 2) AS lon, MAX(ubicacion) AS ubicacion, COUNT(*) AS n,
              COUNT(DISTINCT placa) AS vehiculos, SUM(tipo = 'DETENCION_PROHIBIDA') AS prohibidas, SUM(${duracion}) AS minutos
       ${base} AND latitud IS NOT NULL
       GROUP BY ROUND(latitud, 2), ROUND(longitud, 2)
       HAVING n >= 2
       ORDER BY prohibidas DESC, n DESC LIMIT 20`
    );
    const [vehiculos]: any = await p.query(
      `SELECT placa, COUNT(*) AS n, SUM(tipo = 'DETENCION_PROHIBIDA') AS prohibidas, SUM(${duracion}) AS minutos
       ${base} GROUP BY placa HAVING n >= 3 OR prohibidas >= 1 ORDER BY prohibidas DESC, n DESC LIMIT 20`
    );
    const [conductores]: any = await p.query(
      `SELECT conductor, COUNT(*) AS n, SUM(tipo = 'DETENCION_PROHIBIDA') AS prohibidas
       ${base} AND conductor IS NOT NULL AND conductor <> ''
       GROUP BY conductor HAVING n >= 3 OR prohibidas >= 1 ORDER BY prohibidas DESC, n DESC LIMIT 20`
    );
    return {
      dias: d,
      puntos: (puntos || []).map((r: any) => ({
        latitud: Number(r.lat),
        longitud: Number(r.lon),
        ubicacion: r.ubicacion || '',
        detenciones: Number(r.n),
        vehiculos: Number(r.vehiculos),
        enZonaProhibida: Number(r.prohibidas || 0),
        minutosTotales: Number(r.minutos || 0),
      })),
      vehiculos: (vehiculos || []).map((r: any) => ({
        placa: r.placa,
        detenciones: Number(r.n),
        enZonaProhibida: Number(r.prohibidas || 0),
        minutosTotales: Number(r.minutos || 0),
      })),
      conductores: (conductores || []).map((r: any) => ({ conductor: r.conductor, detenciones: Number(r.n), enZonaProhibida: Number(r.prohibidas || 0) })),
    };
  } catch (err: any) {
    console.warn('[Detenciones] Error en reporte:', err.code || err.message);
    return vacio;
  }
}

export type EstadoMovimiento = 'EN_MOVIMIENTO' | 'DETENIDO' | 'SIN_GPS' | 'SIN_DATOS';

/** Estado de movimiento deducido de la posición (para /movimiento y /quietos). */
export async function estadoMovimientoViajes(): Promise<Map<string, { estado: EstadoMovimiento; minutos: number }>> {
  const mapaEstados = new Map<string, { estado: EstadoMovimiento; minutos: number }>();
  const p = getMySqlPool();
  if (!p) return mapaEstados;
  await asegurarTablas(p);
  try {
    const [rows]: any = await p.query(
      `SELECT id_monitoreo, gps_en, quieto_desde, TIMESTAMPDIFF(MINUTE, gps_en, UTC_TIMESTAMP()) AS sin_gps,
              TIMESTAMPDIFF(MINUTE, quieto_desde, gps_en) AS quieto
       FROM posicion_viaje WHERE actualizado >= (CURRENT_TIMESTAMP - INTERVAL 30 MINUTE)`
    );
    for (const r of rows || []) {
      const sinGps = Number(r.sin_gps);
      if (sinGps > GPS_VIGENTE_MIN) mapaEstados.set(String(r.id_monitoreo), { estado: 'SIN_GPS', minutos: sinGps });
      else if (r.quieto_desde) mapaEstados.set(String(r.id_monitoreo), { estado: 'DETENIDO', minutos: Number(r.quieto || 0) });
      else mapaEstados.set(String(r.id_monitoreo), { estado: 'EN_MOVIMIENTO', minutos: 0 });
    }
  } catch (err: any) {
    console.warn('[Detenciones] Error leyendo estado de movimiento:', err.code || err.message);
  }
  return mapaEstados;
}

/**
 * Condición SQL para filtrar la tabla `viajes` por movimiento deducido del GPS
 * (la velocidad que entrega ControlT en el resumen siempre es 0).
 */
export function sqlFiltroMovimiento(filtro: 'TODOS' | 'EN_MOVIMIENTO' | 'DETENIDO' | string, columnaId = 'id'): string {
  const vigente = `gps_en >= (UTC_TIMESTAMP() - INTERVAL ${GPS_VIGENTE_MIN} MINUTE)`;
  if (filtro === 'EN_MOVIMIENTO') {
    return ` AND ${columnaId} IN (SELECT id_monitoreo COLLATE utf8mb4_general_ci FROM posicion_viaje WHERE quieto_desde IS NULL AND movido_en IS NOT NULL AND ${vigente})`;
  }
  if (filtro === 'DETENIDO') {
    return ` AND ${columnaId} IN (SELECT id_monitoreo COLLATE utf8mb4_general_ci FROM posicion_viaje WHERE quieto_desde IS NOT NULL AND ${vigente})`;
  }
  return '';
}
