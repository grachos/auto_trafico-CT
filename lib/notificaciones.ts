/**
 * Enrutamiento de alertas al responsable del viaje.
 *  - El DESPACHADOR del viaje (DetailsAlarm.username de ControlT), si vinculó su Telegram.
 *    Recibe SOLO el aviso (sin botones ni comandos): no es usuario de ToCIE.
 *  - Si el despachador no ha vinculado Telegram, se envía a todos los usuarios de ToCIE con Telegram.
 * La justificación se registra en la Bandeja (o con /justificar) por los usuarios de ToCIE.
 * En todos los casos se añade el chat de supervisión global si está configurado.
 */
import { telegramService } from './telegram-service';
import { getConfiguracion } from './db';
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

export interface DestinoAlerta {
  /** Clave para agrupar avisos de un mismo destinatario en un solo mensaje. */
  clave: string;
  tipo: 'DESPACHADOR' | 'CLIENTE';  // CLIENTE = sin despachador vinculado (va a todos)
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
): Promise<{ enviados: number; destino: 'DESPACHADOR' | 'TODOS' }> {
  if (destino.tipo === 'DESPACHADOR' && destino.chats.length) {
    let enviados = 0;
    for (const chat of destino.chats) {
      try {
        const res: any = await telegramService.sendMessage(chat, textoDespachador || texto, tecladoDespachador(teclado));
        if (res && res.ok) enviados++;
      } catch (err: any) {
        console.warn(`[Notificaciones] Error enviando al despachador ${destino.despachador}:`, err.message);
      }
    }
    // Copia completa al chat de supervisión global, si está configurado
    const global = await chatGlobal();
    if (global && !destino.chats.includes(global)) enviados += await enviarAChats(new Set(), texto, teclado);
    return { enviados, destino: 'DESPACHADOR' };
  }
  const r = await telegramService.broadcastAlert(texto, teclado);
  return { enviados: r.sent, destino: 'TODOS' };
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
