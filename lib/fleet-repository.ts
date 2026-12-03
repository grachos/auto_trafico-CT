/**
 * REPOSITORIO DE FLOTA — ÚNICA FUENTE DE DATOS OPERATIVOS
 *
 * Regla: datos reales o nada. Reemplaza al antiguo dataStore en memoria (que mezclaba
 * datos de demostración con datos reales y se perdía entre instancias serverless).
 *
 *  - Viajes:    ControlT en vivo; si no responde, snapshot MySQL `viajes` sincronizado por el cron
 *               (solo filas actualizadas en los últimos VIAJES_FRESCURA_MINUTOS).
 *  - Alarmas:   siempre en vivo desde ControlT (la cola de pendientes es la fuente de verdad).
 *  - Historial: tabla `atenciones_auditoria`.
 *  - Acciones:  atención individual y en lote directamente contra ControlT, con auditoría real.
 */

import { fechaHoraCO } from './hora';
import { controltClient, isAttendSuccess, isDuplicateAttend } from './controlt-service';
import { getMySqlPool, registrarAuditoriaDB } from './db';
import type { Alarma, PrioridadAlarma, ResumenMetricas, SemaforoETA, Viaje } from '@/types';

/** Un viaje es vigente si el cron (cada 10 min) lo actualizó en los últimos 30 min (3 ciclos de margen). */
export const VIAJES_FRESCURA_MINUTOS = 30;
/** Condición SQL para viajes vigentes (actualizados por el cron recientemente). */
export const SQL_VIAJES_VIGENTES = `actualizado_en >= (CURRENT_TIMESTAMP - INTERVAL ${VIAJES_FRESCURA_MINUTOS} MINUTE)`;
/**
 * Novedad que se registra al atender "en ruta" (requerimiento 1.1: «En ruta»).
 * El catálogo de ControlT cambia según el tipo de alarma, así que se consulta por alarma
 * (ver elegirNovedadEnRuta). Preferencia: «En ruta» (propia de la empresa, id 1180);
 * respaldo: «En ruta sin novedad alguna» (id 42, código 60).
 */
export const NOVEDAD_EN_RUTA = 'En ruta sin novedad alguna';
export const NOVEDAD_EN_RUTA_ID = 42;
export const NOVEDAD_EN_RUTA_CODIGO = '60';
/** Comentario estándar de la atención automática (requerimiento 1.1). */
export const COMENTARIO_EN_RUTA = 'Cargado en ruta sin novedad at.';
/** Un reporte GPS más antiguo que esto no sirve para afirmar que el vehículo está en movimiento. */
export const GPS_VIGENCIA_MINUTOS = 15;

export type CanalOrigen = 'WEB_APP' | 'TELEGRAM' | 'MCP_AGENT' | 'PILOTO_AUTOMATICO';
export type FuenteDatos = 'CONTROLT' | 'MYSQL' | 'SIN_DATOS';

export interface HistorialItem {
  id: string;
  alarmaId: string;
  viaje: string;
  placa: string;
  novedad: string;
  comentario: string;
  fecha: string;
  usuario: string;
  canal: string;
  exitoso: boolean;
}

// ---------------------------------------------------------------------------
// Mapeos ControlT → modelo interno
// ---------------------------------------------------------------------------

/** Mayúsculas, sin tildes y con espacios simples (ControlT escribe «En Transíto»). */
export function normalizarTexto(v: any): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fechas de ControlT con forma "MM/DD/YYYYTHH:mm:ss" (UTC). Devuelve null si no se puede leer. */
export function parseFechaControlT(v: any): Date | null {
  const m = String(v ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})T(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), Number(m[4]), Number(m[5]), Number(m[6] || 0)));
  return isNaN(d.getTime()) ? null : d;
}

export interface CitaControlT {
  /** A qué punto se refiere la cita: DESTINO (descargue) u ORIGEN (cargue). */
  punto: 'DESTINO' | 'ORIGEN';
  /** Fechas locales (hora Colombia) guardadas como Date "ingenua" en UTC para poder restarlas. */
  eta: Date;
  programada: Date;
  /** ETA − cita programada, en minutos (positivo = llega tarde). */
  retrasoMin: number;
  etaTexto: string;
  programadaTexto: string;
}

/**
 * Lee el texto de appointment_fulfillment de ControlT, por ejemplo:
 * «La fecha aproximada de llegada al Destino es 02/12/2026 12:02:36 y la fecha programada es 30/11/2026 20:00:00».
 * Las fechas vienen en formato DD/MM/YYYY y hora local.
 */
