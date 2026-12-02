/**
 * Enrutamiento de alertas al responsable del viaje.
 *  1. Coordinadores asignados al cliente del viaje (Telegram vinculado).
 *  2. Además, el chat de supervisión global si está configurado (configuración o TELEGRAM_ALERTS_CHAT_ID).
 *  3. Si el cliente no tiene coordinadores con Telegram, se envía a todos (para no perder la alerta).
 */
import { telegramService } from './telegram-service';
import { getConfiguracion, obtenerChatsCoordinadores } from './db';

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

  const global = (await getConfiguracion('telegram_chat_id_alertas', '')) || process.env.TELEGRAM_ALERTS_CHAT_ID || '';
  if (global) chats.add(String(global).trim());

  let enviados = 0;
  for (const chat of Array.from(chats)) {
    try {
      const res: any = await telegramService.sendMessage(chat, params.texto, params.teclado);
      if (res && res.ok) enviados++;
    } catch (err: any) {
      console.warn(`[Notificaciones] Error enviando a ${chat}:`, err.message);
    }
  }
  return { enviados, destino: 'COORDINADORES' };
}
