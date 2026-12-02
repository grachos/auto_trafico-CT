/**
 * Enrutamiento de alertas al responsable del viaje.
 *  - El DESPACHADOR del viaje (DetailsAlarm.username de ControlT), si vinculó su Telegram.
 *    Recibe SOLO el aviso (sin botones ni comandos): no es usuario de ToCIE.
 *  - Los coordinadores del cliente (usuarios de ToCIE), que pueden justificar y atender.
 *  - Si no hay ni despachador vinculado ni coordinadores, se envía a todos los usuarios con Telegram.
 * En todos los casos se añade el chat de supervisión global si está configurado.
 */
import { telegramService } from './telegram-service';
import { getConfiguracion, obtenerChatsCoordinadores } from './db';
import { chatsDeDespachador, despachadoresDeViajes } from './despachadores';

async function chatGlobal(): Promise<string> {
  return ((await getConfiguracion('telegram_chat_id_alertas', '')) || process.env.TELEGRAM_ALERTS_CHAT_ID || '').trim();
}

/** Para el despachador: solo enlaces externos (WhatsApp, Maps). Sin botones de acción ni enlaces a ToCIE. */
function tecladoDespachador(teclado?: any[]): any[] | undefined {
  if (!Array.isArray(teclado)) return undefined;
  const app = (process.env.NEXT_PUBLIC_APP_URL || 'https://auto-trafico-ct.vercel.app').replace(/\/+$/, '');
  const filas = teclado
    .map((fila) =>
      (Array.isArray(fila) ? fila : []).filter(
        (b: any) => typeof b?.url === 'string' && !b.url.startsWith(app) && !b.url.includes('vercel.app')
      )
    )
    .filter((fila) => fila.length > 0);
  return filas.length ? filas : undefined;
}

async function enviarAChats(chats: Set<string>, texto: string, teclado?: any[]): Promise<number> {
  const global = await chatGlobal();
  if (global) chats.add(global);
  let enviados = 0;
  for (const chat of Array.from(chats)) {
    try {
      const res: any = await telegramService.sendMessage(chat, texto, teclado);
      if (res && res.ok) enviados++;
    } catch (err: any) {
      console.warn(`[Notificaciones] Error enviando a ${chat}:`, err.message);
    }
  }
  return enviados;
}

/** Envío por cliente: coordinadores del cliente o, si no hay, todos. */
export async function notificarResponsables(params: {
  cliente: string;
  texto: string;
  teclado?: any[];
}): Promise<{ enviados: number; destino: 'COORDINADORES' | 'TODOS' }> {
  const chats = new Set(await obtenerChatsCoordinadores(params.cliente));
  if (chats.size === 0) {
    const r = await telegramService.broadcastAlert(params.texto, params.teclado);
    return { enviados: r.sent, destino: 'TODOS' };
  }
  return { enviados: await enviarAChats(chats, params.texto, params.teclado), destino: 'COORDINADORES' };
}

export interface DestinoAlerta {
  /** Clave para agrupar avisos de un mismo destinatario en un solo mensaje. */
  clave: string;
  tipo: 'DESPACHADOR' | 'CLIENTE';
  despachador: string | null;
  cliente: string;
  /** Chats del despachador (solo cuando tipo = DESPACHADOR). */
  chats: string[];
}

/**
 * Decide a quién va la alerta de un viaje. Usa un caché por ciclo para no repetir consultas.
 */
export async function destinoDeViaje(
  idMonitoreo: string | null | undefined,
  cliente: string,
  cache: Map<string, DestinoAlerta> = new Map()
): Promise<DestinoAlerta> {
  const id = idMonitoreo ? String(idMonitoreo) : '';
  const claveCache = `${id}|${cliente}`;
  const enCache = cache.get(claveCache);
  if (enCache) return enCache;

  let destino: DestinoAlerta = { clave: `C:${cliente}`, tipo: 'CLIENTE', despachador: null, cliente, chats: [] };
  if (id) {
    const despachador = (await despachadoresDeViajes([id])).get(id) || null;
    if (despachador) {
      const chats = await chatsDeDespachador(despachador);
      destino = chats.length
        ? { clave: `D:${despachador}`, tipo: 'DESPACHADOR', despachador, cliente, chats }
        : { ...destino, despachador };
    }
  }
  cache.set(claveCache, destino);
  return destino;
}

/**
 * Envía un mensaje al destino calculado por destinoDeViaje.
 * `textoDespachador` es la versión para el despachador (sin instrucciones que requieren acceso a ToCIE).
 */
export async function enviarADestino(
  destino: DestinoAlerta,
  texto: string,
  teclado?: any[],
  textoDespachador?: string
): Promise<{ enviados: number; destino: 'DESPACHADOR' | 'COORDINADORES' | 'TODOS' }> {
  const coordinadores = new Set(await obtenerChatsCoordinadores(destino.cliente));
  const despachador = destino.tipo === 'DESPACHADOR' ? destino.chats.filter((c) => !coordinadores.has(c)) : [];

  if (despachador.length === 0 && coordinadores.size === 0 && destino.tipo !== 'DESPACHADOR') {
    const r = await telegramService.broadcastAlert(texto, teclado);
    return { enviados: r.sent, destino: 'TODOS' };
  }

  let enviados = 0;
  for (const chat of despachador) {
    try {
      const res: any = await telegramService.sendMessage(chat, textoDespachador || texto, tecladoDespachador(teclado));
      if (res && res.ok) enviados++;
    } catch (err: any) {
      console.warn(`[Notificaciones] Error enviando al despachador ${destino.despachador}:`, err.message);
    }
  }
  enviados += await enviarAChats(coordinadores, texto, teclado);
  return { enviados, destino: destino.tipo === 'DESPACHADOR' ? 'DESPACHADOR' : 'COORDINADORES' };
}

/** Atajo: alerta de un solo viaje. */
export async function notificarViaje(params: {
  idMonitoreo: string | null | undefined;
  cliente: string;
  texto: string;
  teclado?: any[];
  textoDespachador?: string;
}) {
  const destino = await destinoDeViaje(params.idMonitoreo, params.cliente);
  return enviarADestino(destino, params.texto, params.teclado, params.textoDespachador);
}