export function parseCitaControlT(texto: any): CitaControlT | null {
  const t = String(texto ?? '');
  const m = t.match(
    /llegada al (destino|origen)\s+es\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?.*?programada\s+es\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/i
  );
  if (!m) return null;
  const fecha = (d: string, mo: string, y: string, h: string, mi: string, se?: string) =>
    new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se || 0)));
  const eta = fecha(m[2], m[3], m[4], m[5], m[6], m[7]);
  const programada = fecha(m[8], m[9], m[10], m[11], m[12], m[13]);
  if (isNaN(eta.getTime()) || isNaN(programada.getTime())) return null;
  const corto = (d: Date) =>
    `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return {
    punto: m[1].toLowerCase() === 'destino' ? 'DESTINO' : 'ORIGEN',
    eta,
    programada,
    retrasoMin: Math.round((eta.getTime() - programada.getTime()) / 60000),
    etaTexto: corto(eta),
    programadaTexto: corto(programada),
  };
}

/** "1 d 4 h", "3 h 20 min" o "45 min". */
export function formatoDuracion(min: number): string {
  const m = Math.max(0, Math.round(Math.abs(min)));
  if (m >= 1440) return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${m} min`;
}

export function semaforoDesdeControlT(r: any): SemaforoETA {
  const snp = String(r?.state_next_point ?? r?.stateNextPoint ?? '');
  const desc = String(r?.description_state_next_point || '').toUpperCase();
  if (snp === '1' || desc.includes('A TIEMPO')) return 'A_TIEMPO';
  if (snp === '3' || desc.includes('TARDE') || desc.includes('RETRAS')) return 'TARDE';
  if (snp === '2' || desc.includes('TOLERANCIA')) return 'TOLERANCIA';
  return 'SIN_CALCULO';
}

export function prioridadDesdeControlT(a: any): PrioridadAlarma {
  const p = String(a?.priority || a?.priorityName || a?.alarm_priority || '').toUpperCase();
  if (p.includes('CRITIC') || p.includes('CRÍTIC')) return 'CRITICA';
  if (p.includes('BAJ')) return 'BAJA';
  if (p.includes('MED')) return 'MEDIA';
  return 'ALTA';
}

export function mapViajeControlT(r: any): Viaje {
  const nroViaje = String(r.trip_number || r.tripNumber || r.idTrip || 'N/A');
  return {
    id: String(r.id_monitoring_order || r.idTrip || nroViaje),
    nroViaje,
    placa: String(r.license_plate || r.vehiclePlate || 'N/A'),
    conductor: String(r.driver_name || r.driverName || 'Sin conductor'),
    telefono: String(r.driver_phone || r.driverPhone || ''),
    cliente: String(r.company_customer_name || r.customerName || 'General'),
    origen: String(r.origin_city_name || r.origin || 'Origen'),
    destino: String(r.destiny_city_name || r.destination || 'Destino'),
    citaProgramada: (() => {
      const c = parseCitaControlT(r.appointment_fulfillment);
      return c ? `${c.punto === 'DESTINO' ? 'Descargue' : 'Cargue'} ${c.programadaTexto}` : 'N/A';
    })(),
    etaEstimada: parseCitaControlT(r.appointment_fulfillment)?.etaTexto || 'N/A',
    semaforoETA: semaforoDesdeControlT(r),
    porcentajeRuta: Number(r.percentage_travel || r.routePercentage || 0),
    velocidadKmh: Number(r.speed || 0),
    ubicacion: String(r.current_address_location || r.currentLocation || 'En ruta'),
    ultimoEvento: String(r.last_event || r.lastEvent || 'Tránsito'),
    novedadResumen: String(r.novelty || 'Sin novedad'),
    estadoViaje: (r.state_travel || 'En Transíto') as Viaje['estadoViaje'],
    idMonitoreo: r.id_monitoring_order !== undefined && r.id_monitoring_order !== null ? String(r.id_monitoring_order) : undefined,
    novedadActual: r.novelty ? String(r.novelty) : undefined,
    etaTexto: r.appointment_fulfillment ? String(r.appointment_fulfillment) : undefined,
    destinoLugar: r.destiny_location_name ? String(r.destiny_location_name) : undefined,
    ultimoReporteGps: parseFechaControlT(r.latest_gps_report_Controlt || r.latest_gps_report)?.toISOString(),
    latitud: r.latitude !== undefined && r.latitude !== null && r.latitude !== '' ? Number(r.latitude) : undefined,
    longitud: r.longitude !== undefined && r.longitude !== null && r.longitude !== '' ? Number(r.longitude) : undefined,
  };
}

export function idAlarmaControlT(a: any): string {
  const id = a?.id_monitoring_orders_alarm ?? a?.id_monitoring_order_alarm ?? a?.idAlarm ?? a?.id;
  return id === undefined || id === null ? '' : String(id);
}

