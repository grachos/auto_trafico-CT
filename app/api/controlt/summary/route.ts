import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import {
  obtenerViajes,
  obtenerAlarmasPendientes,
  contarAtendidasHoy,
  calcularMetricas,
} from '@/lib/fleet-repository';

export const dynamic = 'force-dynamic';

/**
 * Resumen de flota con datos reales: ControlT en vivo o snapshot MySQL sincronizado.
 * Si no hay ninguna fuente disponible se responde vacío (nunca datos de ejemplo).
 */
export async function GET(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const semaforo = searchParams.get('semaforo') || 'TODOS';

  try {
    const [todos, alarmas, atendidasHoy] = await Promise.all([
      obtenerViajes('TODOS'),
      obtenerAlarmasPendientes('TODAS'),
      contarAtendidasHoy(),
    ]);

    const viajes = semaforo === 'TODOS' ? todos.viajes : todos.viajes.filter((v) => v.semaforoETA === semaforo);

    return NextResponse.json({
      success: true,
      live: todos.fuente === 'CONTROLT',
      fuente: todos.fuente,
      alarmasDisponibles: alarmas.disponible,
      metricas: calcularMetricas(todos.viajes, alarmas.alarmas, atendidasHoy),
      viajes,
    });
  } catch (err: any) {
    console.error('[summary] Error obteniendo resumen:', err);
    return NextResponse.json({ success: false, error: 'No se pudo obtener el resumen de flota.' }, { status: 500 });
  }
}
