/**
 * REQUERIMIENTOS 1.2 y 2.4 — SEGUIMIENTO DE CITAS DE DESCARGUE
 *
 * ControlT entrega en appointment_fulfillment la ETA y la cita programada del siguiente punto:
 * «La fecha aproximada de llegada al Destino es 02/12/2026 12:02:36 y la fecha programada es 30/11/2026 20:00:00».
 * Para viajes «En tránsito» cuyo siguiente punto es el DESTINO (cita de descargue):
 *   - ETA posterior a la cita            → incidente PERDIDA_CITA con el retraso exacto (ETA − cita): aviso al
 *     coordinador del cliente y recordatorio cada RECORDATORIO_MINUTOS hasta que se registre una justificación.
 *   - ETA con menos de MARGEN_RIESGO_MIN de margen, o semáforo en tolerancia → RIESGO_CITA: aviso preventivo único.
 *   - Si el texto no trae fechas, se usa el semáforo de ControlT (rojo = pérdida, amarillo = riesgo).
 *   - Las citas del ORIGEN (cargue) no aplican a este control.
 *   - Si el viaje vuelve a tiempo o deja de estar en tránsito, el incidente se cierra solo.
 * Los avisos van al despachador del viaje (o, si no tiene Telegram, a los coordinadores del cliente)
 * y se agrupan por destinatario: cada persona recibe un solo mensaje con todos sus viajes.
 */
import type { Pool } from 'mysql2/promise';
import { getMySqlPool } from './db';
import { normalizarTexto, semaforoDesdeControlT, parseCitaControlT, formatoDuracion } from './fleet-repository';
import { destinoDeViaje, enviarADestino, type DestinoAlerta } from './notificaciones';

export const RECORDATORIO_MINUTOS = 60;
/** Margen mínimo entre la ETA y la cita para no considerar el viaje en riesgo. */
export const MARGEN_RIESGO_MIN = 60;
const MAX_LINEAS_POR_SECCION = 12;

export type TipoIncidente = 'PERDIDA_CITA' | 'RIESGO_CITA';
export type EstadoIncidente = 'ABIERTO' | 'JUSTIFICADO' | 'CERRADO';

export interface Incidente {
  id: number;
  tipo: TipoIncidente;
  estado: EstadoIncidente;
  idMonitoreo: string | null;
  nroViaje: string;
  placa: string;
  cliente: string;
  conductor: string;
  telefono: string;
  destino: string;
  etaTexto: string;
  /** Cita de descargue programada y ETA, "DD/MM HH:mm" (hora local). */
  citaProgramada: string | null;
  etaEstimada: string | null;
  /** ETA − cita en minutos (positivo = retraso). */
  retrasoMin: number | null;
  minutosAbierto: number;
  avisos: number;
  justificacion: string | null;
  justificadoPor: string | null;
}