export function mapAlarmaControlT(a: any): Alarma {
  return {
    id: idAlarmaControlT(a),
    prioridad: prioridadDesdeControlT(a),
    evento: String(a.alarm_name || a.eventName || a.event || 'LLAMADA DE SEGUIMIENTO'),
    nroViaje: String(a.trip_number || a.tripNumber || a.idTrip || 'N/A'),
    placa: String(a.license_plate || a.vehiclePlate || a.plate || 'N/A'),
    conductor: String(a.driver_name || a.driverName || 'Sin conductor'),
    telefono: String(a.driver_phone || a.driverPhone || ''),
    cliente: String(a.company_customer_name || a.customerName || a.client || 'General'),
    // ControlT entrega la fecha en UTC («MM/DD/YYYYTHH:mm:ss»): se muestra en hora de Colombia
    fechaHora: (() => {
      const crudo = a.create_on || a.alarm_date || a.alarmDate || '';
      const f = parseFechaControlT(crudo);
      return f ? fechaHoraCO(f) : String(crudo);
    })(),
    ubicacion: String(a.address || a.current_address_location || a.currentLocation || 'En ruta'),
    velocidadKmh: Number(a.speed || 0),
    semaforoETA: semaforoDesdeControlT(a),
    ultimoEventoResumen: String(a.last_event || a.lastEvent || ''),
    estado: 'PENDIENTE',
    idMonitoreo: a.id_monitoring_order !== undefined && a.id_monitoring_order !== null ? String(a.id_monitoring_order) : undefined,
    estadoViaje: a.state_travel ? String(a.state_travel) : undefined,
    novedadViaje: a.novelty ? String(a.novelty) : undefined,
    motivosNoAutomatica: motivosNoAtencionAutomatica(a),
  };
}

// ---------------------------------------------------------------------------
// Requerimiento 1.1 — Condiciones de atención automática
// ---------------------------------------------------------------------------

/**
 * Las alarmas de ControlT no traen semáforo, estado ni novedad del viaje: se cruzan con el
 * resumen de viajes por id_monitoring_order. Los valores de la alarma tienen prioridad,
 * excepto los nulos (que no deben borrar el dato del viaje).
 */
export function enriquecerAlarmas(alarmasCrudas: any[], viajesCrudos: any[] | null): any[] {
  const porMonitoreo = new Map<string, any>();
  for (const v of viajesCrudos || []) {
    if (v?.id_monitoring_order !== undefined && v?.id_monitoring_order !== null) porMonitoreo.set(String(v.id_monitoring_order), v);
  }
  return alarmasCrudas.map((a) => {
    const viaje = porMonitoreo.get(String(a?.id_monitoring_order ?? ''));
    const sinNulos = Object.fromEntries(Object.entries(a || {}).filter(([, v]) => v !== null && v !== undefined && v !== ''));
    return viaje ? { ...viaje, ...sinNulos, __conViaje: true } : { ...sinNulos, __conViaje: false };
  });
}

export function esLlamadaDeSeguimiento(a: any): boolean {
  return normalizarTexto(a?.alarm_name || a?.eventName || a?.event).includes('SEGUIMIENTO');
}

/**
 * Condiciones que se pueden evaluar sin consultar el GPS. Devuelve los motivos por los que
 * la alarma NO cumple (lista vacía = cumple). La condición de movimiento se verifica aparte,
 * con la posición GPS en vivo, justo antes de atender.
 */
export function motivosNoAtencionAutomatica(a: any): string[] {
  const motivos: string[] = [];
  if (!esLlamadaDeSeguimiento(a)) motivos.push('No es llamada de seguimiento');
  if (a?.__conViaje === false) {
    motivos.push('Sin datos del viaje en ControlT');
    return motivos;
  }
  if (semaforoDesdeControlT(a) !== 'A_TIEMPO') motivos.push('Semáforo no está en verde');
  const estado = normalizarTexto(a?.state_travel);
  if (estado !== 'EN TRANSITO') motivos.push(`Viaje ${a?.state_travel ? `en estado «${a.state_travel}»` : 'sin estado'}`);
  if (normalizarTexto(a?.novelty).includes('FALLA MECANICA')) motivos.push('Novedad anterior: falla mecánica');
  return motivos;
}

/**
 * Verifica con la posición GPS en vivo que el vehículo NO esté detenido.
 * Si no hay reporte reciente se considera no verificable (y la alarma queda para el auxiliar).
 */
export async function verificarMovimiento(placa: string): Promise<{ enMovimiento: boolean; velocidad: number | null; motivo?: string }> {
  try {
    const data: any = await controltClient.getCurrentPosition(placa);
    const pos = data?.result ?? data;
    if (!pos || typeof pos !== 'object') return { enMovimiento: false, velocidad: null, motivo: 'Sin posición GPS' };
    const velocidad = Number(String(pos.speed ?? '').replace(',', '.'));
    const fecha = parseFechaControlT(pos.dateGPS || pos.createdOn);
    if (!fecha || Date.now() - fecha.getTime() > GPS_VIGENCIA_MINUTOS * 60_000) {
      return { enMovimiento: false, velocidad: isFinite(velocidad) ? velocidad : null, motivo: `GPS sin reporte en los últimos ${GPS_VIGENCIA_MINUTOS} min` };
    }
    if (!isFinite(velocidad) || velocidad <= 0) return { enMovimiento: false, velocidad: isFinite(velocidad) ? velocidad : null, motivo: 'Vehículo detenido' };
    return { enMovimiento: true, velocidad };
  } catch (err: any) {
    return { enMovimiento: false, velocidad: null, motivo: 'No se pudo consultar el GPS' };
  }
}

