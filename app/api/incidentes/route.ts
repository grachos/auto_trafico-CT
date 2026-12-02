import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { listarIncidentesVigentes } from '@/lib/incidentes';

export const dynamic = 'force-dynamic';

/** GET: incidentes de cita vigentes (pérdida y riesgo), para la Bandeja. */
export async function GET() {
  const auth = await requireSession();
  if (auth.response) return auth.response;
  const incidentes = await listarIncidentesVigentes();
  return NextResponse.json({ success: true, incidentes });
}
