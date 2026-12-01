import { NextResponse } from 'next/server';
import { telegramService } from '@/lib/telegram-service';
import { requireSession } from '@/lib/auth-guard';

export async function GET(_request: Request) {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;

  if (!telegramService.isConfigured()) {
    return NextResponse.json({
      success: false,
      error: 'TELEGRAM_BOT_TOKEN no está configurado en las variables de entorno de Vercel.',
    }, { status: 400 });
  }

  // La URL pública se toma de la configuración, nunca del header Host de la petición
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://auto-trafico-ct.vercel.app').replace(/\/+$/, '');
  const webhookUrl = `${appUrl}/api/telegram/webhook`;

  const secret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) {
    return NextResponse.json({
      success: false,
      error: 'TELEGRAM_WEBHOOK_SECRET debe existir en Vercel y tener 16-256 caracteres (solo letras, números, _ y -).',
    }, { status: 400 });
  }

  try {
    const result = await telegramService.setWebhook(webhookUrl, secret);

    return NextResponse.json({
      success: true,
      message: 'Webhook de Telegram configurado exitosamente.',
      webhookUrl,
      telegramResponse: result,
    });
  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err.message,
    }, { status: 500 });
  }
}