function mapViajeMySql(r: any): Viaje {
  return {
    id: String(r.id),
    nroViaje: String(r.nro_viaje),
    placa: String(r.placa),
    conductor: String(r.conductor || 'Sin conductor'),
    telefono: String(r.telefono || ''),
    cliente: String(r.cliente || 'General'),
    origen: String(r.origen || ''),
    destino: String(r.destino || ''),
    citaProgramada: r.cita_programada ? String(r.cita_programada) : 'N/A',
    etaEstimada: r.eta_estimada ? String(r.eta_estimada) : 'N/A',
    semaforoETA: (r.semaforo_eta || 'SIN_CALCULO') as SemaforoETA,
    porcentajeRuta: Number(r.porcentaje_ruta || 0),
    velocidadKmh: Number(r.velocidad_kmh || 0),
    ubicacion: String(r.ubicacion || ''),
    ultimoEvento: String(r.ultimo_evento || ''),
    novedadResumen: String(r.novedad_resumen || ''),
    estadoViaje: (r.estado_viaje || 'En Transíto') as Viaje['estadoViaje'],
  };
}

function extraerLista(data: any): any[] {
  const lista = data?.result || data?.data?.records || (Array.isArray(data) ? data : []);
  return Array.isArray(lista) ? lista : [];
}

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Paginación contra ControlT
// ---------------------------------------------------------------------------

// Igual que la pantalla de ControlT (size=50): con size=200 el resumen devolvía otro conjunto de viajes.
const VIAJES_POR_PAGINA = 50;
const ALARMAS_POR_PAGINA = 100;
/** Tope de seguridad para no exceder el tiempo de ejecución de Vercel (≈2.000 viajes / 1.000 alarmas). */
const MAX_PAGINAS = 20;

export interface RespuestaPaginada {
  info: { count: number };
  result: any[];
  /** Compatibilidad con código que lee la forma alternativa { data: { records } }. */
  data?: { records?: any[] };
  /** false si alguna página falló o se alcanzó MAX_PAGINAS antes de completar el total. */
  completo: boolean;
}

/**
 * Descarga todas las páginas de un listado de ControlT.
 * - Se detiene al alcanzar info.count, al recibir una página vacía o incompleta,
 *   o si una página no aporta registros nuevos (protege si ControlT ignorara `page`).
 * - Deduplica por clave para no inflar conteos.
 * - Devuelve null solo si la PRIMERA página falla (sin conexión).
 */
async function descargarTodasLasPaginas(
  obtenerPagina: (size: number, page: number) => Promise<any>,
  size: number,
  clave: (item: any) => string,
  etiqueta: string
): Promise<RespuestaPaginada | null> {
  const primera = await obtenerPagina(size, 1);
  if (!primera) return null;

  const vistos = new Set<string>();
  const items: any[] = [];
  const agregar = (lista: any[]): number => {
    let nuevos = 0;
    for (const it of lista) {
      const k = clave(it);
      if (k && vistos.has(k)) continue;
      if (k) vistos.add(k);
      items.push(it);
      nuevos++;
    }
    return nuevos;
  };

  let ultima = extraerLista(primera);
  agregar(ultima);
  const totalDeclarado = Number(primera?.info?.count ?? primera?.total);
  const hayTotal = Number.isFinite(totalDeclarado) && totalDeclarado > 0;
  let completo = true;

  for (let pagina = 2; ; pagina++) {
    // Con info.count se pagina hasta completarlo (aunque ControlT devuelva páginas más cortas);
    // sin total, se sigue mientras las páginas lleguen llenas.
    const faltan = hayTotal ? items.length < totalDeclarado : ultima.length >= size;
    if (!faltan) break;
    if (pagina > MAX_PAGINAS) {
      completo = false;
      console.warn(`[Flota] ${etiqueta}: se alcanzó el tope de ${MAX_PAGINAS} páginas (${items.length} de ${hayTotal ? totalDeclarado : '?'}).`);
      break;
    }
    const data = await obtenerPagina(size, pagina).catch(() => null);
    if (!data) {
      completo = false;
      console.warn(`[Flota] ${etiqueta}: falló la página ${pagina}; se usan ${items.length} registros.`);
      break;
    }
    ultima = extraerLista(data);
    if (ultima.length === 0) break;
    if (agregar(ultima) === 0) {
      console.warn(`[Flota] ${etiqueta}: la página ${pagina} no trajo registros nuevos; se detiene la paginación.`);
      break;
    }
  }

  if (hayTotal && items.length < totalDeclarado && completo) completo = false;
  return { info: { count: hayTotal ? totalDeclarado : items.length }, result: items, completo };
}

