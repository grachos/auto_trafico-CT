/**
 * DESPACHADOR DE CADA VIAJE
 *
 * ControlT informa quién despacha cada viaje en GET /Alarms/DetailsAlarm/{idMonitoringOrder}
 * (campo `username`, un login como «JGAMEZ»). Como un viaje no cambia de despachador:
 *  - se consulta SOLO para viajes que aún no lo tienen guardado (máximo MAX_CONSULTAS_POR_CICLO por ciclo);
 *  - se guarda en `viajes_despachador`.
 * Los despachadores NO son usuarios de ToCIE: solo reciben alertas. Un administrador genera en
 * Administración un código de un solo uso (24 h) para el despachador; al enviarlo al bot, ese chat
 * queda en `despachadores_telegram` y recibe únicamente las alertas de sus viajes (sin sesión ni comandos).
 */
import type { Pool } from 'mysql2/promise';
import { getMySqlPool, crearCodigoVinculacion, PREFIJO_DESPACHADOR } from './db';
import { controltClient } from './controlt-service';

const MAX_CONSULTAS_POR_CICLO = 40;
const CONCURRENCIA = 5;
const REINTENTO_SIN_DESPACHADOR_HORAS = 6;

let tablasListas = false;
async function asegurarTablas(p: Pool): Promise<void> {
  if (tablasListas) return;
  const ddl = [
    `CREATE TABLE IF NOT EXISTS viajes_despachador (
       id_monitoreo VARCHAR(30) NOT NULL PRIMARY KEY,
       nro_viaje VARCHAR(20) NULL,
       despachador VARCHAR(60) NULL,
       consultado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       INDEX idx_vd_despachador (despachador)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS despachadores_telegram (
       despachador VARCHAR(60) NOT NULL,
       chat_id VARCHAR(40) NOT NULL,
       nombre_chat VARCHAR(150) NULL,
       creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (despachador, chat_id),
       INDEX idx_dt_chat (chat_id)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];
  for (const sql of ddl) {
    try {
      await p.execute(sql);
    } catch (err: any) {
      console.warn('[Despachadores] No se pudo ejecutar CREATE TABLE (ejecuta sql/008_despachadores.sql):', err.code || err.message);
    }
  }
  tablasListas = true;
}

export function normalizarDespachador(v: any): string | null {
  const s = String(v ?? '').trim().toUpperCase();
  return s ? s.slice(0, 60) : null;
}

function extraerDespachador(det: any): string | null {
  if (!det || typeof det !== 'object' || det.__httpStatus) return null;
  const candidatos = [det.username, det?.result?.username, Array.isArray(det) ? det[0]?.username : undefined, det?.data?.username];
  for (const c of candidatos) {
    const n = normalizarDespachador(c);
    if (n) return n;
  }
  return null;
}

/**
 * Consulta en ControlT el despachador de los viajes que aún no lo tienen guardado.
 * Los viajes consultados sin despachador se reintentan después de REINTENTO_SIN_DESPACHADOR_HORAS.
 */
export async function sincronizarDespachadores(
  viajesCrudos: any[]
): Promise<{ conocidos: number; consultados: number; nuevos: number; pendientes: number }> {
  const resumen = { conocidos: 0, consultados: 0, nuevos: 0, pendientes: 0 };
  const p = getMySqlPool();
  if (!p || viajesCrudos.length === 0) return resumen;
  await asegurarTablas(p);

  const viajes = viajesCrudos
    .filter((v) => v?.id_monitoring_order !== undefined && v?.id_monitoring_order !== null)
    .map((v) => ({ id: String(v.id_monitoring_order).slice(0, 30), nro: String(v.trip_number ?? '').slice(0, 20) }));
  if (viajes.length === 0) return resumen;

  const existentes = new Map<string, { despachador: string | null; reintentar: boolean }>();
  for (let i = 0; i < viajes.length; i += 300) {
    const lote = viajes.slice(i, i + 300).map((v) => v.id);
    const [rows]: any = await p.query(
      `SELECT id_monitoreo, despachador,
              (consultado < (CURRENT_TIMESTAMP - INTERVAL ${REINTENTO_SIN_DESPACHADOR_HORAS} HOUR)) AS reintentar
       FROM viajes_despachador WHERE id_monitoreo IN (${lote.map(() => '?').join(',')})`,
      lote
    );
    for (const r of rows || []) existentes.set(String(r.id_monitoreo), { despachador: r.despachador, reintentar: Number(r.reintentar) === 1 });
  }

  const porConsultar = viajes.filter((v) => {
    const e = existentes.get(v.id);
    if (!e) return true;
    if (e.despachador) return false;
    return e.reintentar;
  });
  resumen.conocidos = viajes.length - porConsultar.length;
  const lote = porConsultar.slice(0, MAX_CONSULTAS_POR_CICLO);
  resumen.pendientes = porConsultar.length - lote.length;

  for (let i = 0; i < lote.length; i += CONCURRENCIA) {
    await Promise.all(
      lote.slice(i, i + CONCURRENCIA).map(async (v) => {
        const det = await controltClient.getAlarmDetails(v.id).catch(() => null);
        if (det === null) return; // sin conexión: se reintenta en el siguiente ciclo
        const despachador = extraerDespachador(det);
        resumen.consultados++;
        if (despachador) resumen.nuevos++;
        await p.execute(
          `INSERT INTO viajes_despachador (id_monitoreo, nro_viaje, despachador, consultado)
           VALUES (?, ?, ?, CURRENT_TIMESTAMP)
           ON DUPLICATE KEY UPDATE nro_viaje = VALUES(nro_viaje), despachador = VALUES(despachador), consultado = CURRENT_TIMESTAMP`,
          [v.id, v.nro, despachador]
        );
      })
    );
  }

  // Limpieza de viajes antiguos
  try {
    await p.execute(`DELETE FROM viajes_despachador WHERE consultado < (CURRENT_TIMESTAMP - INTERVAL 60 DAY)`);
  } catch {}
  return resumen;
}

/** Despachador guardado para cada ID de monitoreo. */
export async function despachadoresDeViajes(ids: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  const p = getMySqlPool();
  const limpios = Array.from(new Set(ids.filter(Boolean).map((i) => String(i).slice(0, 30))));
  if (!p || limpios.length === 0) return mapa;
  await asegurarTablas(p);
  try {
    for (let i = 0; i < limpios.length; i += 300) {
      const lote = limpios.slice(i, i + 300);
      const [rows]: any = await p.query(
        `SELECT id_monitoreo, despachador FROM viajes_despachador
         WHERE despachador IS NOT NULL AND id_monitoreo IN (${lote.map(() => '?').join(',')})`,
        lote
      );
      for (const r of rows || []) mapa.set(String(r.id_monitoreo), String(r.despachador));
    }
  } catch (err: any) {
    console.warn('[Despachadores] Error leyendo despachadores:', err.code || err.message);
  }
  return mapa;
}

/** Chats de Telegram que reciben las alertas del despachador (solo notificaciones). */
export async function chatsDeDespachador(despachador: string): Promise<string[]> {
  const p = getMySqlPool();
  const d = normalizarDespachador(despachador);
  if (!p || !d) return [];
  await asegurarTablas(p);
  try {
    const [rows]: any = await p.execute(`SELECT chat_id FROM despachadores_telegram WHERE despachador = ?`, [d]);
    return (rows || []).map((r: any) => String(r.chat_id)).filter(Boolean);
  } catch {
    return [];
  }
}

export interface DespachadorResumen {
  despachador: string;
  viajesActivos: number;
  chats: number;
  vinculadoEn: string | null;
}

/** Despachadores con viajes vigentes o con Telegram vinculado (panel de Administración). */
export async function listarDespachadores(): Promise<DespachadorResumen[]> {
  const p = getMySqlPool();
  if (!p) return [];
  await asegurarTablas(p);
  const [rows]: any = await p.query(
    `SELECT x.despachador, SUM(x.viajes) AS viajes, SUM(x.chats) AS chats, MAX(x.vinculado) AS vinculado
     FROM (
       SELECT d.despachador, COUNT(*) AS viajes, 0 AS chats, NULL AS vinculado
       FROM viajes_despachador d
       JOIN viajes v ON v.id = d.id_monitoreo COLLATE utf8mb4_general_ci AND v.actualizado_en >= (CURRENT_TIMESTAMP - INTERVAL 30 MINUTE)
       WHERE d.despachador IS NOT NULL
       GROUP BY d.despachador
       UNION ALL
       SELECT despachador, 0, COUNT(*), MAX(creado) FROM despachadores_telegram GROUP BY despachador
     ) x
     GROUP BY x.despachador
     ORDER BY viajes DESC, x.despachador`
  );
  return (rows || []).map((r: any) => ({
    despachador: String(r.despachador),
    viajesActivos: Number(r.viajes || 0),
    chats: Number(r.chats || 0),
    vinculadoEn: r.vinculado ? new Date(r.vinculado).toISOString() : null,
  }));
}

/** Código de un solo uso (24 h) para que el despachador vincule su Telegram. */
export async function crearCodigoDespachador(despachador: string) {
  const d = normalizarDespachador(despachador);
  if (!d || !/^[A-Z0-9._-]+$/.test(d)) return { ok: false as const, error: 'Despachador no válido.' };
  return crearCodigoVinculacion(PREFIJO_DESPACHADOR + d, d, { tipo: 'DESPACHADOR', ttlMinutos: 24 * 60 });
}

/** Login del despachador a partir del dueño de un código canjeado («despachador:jgamez» → JGAMEZ). */
export function despachadorDeCodigo(usuarioCodigo: string): string | null {
  const u = String(usuarioCodigo || '');
  return u.startsWith(PREFIJO_DESPACHADOR) ? normalizarDespachador(u.slice(PREFIJO_DESPACHADOR.length)) : null;
}

export async function vincularChatDespachador(despachador: string, chatId: string, nombreChat?: string): Promise<boolean> {
  const p = getMySqlPool();
  const d = normalizarDespachador(despachador);
  if (!p || !d || !chatId) return false;
  await asegurarTablas(p);
  await p.execute(
    `INSERT INTO despachadores_telegram (despachador, chat_id, nombre_chat) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE nombre_chat = VALUES(nombre_chat)`,
    [d, String(chatId).slice(0, 40), nombreChat ? String(nombreChat).slice(0, 150) : null]
  );
  return true;
}

/** Despachadores que recibe un chat (para /salir desde Telegram). */
export async function despachadoresDeChat(chatId: string): Promise<string[]> {
  const p = getMySqlPool();
  if (!p || !chatId) return [];
  await asegurarTablas(p);
  try {
    const [rows]: any = await p.execute(`SELECT despachador FROM despachadores_telegram WHERE chat_id = ?`, [String(chatId)]);
    return (rows || []).map((r: any) => String(r.despachador));
  } catch {
    return [];
  }
}

/** Quita las alertas de despachador: de un chat concreto, o todos los chats del despachador. */
export async function desvincularDespachador(opts: { despachador?: string; chatId?: string }): Promise<number> {
  const p = getMySqlPool();
  if (!p) return 0;
  await asegurarTablas(p);
  const d = opts.despachador ? normalizarDespachador(opts.despachador) : null;
  if (d && opts.chatId) {
    const [r]: any = await p.execute(`DELETE FROM despachadores_telegram WHERE despachador = ? AND chat_id = ?`, [d, String(opts.chatId)]);
    return r.affectedRows || 0;
  }
  if (d) {
    const [r]: any = await p.execute(`DELETE FROM despachadores_telegram WHERE despachador = ?`, [d]);
    return r.affectedRows || 0;
  }
  if (opts.chatId) {
    const [r]: any = await p.execute(`DELETE FROM despachadores_telegram WHERE chat_id = ?`, [String(opts.chatId)]);
    return r.affectedRows || 0;
  }
  return 0;
}
