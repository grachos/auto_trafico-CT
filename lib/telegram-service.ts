import { cleanAndFormatAIText } from './format-utils';

function splitTelegramChunks(text: string, maxLen: number = 3800): string[] {
  if (text.length <= maxLen) return [text];

  const chunks: string[] = [];
  const cards = text.split('\n\n');
  let currentChunk = '';

  for (const card of cards) {
    if ((currentChunk + '\n\n' + card).length > maxLen) {
      if (currentChunk) chunks.push(currentChunk.trim());
      currentChunk = card;
    } else {
      currentChunk = currentChunk ? currentChunk + '\n\n' + card : card;
    }
  }

  if (currentChunk) chunks.push(currentChunk.trim());
  return chunks;
}

export class TelegramService {
  private botToken: string;

  constructor() {
    this.botToken = process.env.TELEGRAM_BOT_TOKEN || '';
  }

  public isConfigured(): boolean {
    return Boolean(this.botToken);
  }

  private botUsernameCache: string | null = null;

  /** Nombre de usuario del bot (para enlaces t.me). Usa TELEGRAM_BOT_USERNAME o consulta getMe. */
  public async getBotUsername(): Promise<string | null> {
    const fromEnv = (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
    if (fromEnv) return fromEnv;
    if (this.botUsernameCache) return this.botUsernameCache;
    if (!this.botToken) return null;
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/getMe`);
      const json = await res.json();
      this.botUsernameCache = json?.result?.username || null;
      return this.botUsernameCache;
    } catch {
      return null;
    }
  }

  /** Borra un mensaje del chat (p. ej. si el usuario envió su contraseña por error). */
  public async deleteMessage(chatId: number | string, messageId: number): Promise<boolean> {
    if (!this.botToken || !messageId) return false;
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/deleteMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
      });
      const json = await res.json();
      return Boolean(json?.ok);
    } catch {
      return false;
    }
  }

  /**
   * Envía un mensaje de texto formateado con Markdown/HTML y teclado opcional
   */
  public async sendMessage(
    chatId: number | string,
    text: string,
    inlineKeyboard?: Array<Array<{ text: string; callback_data?: string; url?: string }>>
  ) {
    if (!this.botToken) {
      console.warn('TELEGRAM_BOT_TOKEN no configurado en variables de entorno.');
      return { success: false, reason: 'Token no configurado' };
    }

    const cleanText = cleanAndFormatAIText(text);
    const chunks = splitTelegramChunks(cleanText);

    let lastResult: any = { success: true };

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const isLast = i === chunks.length - 1;

      const payload: any = {
        chat_id: chatId,
        text: chunk,
        parse_mode: 'Markdown',
      };

      if (isLast && inlineKeyboard && inlineKeyboard.length > 0) {
        // Sanitizar botones para asegurar compatibilidad estricta con Telegram Bot API (solo http, https, tg)
        const safeKeyboard = inlineKeyboard
          .map((row) =>
            row
              .map((btn) => {
                if (btn.url && btn.url.startsWith('tel:')) {
                  const num = btn.url.replace(/[^0-9]/g, '');
                  return {
                    text: btn.text.replace('📞 Llamar:', '💬 WhatsApp:'),
                    url: `https://wa.me/57${num}`,
                  };
                }
                return btn;
              })
              .filter((btn) => {
                if (btn.url) {
                  return (
                    btn.url.startsWith('http://') ||
                    btn.url.startsWith('https://') ||
                    btn.url.startsWith('tg://')
                  );
                }
                return Boolean(btn.callback_data);
              })
          )
          .filter((row) => row.length > 0);

        if (safeKeyboard.length > 0) {
          payload.reply_markup = {
            inline_keyboard: safeKeyboard,
          };
        }
      }

      try {
        const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        let data = await res.json();

        // Si falla por caracteres especiales de Markdown, reintentar texto plano limpio
        if (!data.ok) {
          const fallbackRes = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...payload,
              parse_mode: undefined,
            }),
          });
          data = await fallbackRes.json();
        }

        lastResult = data;
      } catch (err: any) {
        console.error('Error enviando mensaje a Telegram:', err);
        return { success: false, error: err.message };
      }
    }

    return lastResult;
  }

  /**
   * Envía un archivo (HTML, PDF, etc.) como documento descargable a Telegram
   */
  public async sendDocument(
    chatId: number | string,
    fileContent: string,
    fileName: string,
    caption?: string
  ) {
    if (!this.botToken) return { success: false, reason: 'Token no configurado' };

    try {
      const formData = new FormData();
      formData.append('chat_id', String(chatId));
      const blob = new Blob([fileContent], { type: 'text/html;charset=utf-8' });
      formData.append('document', blob, fileName);
      if (caption) formData.append('caption', caption);

      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendDocument`, {
        method: 'POST',
        body: formData,
      });

      return await res.json();
    } catch (err: any) {
      console.error('Error enviando documento a Telegram:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Configura la URL del webhook en los servidores de Telegram
   */
  public async setWebhook(url: string, secretToken?: string) {
    if (!this.botToken) return { success: false, reason: 'Token no configurado' };

    const payload: any = { url };
    if (secretToken) payload.secret_token = secretToken;

    const res = await fetch(`https://api.telegram.org/bot${this.botToken}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    return await res.json();
  }

  /**
   * Envía una alerta crítica a todos los operadores y supervisores activos en Telegram
   */
  public async broadcastAlert(text: string, inlineKeyboard?: any[]): Promise<{ sent: number; total: number; targets: string[] }> {
    if (!this.botToken) {
      console.warn('TELEGRAM_BOT_TOKEN no configurado.');
      return { sent: 0, total: 0, targets: [] };
    }

    const chatIds = new Set<string>();

    try {
      const { getMySqlPool } = await import('./db');
      const pool = getMySqlPool();
      if (pool) {
        // 1. Usuarios en telegram_usuarios_autorizados
        try {
          const [rows1]: any = await pool.execute(
            'SELECT chat_id FROM telegram_usuarios_autorizados WHERE notificaciones_activas = 1'
          );
          if (Array.isArray(rows1)) {
            rows1.forEach((r: any) => {
              if (r.chat_id) chatIds.add(String(r.chat_id).trim());
            });
          }
        } catch (e) {}

        // 2. Sesiones activas de Telegram (identificador_canal almacena el chat_id)
        try {
          const [rows2]: any = await pool.execute(
            "SELECT identificador_canal FROM usuarios_controlt_sesiones WHERE canal = 'TELEGRAM' AND activo = 1"
          );
          if (Array.isArray(rows2)) {
            rows2.forEach((r: any) => {
              if (r.identificador_canal) chatIds.add(String(r.identificador_canal).trim());
            });
          }
        } catch (e) {}

        // 3. Chat ID global configurado en configuracion_sistema
        try {
          const [rows3]: any = await pool.execute(
            "SELECT valor FROM configuracion_sistema WHERE clave = 'telegram_chat_id_alertas' AND valor IS NOT NULL AND valor != ''"
          );
          if (Array.isArray(rows3) && rows3.length > 0 && rows3[0].valor) {
            chatIds.add(String(rows3[0].valor).trim());
          }
        } catch (e) {}
      }
    } catch (e) {}

    // 4. Si hay un chat_id configurado explícitamente en variables de entorno
    if (process.env.TELEGRAM_ALERTS_CHAT_ID) {
      chatIds.add(process.env.TELEGRAM_ALERTS_CHAT_ID.trim());
    }

    const targetList = Array.from(chatIds);
    console.log(`[broadcastAlert] Destinatarios encontrados (${targetList.length}):`, targetList);

    let sent = 0;
    for (const chatId of targetList) {
      try {
        const res = await this.sendMessage(chatId, text, inlineKeyboard);
        if (res && res.ok) {
          sent++;
        }
      } catch (err: any) {
        console.warn(`Error enviando alerta crítica a Telegram ${chatId}:`, err.message);
      }
    }

    return { sent, total: chatIds.size, targets: targetList };
  }
}

export const telegramService = new TelegramService();