const claveViaje = (r: any) => String(r?.id_monitoring_order ?? r?.trip_number ?? r?.tripNumber ?? '');
const claveAlarma = (a: any) => idAlarmaControlT(a);

/** Todos los viajes activos de ControlT con forma { info, result } (null si no hay conexión). */
export async function obtenerResumenViajesCompleto(username?: string): Promise<RespuestaPaginada | null> {
  if (!controltClient.isConfigured()) return null;
  try {
    return await descargarTodasLasPaginas(
      (size, page) => controltClient.getSummaryTrips(size, page, username),
      VIAJES_POR_PAGINA,
      claveViaje,
      'Viajes'
    );
  } catch (err: any) {
    console.warn('[Flota] ControlT no respondió viajes:', err.message);
    return null;
  }
}

/** Todas las alarmas pendientes de ControlT con forma { info, result } (null si no hay conexión). */
export async function obtenerAlarmasPendientesCompleto(username?: string): Promise<RespuestaPaginada | null> {
  if (!controltClient.isConfigured()) return null;
  try {
    return await descargarTodasLasPaginas(
      (size, page) => controltClient.getAlarmsToAttend(size, page, username),
      ALARMAS_POR_PAGINA,
      claveAlarma,
      'Alarmas'
    );
  } catch (err: any) {
    console.warn('[Flota] ControlT no respondió alarmas:', err.message);
    return null;
  }
}

/** Viajes crudos de ControlT (o null si ControlT no está configurado / no respondió). */
export async function obtenerViajesCrudosControlT(username?: string): Promise<any[] | null> {
  const r = await obtenerResumenViajesCompleto(username);
  return r ? r.result : null;
}

/** Alarmas pendientes crudas de ControlT (o null si no hay conexión). */
export async function obtenerAlarmasCrudasControlT(username?: string): Promise<any[] | null> {
  const r = await obtenerAlarmasPendientesCompleto(username);
  return r ? r.result : null;
}

/** Snapshot reciente de viajes en MySQL (sincronizado por el cron). */
export async function obtenerViajesMySql(filtroSemaforo: string = 'TODOS'): Promise<Viaje[]> {
  const p = getMySqlPool();
  if (!p) return [];
  try {
    const params: any[] = [];
    let sql = `SELECT * FROM viajes WHERE ${SQL_VIAJES_VIGENTES}`;
    if (filtroSemaforo && filtroSemaforo !== 'TODOS') {
      sql += ' AND semaforo_eta = ?';
      params.push(filtroSemaforo);
    }
    sql += ' ORDER BY nro_viaje DESC LIMIT 500';
    const [rows]: any = await p.execute(sql, params);
    return (rows || []).map(mapViajeMySql);
  } catch (err: any) {
    console.warn('[Flota] Error leyendo snapshot de viajes:', err.message);
    return [];
  }
}

/** Viajes reales: ControlT en vivo, si no, snapshot MySQL fresco. Nunca datos de ejemplo. */
export async function obtenerViajes(
  filtroSemaforo: string = 'TODOS'
): Promise<{ viajes: Viaje[]; fuente: FuenteDatos }> {
  const crudos = await obtenerViajesCrudosControlT();
  if (crudos && crudos.length > 0) {
    let viajes = crudos.map(mapViajeControlT);
    if (filtroSemaforo && filtroSemaforo !== 'TODOS') viajes = viajes.filter((v) => v.semaforoETA === filtroSemaforo);
    return { viajes, fuente: 'CONTROLT' };
  }
  const snapshot = await obtenerViajesMySql(filtroSemaforo);
  return { viajes: snapshot, fuente: snapshot.length > 0 ? 'MYSQL' : 'SIN_DATOS' };
}

/** Alarmas pendientes reales (siempre ControlT). `disponible=false` si no hubo conexión. */
export async function obtenerAlarmasPendientes(
  prioridad: string = 'TODAS'
): Promise<{ alarmas: Alarma[]; disponible: boolean }> {
  const [crudas, viajes] = await Promise.all([obtenerAlarmasCrudasControlT(), obtenerViajesCrudosControlT()]);
  if (crudas === null) return { alarmas: [], disponible: false };
  let alarmas = enriquecerAlarmas(crudas, viajes).map(mapAlarmaControlT).filter((a) => a.id);
  if (prioridad && prioridad !== 'TODAS') alarmas = alarmas.filter((a) => a.prioridad === prioridad);
  return { alarmas, disponible: true };
}

