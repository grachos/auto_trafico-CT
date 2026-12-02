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

import { controltClient, isAttendSuccess, isDuplicateAttend } from './controlt-service';
import { getMySqlPool, registrarAuditoriaDB } from './db';
import type { Alarma, PrioridadAlarma, ResumenMetricas, SemaforoETA, Viaje } from '@/types';

/** Un viaje es vigente si el cron (cada 10 min) lo actualizó en los últimos 30 min (3 ciclos de margen). */
export const VIAJES_FRESCURA_MINUTOS = 30;
/** Condición SQL para viajes vigentes (actualizados por el cron recientemente). */
export const SQL_VIAJES_VIGENTES = `actualizado_en >= (CURRENT_TIMESTAMP - INTERVAL ${VIAJES_FRESCURA_MINUTOS} MINUTE)`;
export const NOVEDAD_EN_RUTA = 'En ruta sin novedad alguna';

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
    citaProgramada: String(r.appointment_fulfillment || r.appointmentDate || 'N/A'),
    etaEstimada: String(r.latest_gps_report_Controlt || r.etaDate || 'N/A'),
    semaforoETA: semaforoDesdeControlT(r),
    porcentajeRuta: Number(r.percentage_travel || r.routePercentage || 0),
    velocidadKmh: Number(r.speed || 0),
    ubicacion: String(r.current_address_location || r.currentLocation || 'En ruta'),
    ultimoEvento: String(r.last_event || r.lastEvent || 'Tránsito'),
    novedadResumen: String(r.novelty || 'Sin novedad'),
    estadoViaje: (r.state_travel || 'En Transíto') as Viaje['estadoViaje'],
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
    fechaHora: String(a.alarm_date || a.alarmDate || ''),
    ubicacion: String(a.address || a.current_address_location || a.currentLocation || 'En ruta'),
    velocidadKmh: Number(a.speed || 0),
    semaforoETA: semaforoDesdeControlT(a),
    ultimoEventoResumen: String(a.last_event || a.lastEvent || ''),
    estado: 'PENDIENTE',
  };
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

const VIAJES_POR_PAGINA = 200;
const ALARMAS_POR_PAGINA = 100;
/** Tope de seguridad para no exceder el tiempo de ejecución de Vercel (≈2.000 viajes / 1.000 alarmas). */
const MAX_PAGINAS = 10;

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
  const crudas = await obtenerAlarmasCrudasControlT();
  if (crudas === null) return { alarmas: [], disponible: false };
  let alarmas = crudas.map(mapAlarmaControlT).filter((a) => a.id);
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
              DATE_FORMAT(fecha_registro, '%Y-%m-%d %H:%i') AS fecha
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

export function esCandidataLoteATiempo(a: any): boolean {
  const ev = String(a?.alarm_name || a?.eventName || a?.event || '').toUpperCase();
  return semaforoDesdeControlT(a) === 'A_TIEMPO' && ev.includes('SEGUIMIENTO');
}

function comentarioEnRuta(a: any): string {
  const speed = Number(a?.speed || 0);
  const address = a?.address || a?.current_address_location || 'En ruta';
  return `Vehículo en tránsito normal a ${speed} km/h en ${address}. Ruta sin novedad alguna.`;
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
  const comentario = ctx.comentario || comentarioEnRuta(cruda);
  let respuesta: any = null;
  try {
    respuesta = await controltClient.attendAlarm({
      idMonitoringOrdersAlarm: alarma.id,
      numberTrip: alarma.nroViaje,
      licensePlate: alarma.placa,
      noveltySelected: 1,
      codeNoveltySelected: 'EN_RUTA',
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

  const ok = isAttendSuccess(respuesta);
  await registrarAuditoriaDB({
    alarmaId: alarma.id,
    nroViaje: alarma.nroViaje,
    placa: alarma.placa,
    novedad: NOVEDAD_EN_RUTA,
    comentario,
    canalOrigen: ctx.canal,
    usuarioOrigen: ctx.usuario,
    exitoso: ok,
  });

  const atendida: Alarma = {
    ...alarma,
    estado: ok ? 'ATENDIDA' : 'PENDIENTE',
    novedadAplicada: NOVEDAD_EN_RUTA,
    comentarioRegistrado: comentario,
    atendidaPor: ctx.usuario,
  };
  if (ok) return { estado: 'OK', alarma: atendida, respuesta };
  return {
    estado: 'FALLIDA',
    alarma: atendida,
    respuesta,
    mensaje: respuesta?.error || 'ControlT no confirmó la atención.',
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

/**
 * Atiende en lote las alarmas de "LLAMADA DE SEGUIMIENTO" de vehículos A TIEMPO
 * tomadas de la cola real de ControlT.
 */
export async function atenderLoteATiempoReal(params: {
  usuario: string;
  canal: CanalOrigen;
  limite?: number;
  username?: string;
}): Promise<{
  disponible: boolean;
  candidatas: number;
  atendidas: Alarma[];
  fallidas: Alarma[];
  duplicadas: Alarma[];
}> {
  const crudas = await obtenerAlarmasCrudasControlT(params.username);
  if (crudas === null) return { disponible: false, candidatas: 0, atendidas: [], fallidas: [], duplicadas: [] };

  const candidatas = crudas.filter(esCandidataLoteATiempo);
  const limite = Math.max(1, Math.min(20, Math.floor(params.limite || 10)));
  const lote = candidatas.slice(0, limite);

  const atendidas: Alarma[] = [];
  const fallidas: Alarma[] = [];
  const duplicadas: Alarma[] = [];
  // Secuencial: evita saturar ControlT y respeta el reclamo atómico por alarma
  for (const c of lote) {
    const r = await atenderCruda(c, params);
    if (r.estado === 'OK') atendidas.push(r.alarma);
    else if (r.estado === 'DUPLICADA') duplicadas.push(r.alarma);
    else if (r.estado === 'FALLIDA') fallidas.push(r.alarma);
  }
  return { disponible: true, candidatas: candidatas.length, atendidas, fallidas, duplicadas };
}