let tablaLista = false;
async function asegurarTabla(p: Pool): Promise<void> {
  if (tablaLista) return;
  try {
    await p.execute(`
      CREATE TABLE IF NOT EXISTS incidentes_viaje (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tipo VARCHAR(20) NOT NULL,
        id_monitoreo VARCHAR(30) NULL,
        nro_viaje VARCHAR(20) NOT NULL,
        placa VARCHAR(10) NOT NULL,
        cliente VARCHAR(150) NULL,
        conductor VARCHAR(150) NULL,
        telefono VARCHAR(30) NULL,
        destino VARCHAR(200) NULL,
        eta_texto VARCHAR(255) NULL,
        estado VARCHAR(15) NOT NULL DEFAULT 'ABIERTO',
        abierto_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        ultimo_aviso TIMESTAMP NULL DEFAULT NULL,
        avisos INT NOT NULL DEFAULT 0,
        justificacion TEXT NULL,
        justificado_por VARCHAR(120) NULL,
        justificado_en TIMESTAMP NULL DEFAULT NULL,
        cerrado_en TIMESTAMP NULL DEFAULT NULL,
        motivo_cierre VARCHAR(255) NULL,
        cita_programada VARCHAR(20) NULL,
        eta_estimada VARCHAR(20) NULL,
        retraso_min INT NULL,
        INDEX idx_inc_estado (estado, tipo),
        INDEX idx_inc_viaje (nro_viaje)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (err: any) {
    // Sin permiso CREATE: la tabla debe existir vía sql/006_incidentes_viaje.sql
    console.warn('[Incidentes] No se pudo ejecutar CREATE TABLE:', err.code || err.message);
  }
  // Columnas agregadas después de la primera versión (MariaDB admite IF NOT EXISTS)
  for (const col of ['cita_programada VARCHAR(20) NULL', 'eta_estimada VARCHAR(20) NULL', 'retraso_min INT NULL']) {
    try {
      await p.execute(`ALTER TABLE incidentes_viaje ADD COLUMN IF NOT EXISTS ${col}`);
    } catch (err: any) {
      console.warn('[Incidentes] No se pudo agregar columna (ejecuta sql/007_incidentes_cita.sql):', err.code || err.message);
    }
  }
  tablaLista = true;
}

const recortar = (v: any, n: number) => String(v ?? '').slice(0, n);

function datosViaje(r: any) {
  const destino = [r.destiny_location_name, r.destiny_city_name].filter(Boolean).join(', ');
  const cita = parseCitaControlT(r.appointment_fulfillment);
  return {
    cita,
    citaProgramada: cita ? cita.programadaTexto : null,
    etaEstimada: cita ? cita.etaTexto : null,
    retrasoMin: cita ? cita.retrasoMin : null,
    idMonitoreo: r.id_monitoring_order !== undefined && r.id_monitoring_order !== null ? recortar(r.id_monitoring_order, 30) : null,
    nroViaje: recortar(r.trip_number, 20),
    placa: recortar(r.license_plate, 10),
    cliente: recortar(normalizarTexto(r.company_customer_name), 150),
    conductor: recortar(r.full_driver || r.driver_name, 150),
    telefono: recortar(r.driver_phone, 30),
    destino: recortar(destino, 200),
    etaTexto: recortar(r.appointment_fulfillment, 255),
  };
}

function mapIncidente(r: any): Incidente {
  return {
    id: Number(r.id),
    tipo: r.tipo,
    estado: r.estado,
    idMonitoreo: r.id_monitoreo,
    nroViaje: r.nro_viaje,
    placa: r.placa,
    cliente: r.cliente || '',
    conductor: r.conductor || '',
    telefono: r.telefono || '',
    destino: r.destino || '',
    etaTexto: r.eta_texto || '',
    citaProgramada: r.cita_programada ?? null,
    etaEstimada: r.eta_estimada ?? null,
    retrasoMin: r.retraso_min === null || r.retraso_min === undefined ? null : Number(r.retraso_min),
    minutosAbierto: Number(r.minutos || 0),
    avisos: Number(r.avisos || 0),
    justificacion: r.justificacion,
    justificadoPor: r.justificado_por,
  };
}

const SELECT_INCIDENTE = `SELECT *, TIMESTAMPDIFF(MINUTE, abierto_en, CURRENT_TIMESTAMP) AS minutos,
  (ultimo_aviso IS NULL OR ultimo_aviso < (CURRENT_TIMESTAMP - INTERVAL ${RECORDATORIO_MINUTOS} MINUTE)) AS toca_recordar
  FROM incidentes_viaje`;

/** Incidentes vigentes (abiertos o justificados que aún no se cierran), más recientes primero. */
export async function listarIncidentesVigentes(): Promise<Incidente[]> {
  const p = getMySqlPool();
  if (!p) return [];
  await asegurarTabla(p);
  try {
    const [rows]: any = await p.execute(
      `${SELECT_INCIDENTE} WHERE estado IN ('ABIERTO','JUSTIFICADO')
       ORDER BY (tipo = 'PERDIDA_CITA') DESC, (estado = 'ABIERTO') DESC, abierto_en ASC LIMIT 300`
    );
    return (rows || []).map(mapIncidente);
  } catch (err: any) {
    console.warn('[Incidentes] Error listando:', err.code || err.message);
    return [];
  }
}

/**
 * Registra la justificación de un incidente (por ID) o de todos los incidentes vigentes de un viaje.
 * Devuelve cuántos incidentes quedaron justificados.
 */
export async function justificarIncidente(params: {
  id?: number;
  nroViaje?: string;
  texto: string;
  usuario: string;
}): Promise<number> {
  const p = getMySqlPool();
  if (!p) throw new Error('Base de datos no disponible.');
  await asegurarTabla(p);
  const texto = params.texto.trim().slice(0, 1000);
  if (!texto) throw new Error('Escribe la justificación.');
  const filtro = params.id ? 'id = ?' : 'nro_viaje = ?';
  const valor = params.id ? params.id : String(params.nroViaje || '').trim();
  const [res]: any = await p.execute(
    `UPDATE incidentes_viaje
     SET estado = 'JUSTIFICADO', justificacion = ?, justificado_por = ?, justificado_en = CURRENT_TIMESTAMP
     WHERE ${filtro} AND estado = 'ABIERTO'`,
    [texto, params.usuario, valor]
  );
  return Number(res?.affectedRows || 0);
}

function lineaIncidente(i: {
  cliente?: string;
  placa: string;
  nroViaje: string;
  destino: string;
  etaTexto: string;
  conductor: string;
  telefono: string;
  citaProgramada: string | null;
  etaEstimada: string | null;
  retrasoMin: number | null;
  minutos?: number;
}) {
  let tiempos = '';
  if (i.citaProgramada && i.etaEstimada && i.retrasoMin !== null) {
    tiempos =
      ` Cita: ${i.citaProgramada}. ETA: ${i.etaEstimada}.` +
      (i.retrasoMin > 0 ? ` Retraso: *${formatoDuracion(i.retrasoMin)}*.` : ` Margen: ${formatoDuracion(-i.retrasoMin)}.`);
  } else if (i.etaTexto) {
    tiempos = ` ${i.etaTexto.replace(/\s+/g, ' ').trim()}.`;
  }
  const desde = i.minutos !== undefined && i.minutos > 0 ? ` Detectado hace ${formatoDuracion(i.minutos)}.` : '';
  const contacto = i.conductor ? ` Conductor: ${i.conductor}${i.telefono ? ` (${i.telefono})` : ''}.` : '';
  const cliente = i.cliente ? ` (${i.cliente})` : '';
  return `• \`${i.placa}\` viaje \`${i.nroViaje}\`${cliente} hacia ${i.destino || 'destino sin nombre'}.${tiempos}${desde}${contacto}`;
}

function seccion(titulo: string, lineas: string[]): string {
  if (lineas.length === 0) return '';
  const visibles = lineas.slice(0, MAX_LINEAS_POR_SECCION);
  const resto = lineas.length - visibles.length;
  return `*${titulo} (${lineas.length}):*\n${visibles.join('\n')}${resto > 0 ? `\n…y ${resto} más en la Bandeja.` : ''}\n\n`;
}

/**
 * Procesa los viajes del ciclo del cron: abre, recuerda y cierra incidentes de cita.
 * @param viajesCrudos  resumen de viajes de ControlT
 * @param completo      true si se descargaron todas las páginas (solo así se cierran incidentes de viajes ausentes)
 * @param notificar     false si las alertas están en pausa (los incidentes se registran igual)
 */
export async function procesarIncidentesCita(
  viajesCrudos: any[],
  completo: boolean,
  notificar: boolean
): Promise<{ abiertos: number; nuevos: number; recordatorios: number; cerrados: number }> {
  const resumen = { abiertos: 0, nuevos: 0, recordatorios: 0, cerrados: 0 };
  const p = getMySqlPool();
  if (!p || viajesCrudos.length === 0) return resumen;
  await asegurarTabla(p);

  const [filas]: any = await p.execute(`${SELECT_INCIDENTE} WHERE estado IN ('ABIERTO','JUSTIFICADO')`);
  const vigentes: any[] = filas || [];
  const vigentePor = (tipo: TipoIncidente, viaje: string) => vigentes.find((v) => v.tipo === tipo && v.nro_viaje === viaje);

  const cerrar = async (inc: any, motivo: string) => {
    await p.execute(
      `UPDATE incidentes_viaje SET estado = 'CERRADO', cerrado_en = CURRENT_TIMESTAMP, motivo_cierre = ? WHERE id = ? AND estado <> 'CERRADO'`,
      [motivo.slice(0, 255), inc.id]
    );
    resumen.cerrados++;
  };

  // Avisos agrupados por destinatario (despachador o cliente)
  type Grupo = { destino: DestinoAlerta; perdidas: string[]; riesgos: string[]; recordatorios: string[]; ids: number[] };
  const grupos = new Map<string, Grupo>();
  const cacheDestinos = new Map<string, DestinoAlerta>();
  const grupo = async (d: { idMonitoreo: string | null; cliente: string }) => {
    const destino = await destinoDeViaje(d.idMonitoreo, d.cliente, cacheDestinos);
    if (!grupos.has(destino.clave)) grupos.set(destino.clave, { destino, perdidas: [], riesgos: [], recordatorios: [], ids: [] });
    return grupos.get(destino.clave)!;
  };

  const viajesVistos = new Set<string>();

  for (const r of viajesCrudos) {
    const d = datosViaje(r);
    if (!d.nroViaje) continue;
    viajesVistos.add(d.nroViaje);
    const enTransito = normalizarTexto(r.state_travel) === 'EN TRANSITO';
    const semaforo = semaforoDesdeControlT(r);
    // Solo aplica a la cita de DESCARGUE (siguiente punto = destino). Sin fechas legibles se usa el semáforo.
    const citaDestino = d.cita && d.cita.punto === 'DESTINO' ? d.cita : null;
    const citaOrigen = d.cita && d.cita.punto === 'ORIGEN';
    const perdio = !citaOrigen && (citaDestino ? citaDestino.retrasoMin > 0 : semaforo === 'TARDE');
    const enRiesgo =
      !citaOrigen && !perdio && (semaforo === 'TOLERANCIA' || (citaDestino !== null && citaDestino.retrasoMin > -MARGEN_RIESGO_MIN));
    const valores = [d.etaTexto, d.citaProgramada, d.etaEstimada, d.retrasoMin];
    const perdida = vigentePor('PERDIDA_CITA', d.nroViaje);
    const riesgo = vigentePor('RIESGO_CITA', d.nroViaje);

    if (enTransito && perdio) {
      if (riesgo) await cerrar(riesgo, 'Pasó a pérdida de cita');
      if (!perdida) {
        const [ins]: any = await p.execute(
          `INSERT INTO incidentes_viaje (tipo, id_monitoreo, nro_viaje, placa, cliente, conductor, telefono, destino, eta_texto, cita_programada, eta_estimada, retraso_min)
           VALUES ('PERDIDA_CITA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [d.idMonitoreo, d.nroViaje, d.placa, d.cliente, d.conductor, d.telefono, d.destino, d.etaTexto, d.citaProgramada, d.etaEstimada, d.retrasoMin]
        );
        resumen.nuevos++;
        const g = await grupo(d);
        g.perdidas.push(lineaIncidente(d));
        g.ids.push(Number(ins.insertId));
      } else {
        // Mantiene la ETA y el retraso al día en cada ciclo
        await p.execute(`UPDATE incidentes_viaje SET eta_texto = ?, cita_programada = ?, eta_estimada = ?, retraso_min = ? WHERE id = ?`, [...valores, perdida.id]);
      }
      if (perdida && perdida.estado === 'ABIERTO' && Number(perdida.toca_recordar) === 1) {
        // Recuerda hasta que alguien justifique
        resumen.recordatorios++;
        const g = await grupo(d);
        g.recordatorios.push(lineaIncidente({ ...d, minutos: Number(perdida.minutos) }));
        g.ids.push(Number(perdida.id));
      }
      continue;
    }

    if (enTransito && enRiesgo) {
      if (perdida) await cerrar(perdida, 'Recuperó tiempo: la ETA quedó antes de la cita');
      if (riesgo) {
        await p.execute(`UPDATE incidentes_viaje SET eta_texto = ?, cita_programada = ?, eta_estimada = ?, retraso_min = ? WHERE id = ?`, [...valores, riesgo.id]);
      } else {
        const [ins]: any = await p.execute(
          `INSERT INTO incidentes_viaje (tipo, id_monitoreo, nro_viaje, placa, cliente, conductor, telefono, destino, eta_texto, cita_programada, eta_estimada, retraso_min)
           VALUES ('RIESGO_CITA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [d.idMonitoreo, d.nroViaje, d.placa, d.cliente, d.conductor, d.telefono, d.destino, d.etaTexto, d.citaProgramada, d.etaEstimada, d.retrasoMin]
        );
        resumen.nuevos++;
        const g = await grupo(d);
        g.riesgos.push(lineaIncidente(d));
        g.ids.push(Number(ins.insertId));
      }
      continue;
    }

    // Ya no está en riesgo: se cierran los incidentes vigentes del viaje
    const motivo = !enTransito
      ? `El viaje pasó a estado «${r.state_travel || 'desconocido'}»`
      : citaOrigen
      ? 'El siguiente punto es el origen (cita de cargue)'
      : citaDestino
      ? `Recuperó la cita: ETA ${citaDestino.etaTexto} antes de ${citaDestino.programadaTexto}`
      : `Recuperó la cita (semáforo ${semaforo === 'A_TIEMPO' ? 'en verde' : 'sin cálculo'})`;
    if (perdida) await cerrar(perdida, motivo);
    if (riesgo) await cerrar(riesgo, motivo);
  }

  // Viajes que ya no reporta ControlT (solo si la descarga fue completa)
  if (completo) {
    for (const v of vigentes) {
      if (!viajesVistos.has(v.nro_viaje)) await cerrar(v, 'El viaje ya no aparece activo en ControlT');
    }
  }

  // Envío agrupado por destinatario
  if (notificar) {
    for (const g of Array.from(grupos.values())) {
      const cuerpo =
        seccion('Perdieron la cita de descargue', g.perdidas) +
        seccion(`En riesgo: llegan con menos de ${MARGEN_RIESGO_MIN} min de margen`, g.riesgos) +
        seccion(`Siguen sin justificación (recordatorio cada ${RECORDATORIO_MINUTOS} min)`, g.recordatorios);
      if (!cuerpo) continue;
      const titulo =
        g.destino.tipo === 'DESPACHADOR'
          ? `viajes de ${g.destino.despachador}`
          : g.destino.cliente || 'Cliente sin nombre';
      const texto =
        `⏰ *Citas de descargue — ${titulo}*\n\n` +
        cuerpo +
        `Para registrar la justificación escribe \`/justificar <viaje> <motivo>\` o hazlo desde la Bandeja.`;
      const textoDespachador =
        `⏰ *Citas de descargue — tus viajes (${g.destino.despachador})*\n\n` +
        cuerpo +
        `Informa el motivo a tu coordinador para que quede justificado.`;
      const r = await enviarADestino(
        g.destino,
        texto,
        [[{ text: '🌐 Abrir Bandeja', url: (process.env.NEXT_PUBLIC_APP_URL || 'https://auto-trafico-ct.vercel.app').replace(/\/+$/, '') }]],
        textoDespachador
      );
      if (r.enviados > 0 && g.ids.length) {
        await p.query(
          `UPDATE incidentes_viaje SET ultimo_aviso = CURRENT_TIMESTAMP, avisos = avisos + 1 WHERE id IN (${g.ids.map(() => '?').join(',')})`,
          g.ids
        );
      }
    }
  }

  const [[cuenta]]: any = await p.query(`SELECT COUNT(*) AS n FROM incidentes_viaje WHERE estado IN ('ABIERTO','JUSTIFICADO')`);
  resumen.abiertos = Number(cuenta?.n || 0);
  return resumen;
}