/** Historial real de atenciones (auditoría MySQL). */
export async function obtenerHistorial(limite: number = 30): Promise<HistorialItem[]> {
  const p = getMySqlPool();
  if (!p) return [];
  const lim = Math.max(1, Math.min(200, Math.floor(Number(limite) || 30)));
  try {
    const [rows]: any = await p.execute(
      `SELECT id, alarma_id, nro_viaje, placa, novedad_aplicada, comentario, canal_origen, usuario_origen, exitoso,
              DATE_FORMAT(CONVERT_TZ(fecha_registro, @@session.time_zone, '-05:00'), '%Y-%m-%d %H:%i') AS fecha
       FROM atenciones_auditoria
       ORDER BY fecha_registro DESC
       LIMIT ${lim}`
    );
    return (rows || []).map((r: any) => ({
      id: String(r.id),
      alarmaId: String(r.alarma_id),
      viaje: String(r.nro_viaje),
      placa: String(r.placa),
      novedad: String(r.novedad_aplicada),
      comentario: String(r.comentario),
      fecha: String(r.fecha),
      usuario: String(r.usuario_origen || ''),
      canal: String(r.canal_origen || ''),
      exitoso: Boolean(r.exitoso),
    }));
  } catch (err: any) {
    console.warn('[Flota] Error leyendo historial:', err.message);
    return [];
  }
}

/** Número de atenciones exitosas registradas hoy. */
export async function contarAtendidasHoy(): Promise<number> {
  const p = getMySqlPool();
  if (!p) return 0;
  try {
    const [rows]: any = await p.execute(
      `SELECT COUNT(*) AS n FROM atenciones_auditoria WHERE exitoso = 1 AND fecha_registro >= CURDATE()`
    );
    return Number(rows?.[0]?.n || 0);
  } catch {
    return 0;
  }
}

export function calcularMetricas(viajes: Viaje[], alarmas: Alarma[], atendidasHoy: number): ResumenMetricas {
  return {
    totalViajes: viajes.length,
    aTiempo: viajes.filter((v) => v.semaforoETA === 'A_TIEMPO').length,
    tarde: viajes.filter((v) => v.semaforoETA === 'TARDE').length,
    tolerancia: viajes.filter((v) => v.semaforoETA === 'TOLERANCIA').length,
    sinCalculo: viajes.filter((v) => v.semaforoETA === 'SIN_CALCULO').length,
    totalAlarmas: alarmas.length,
    alarmasCriticas: alarmas.filter((a) => a.prioridad === 'CRITICA').length,
    alarmasAltas: alarmas.filter((a) => a.prioridad === 'ALTA').length,
    alarmasBajas: alarmas.filter((a) => a.prioridad === 'BAJA').length,
    alarmasAtendidasHoy: atendidasHoy,
  };
}

/** Métricas consolidadas con datos reales. */
export async function obtenerMetricas(): Promise<{ metricas: ResumenMetricas; fuenteViajes: FuenteDatos; alarmasDisponibles: boolean }> {
  const [v, a, hoy] = await Promise.all([obtenerViajes('TODOS'), obtenerAlarmasPendientes('TODAS'), contarAtendidasHoy()]);
  return { metricas: calcularMetricas(v.viajes, a.alarmas, hoy), fuenteViajes: v.fuente, alarmasDisponibles: a.disponible };
}

// ---------------------------------------------------------------------------
// Acciones (siempre contra ControlT, con auditoría del resultado real)
// ---------------------------------------------------------------------------

/** Cumple las condiciones de 1.1 que no requieren GPS (la de movimiento se verifica al atender). */
export function esCandidataLoteATiempo(a: any): boolean {
  return motivosNoAtencionAutomatica(a).length === 0;
}

export interface NovedadControlT {
  id: number;
  codigo: string;
  nombre: string;
}

const cacheNovedades = new Map<string, { novedad: NovedadControlT | null; expira: number }>();
const CACHE_NOVEDADES_MS = 6 * 60 * 60 * 1000;

/**
 * Busca en el catálogo de novedades de ESA alarma la novedad «En ruta» (exacta) y, si no existe,
 * «En ruta sin novedad alguna». Se guarda en caché por tipo de alarma (id_alarm) durante 6 horas.
 * Devuelve null si el catálogo no trae ninguna de las dos o no se pudo consultar.
 */
export async function elegirNovedadEnRuta(alarmaCruda: any, username?: string): Promise<NovedadControlT | null> {
  const idAlarma = idAlarmaControlT(alarmaCruda);
  if (!idAlarma) return null;
  const clave = String(alarmaCruda?.id_alarm ?? `alarma:${idAlarma}`);
  const enCache = cacheNovedades.get(clave);
  if (enCache && enCache.expira > Date.now()) return enCache.novedad;

  const data: any = await controltClient.getNoveltiesByAlarm(idAlarma, username).catch(() => null);
  if (!data) return null; // no se cachea un fallo de consulta
  const lista: any[] = extraerLista(data);
  const buscar = (nombre: string) => lista.find((n) => normalizarTexto(n?.name) === nombre && n?.isActive !== false);
  // «En ruta sin novedad alguna» (42) es la que ControlT acepta desde el piloto; «En ruta» (1180, con código
  // truncado en el catálogo) fue rechazada el 02/12/2026, por eso queda solo como respaldo.
  const elegida = buscar('EN RUTA SIN NOVEDAD ALGUNA') || buscar('EN RUTA');
  const novedad: NovedadControlT | null = elegida
    ? { id: Number(elegida.idNovelty), codigo: String(elegida.code ?? ''), nombre: String(elegida.name) }
    : null;
  cacheNovedades.set(clave, { novedad, expira: Date.now() + CACHE_NOVEDADES_MS });
  return novedad;
}

