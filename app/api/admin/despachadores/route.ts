import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { listarDespachadores, crearCodigoDespachador, desvincularDespachador } from '@/lib/despachadores';
import { normalizarCodigoVinculacion } from '@/lib/db';
import { telegramService } from '@/lib/telegram-service';

export const dynamic = 'force-dynamic';

/** GET: despachadores con viajes activos y si su Telegram recibe alertas. */
export async function GET() {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, despachadores: await listarDespachadores() });
  } catch (err: any) {
    console.error('[despachadores] GET', err.code || err.message);
    return NextResponse.json({ success: false, error: 'No se pudo cargar los despachadores.' }, { status: 500 });
  }
}

/**
 * POST { despachador }: código de un solo uso (24 h) para que el despachador vincule su Telegram.
 * El chat vinculado SOLO recibe alertas de sus viajes: no obtiene acceso a ToCIE ni al asistente.
 */
export async function POST(request: Request) {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  const { despachador } = await request.json().catch(() => ({}));
  if (!despachador || typeof despachador !== 'string') {
    return NextResponse.json({ success: false, error: 'Indica el despachador.' }, { status: 400 });
  }
  const r = await crearCodigoDespachador(despachador);
  if (!r.ok) {
    const status = r.error.startsWith('Límite') ? 429 : r.error.includes('no válido') ? 400 : 500;
    return NextResponse.json({ success: false, error: r.error }, { status });
  }
  const bot = telegramService.isConfigured() ? await telegramService.getBotUsername() : null;
  console.info(`[despachadores] ${auth.user.usuario} generó un código de alertas para ${despachador.toUpperCase()}`);
  return NextResponse.json(
    {
      success: true,
      codigo: r.codigo,
      expiraEnSegundos: r.expiraEnSegundos,
      telegramLink: bot ? `https://t.me/${bot}?start=${normalizarCodigoVinculacion(r.codigo)}` : null,
      comando: `/vincular ${r.codigo}`,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

/** DELETE ?despachador=X: deja de enviar alertas a los chats de ese despachador. */
export async function DELETE(request: Request) {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  const despachador = new URL(request.url).searchParams.get('despachador');
  if (!despachador) return NextResponse.json({ success: false, error: 'Indica el despachador.' }, { status: 400 });
  const n = await desvincularDespachador({ despachador });
  console.info(`[despachadores] ${auth.user.usuario} quitó las alertas de ${despachador.toUpperCase()} (${n} chats)`);
  return NextResponse.json({ success: true, desvinculados: n });
}
