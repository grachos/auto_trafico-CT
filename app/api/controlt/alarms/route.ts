import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { obtenerAlarmasPendientes, obtenerHistorial } from '@/lib/fleet-repository';

export const dynamic = 'force-dynamic';

/**
 * Alarmas pendientes en vivo desde ControlT + historial real (auditoría MySQL).
 * Sin conexión con ControlT se devuelve la lista vacía con live=false (nunca datos de ejemplo).
 */
export async function GET(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const prioridad = searchParams.get('prioridad') || 'TODAS';

  try {
    const [pendientes, historial] = await Promise.all([obtenerAlarmasPendientes(prioridad), obtenerHistorial(30)]);
    return NextResponse.json({
      success: true,
      live: pendientes.disponible,
      alarmas: pendientes.alarmas,
      historial,
      ...(pendientes.disponible ? {} : { aviso: 'Sin conexión con ControlT: no es posible listar alarmas pendientes.' }),
    });
  } catch (err: any) {
    console.error('[alarms] Error obteniendo alarmas:', err);
    return NextResponse.json({ success: false, error: 'No se pudo obtener las alarmas.' }, { status: 500 });
  }
}
