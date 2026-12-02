import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { listarDetencionesVigentes, reporteRecurrencia } from '@/lib/detenciones';

export const dynamic = 'force-dynamic';

/**
 * GET: detenciones en zona prohibida y vehículos sin GPS vigentes (Bandeja).
 * GET ?reporte=1&dias=7: reporte de reincidencia (puntos, vehículos y conductores con más detenciones).
 */
export async function GET(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;
  const url = new URL(request.url);
  if (url.searchParams.get('reporte')) {
    const dias = Number(url.searchParams.get('dias') || 7);
    return NextResponse.json({ success: true, reporte: await reporteRecurrencia(isFinite(dias) ? dias : 7) });
  }
  return NextResponse.json({ success: true, detenciones: await listarDetencionesVigentes() });
}