export type ResultadoAtencion =
  | { estado: 'OK'; alarma: Alarma; respuesta: any }
  | { estado: 'DUPLICADA'; alarma: Alarma; mensaje: string }
  | { estado: 'FALLIDA'; alarma: Alarma; mensaje: string; respuesta: any }
  | { estado: 'NO_ENCONTRADA'; mensaje: string }
  | { estado: 'SIN_CONEXION'; mensaje: string };

async function atenderCruda(
  cruda: any,
  ctx: { usuario: string; canal: CanalOrigen; comentario?: string; username?: string }
): Promise<ResultadoAtencion> {
  const alarma = mapAlarmaControlT(cruda);
  const comentario = ctx.comentario || COMENTARIO_EN_RUTA;
  const revisor = String(cruda?.user_who_reviews || '').trim();

  // Solo se atiende lo que está AHORA en «Alarmas por atender» de ControlT (se consulta justo antes de enviar):
  // ControlT responde 200 sin guardar nada si la alarma ya no está en la cola.
  const colaActual = await obtenerAlarmasCrudasControlT(ctx.username).catch(() => null);
  const enCola = colaActual ? colaActual.find((a: any) => idAlarmaControlT(a) === alarma.id) : undefined;
  if (colaActual && !enCola) {
    return {
      estado: 'FALLIDA',
      alarma,
      respuesta: null,
      mensaje: 'La alarma ya no está en «Alarmas por atender» de ControlT; no se envió.',
    };
  }

  const novedad = await elegirNovedadEnRuta(cruda, ctx.username);
  if (!novedad) {
    return {
      estado: 'FALLIDA',
      alarma,
      respuesta: null,
      mensaje: 'No se encontró la novedad «En ruta sin novedad alguna» en el catálogo de ControlT para esta alarma; queda para el auxiliar.',
    };
  }
  let respuesta: any = null;
  try {
    respuesta = await controltClient.attendAlarm({
      idMonitoringOrdersAlarm: alarma.id,
      numberTrip: alarma.nroViaje,
      licensePlate: alarma.placa,
      noveltySelected: novedad.id,
      codeNoveltySelected: novedad.codigo,
      comment: comentario,
      address: alarma.ubicacion,
      username: ctx.username,
    });
  } catch (err: any) {
    respuesta = { success: false, error: err.message };
  }

  if (isDuplicateAttend(respuesta)) {
    return { estado: 'DUPLICADA', alarma, mensaje: respuesta.error };
  }

  let ok = isAttendSuccess(respuesta);
  let verificadaEnCola = false;
  // Si ControlT no lo confirmó pero tampoco devolvió un error HTTP, se verifica en la cola:
  // si la alarma ya no está pendiente, la atención quedó guardada.
  if (!ok && respuesta && !(respuesta.httpStatus >= 400)) {
    const cola = await obtenerAlarmasCrudasControlT(ctx.username).catch(() => null);
    if (cola && !cola.some((a: any) => idAlarmaControlT(a) === alarma.id)) {
      ok = true;
      verificadaEnCola = true;
    }
  }
  if (!ok) {
    console.warn(
      `[Atención] ControlT no confirmó la alarma ${alarma.id} (${alarma.placa}). Respuesta:`,
      JSON.stringify(respuesta)?.slice(0, 500)
    );
  }
  await registrarAuditoriaDB({
    alarmaId: alarma.id,
    nroViaje: alarma.nroViaje,
    placa: alarma.placa,
    novedad: novedad.nombre,
    comentario,
    canalOrigen: ctx.canal,
    usuarioOrigen: ctx.usuario,
    exitoso: ok,
  });

  const atendida: Alarma = {
    ...alarma,
    estado: ok ? 'ATENDIDA' : 'PENDIENTE',
    novedadAplicada: novedad.nombre,
    comentarioRegistrado: comentario,
    atendidaPor: ctx.usuario,
  };
  if (ok) return { estado: 'OK', alarma: atendida, respuesta: verificadaEnCola ? { ...respuesta, verificadaEnCola: true } : respuesta };
  const detalle =
    (respuesta
      ? ` (HTTP ${respuesta.httpStatus ?? '?'}: ${String(respuesta.cuerpo ?? respuesta.message ?? respuesta.error ?? JSON.stringify(respuesta)).slice(0, 160) || 'cuerpo vacío'})`
      : ' (sin respuesta)') +
    (revisor ? `; revisor asignado en ControlT: ${revisor}; enviado como: ${ctx.username || 'cuenta del servidor'}` : '');
  return {
    estado: 'FALLIDA',
    alarma: atendida,
    respuesta,
    mensaje: respuesta?.error || `ControlT no confirmó la atención${detalle}.`,
  };
}

