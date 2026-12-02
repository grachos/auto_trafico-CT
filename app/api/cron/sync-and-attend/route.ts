import { NextResponse } from 'next/server';
import { ejecutarCicloMonitoreoInteligente } from '@/lib/monitoring-engine';
import { safeEqual } from '@/lib/auth-guard';

export const dynamic = 'force-dynamic';
// Ciclo completo: viajes, alarmas, GPS de candidatas, atenciones, incidentes y alertas
export const maxDuration = 120;

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  const cronSecret = (process.env.CRON_SECRET || '').trim();

  // CRON_SECRET es OBLIGATORIO: sin él el endpoint queda deshabilitado.
  // Vercel Cron envía automáticamente "Authorization: Bearer <CRON_SECRET>".
  // Para el cron de Hostinger: curl -H "Authorization: Bearer <CRON_SECRET>" <url>
  if (!cronSecret) {
    return NextResponse.json({ success: false, error: 'CRON_SECRET no configurado' }, { status: 503 });
  }
  if (!safeEqual(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const resultado = await ejecutarCicloMonitoreoInteligente();

    return NextResponse.json({
      success: true,
      message: resultado.pilotoAutomaticoActivo
        ? 'Ciclo de sincronización, piloto automático y monitoreo de seguridad completado.'
        : 'Ciclo de sincronización y monitoreo completado (Piloto automático en modo MANUAL).',
      resultado,
    });
  } catch (error: any) {
    console.error('Error en ejecución del cron sync-and-attend:', error);
    return NextResponse.json({ success: false, error: 'Error interno en el ciclo de monitoreo' }, { status: 500 });
  }
}
