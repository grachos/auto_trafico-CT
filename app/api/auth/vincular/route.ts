import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { crearCodigoVinculacion, normalizarCodigoVinculacion } from '@/lib/db';
import { telegramService } from '@/lib/telegram-service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/vincular
 * Genera un código de un solo uso (10 min) para vincular Telegram o WhatsApp
 * a la cuenta del usuario con sesión web activa. Reemplaza el "/login usuario clave" por chat.
 */
export async function POST() {
  const auth = await requireSession();
  if (auth.response) return auth.response;

  const result = await crearCodigoVinculacion(auth.user.usuario, auth.user.nombre);
  if (!result.ok) {
    // El detalle técnico solo se muestra a administradores (para diagnóstico)
    const error = auth.user.rol === 'ADMIN' && result.detalle ? `${result.error} [${result.detalle}]` : result.error;
    const status = result.error.startsWith('Límite') ? 429 : 500;
    return NextResponse.json({ success: false, error }, { status });
  }

  const botUsername = telegramService.isConfigured() ? await telegramService.getBotUsername() : null;
  const telegramLink = botUsername
    ? `https://t.me/${botUsername}?start=${normalizarCodigoVinculacion(result.codigo)}`
    : null;

  return NextResponse.json(
    {
      success: true,
      codigo: result.codigo,
      expiraEnSegundos: result.expiraEnSegundos,
      telegramLink,
      botUsername,
      comando: `/vincular ${result.codigo}`,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