/**
 * Atiende UNA alarma real. Se identifica por ID de alarma, número de viaje o placa,
 * buscándola en la cola de pendientes de ControlT (nunca en datos locales).
 */
export async function atenderAlarmaReal(params: {
  alarmaId?: string;
  nroViaje?: string;
  placa?: string;
  comentario?: string;
  usuario: string;
  canal: CanalOrigen;
  username?: string;
}): Promise<ResultadoAtencion> {
  const crudas = await obtenerAlarmasCrudasControlT(params.username);
  if (crudas === null) {
    return { estado: 'SIN_CONEXION', mensaje: 'No hay conexión con ControlT en este momento. Intenta de nuevo en unos minutos.' };
  }
  const id = params.alarmaId ? String(params.alarmaId).trim() : '';
  const viaje = params.nroViaje ? String(params.nroViaje).trim() : '';
  const placa = params.placa ? String(params.placa).trim().toUpperCase() : '';

  const cruda = crudas.find((a) => {
    if (id && idAlarmaControlT(a) === id) return true;
    if (viaje && String(a.trip_number || a.tripNumber || '') === viaje) return true;
    if (placa && String(a.license_plate || a.vehiclePlate || '').toUpperCase() === placa) return true;
    return false;
  });
  if (!cruda) {
    return {
      estado: 'NO_ENCONTRADA',
      mensaje: `No encontré una alarma pendiente en ControlT para ${id || viaje || placa || 'la referencia indicada'}. Puede que ya haya sido atendida.`,
    };
  }
  return atenderCruda(cruda, params);
}

export interface AlarmaOmitida {
  alarma: Alarma;
  motivo: string;
}

/**
 * Requerimiento 1.1 — Atiende en lote las llamadas de seguimiento que cumplen TODAS las condiciones:
 *  1. Semáforo en verde.  2. Viaje «En tránsito».  3. Novedad anterior distinta de «Falla mecánica».
 *  4. Vehículo en movimiento según el GPS en vivo.
 * Registra la novedad «En ruta sin novedad alguna» (42) con el comentario «Cargado en ruta sin novedad at.».
 * Las alarmas que no cumplen quedan pendientes para el auxiliar de tráfico.
 */
export async function atenderLoteATiempoReal(params: {
  usuario: string;
  canal: CanalOrigen;
  limite?: number;
  username?: string;
  /** Datos ya descargados en el mismo ciclo (evita volver a pedirlos a ControlT). */
  alarmasCrudas?: any[];
  viajesCrudos?: any[] | null;
}): Promise<{
  disponible: boolean;
  candidatas: number;
  atendidas: Alarma[];
  fallidas: Alarma[];
  duplicadas: Alarma[];
  omitidas: AlarmaOmitida[];
  /** Atenciones enviadas que ControlT no confirmó, con su respuesta (diagnóstico). */
  rechazos: AlarmaOmitida[];
}> {
  const [crudas, viajes] = params.alarmasCrudas
    ? [params.alarmasCrudas, params.viajesCrudos ?? null]
    : await Promise.all([obtenerAlarmasCrudasControlT(params.username), obtenerViajesCrudosControlT(params.username)]);
  const vacio = { candidatas: 0, atendidas: [], fallidas: [], duplicadas: [], omitidas: [], rechazos: [] };
  if (crudas === null) return { disponible: false, ...vacio };

  const candidatas = enriquecerAlarmas(crudas, viajes).filter(esCandidataLoteATiempo);
  const limite = Math.max(1, Math.min(20, Math.floor(params.limite || 10)));
  const lote = candidatas.slice(0, limite);

  const atendidas: Alarma[] = [];
  const fallidas: Alarma[] = [];
  const duplicadas: Alarma[] = [];
  const omitidas: AlarmaOmitida[] = [];
  const rechazos: AlarmaOmitida[] = [];
  // Secuencial: evita saturar ControlT y respeta el reclamo atómico por alarma
  for (const c of lote) {
    const mov = await verificarMovimiento(String(c.license_plate || ''));
    if (!mov.enMovimiento) {
      omitidas.push({ alarma: mapAlarmaControlT(c), motivo: mov.motivo || 'Vehículo detenido' });
      continue;
    }
    const r = await atenderCruda(c, { usuario: params.usuario, canal: params.canal, username: params.username, comentario: COMENTARIO_EN_RUTA });
    if (r.estado === 'OK') atendidas.push(r.alarma);
    else if (r.estado === 'DUPLICADA') duplicadas.push(r.alarma);
    else if (r.estado === 'FALLIDA' && r.respuesta === null) omitidas.push({ alarma: r.alarma, motivo: r.mensaje });
    else if (r.estado === 'FALLIDA') {
      fallidas.push(r.alarma);
      rechazos.push({ alarma: r.alarma, motivo: r.mensaje });
    }
  }
  return { disponible: true, candidatas: candidatas.length, atendidas, fallidas, duplicadas, omitidas, rechazos };
}
