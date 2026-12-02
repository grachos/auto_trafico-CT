import { NextResponse } from 'next/server';

// El lote consulta el GPS de cada candidata antes de atenderla
export const maxDuration = 60;
import { requireSession } from '@/lib/auth-guard';
import { atenderAlarmaReal, atenderLoteATiempoReal } from '@/lib/fleet-repository';

/**
 * Atención de alarmas desde el tablero web. Siempre contra la cola REAL de ControlT:
 *  - { alarmaId, comentario? }  → atiende una alarma.
 *  - { mode: 'BATCH_ON_TIME' }  → atiende en lote las llamadas de seguimiento de vehículos a tiempo.
 * La autoría se toma de la sesión validada, nunca del cuerpo de la petición.
 */
export async function POST(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;
  const usuario = auth.user.usuario;

  try {
    const body = await request.json().catch(() => ({}));
    const { mode, alarmaId, comentario } = body || {};

    if (mode === 'BATCH_ON_TIME') {
      const r = await atenderLoteATiempoReal({ usuario, canal: 'WEB_APP', limite: 10 });
      if (!r.disponible) {
        return NextResponse.json(
          { success: false, live: false, error: 'No hay conexión con ControlT en este momento.' },
          { status: 503 }
        );
      }
      const partes = [`Se atendieron ${r.atendidas.length} alarmas.`];
      if (r.duplicadas.length) partes.push(`${r.duplicadas.length} ya estaban siendo atendidas por otro canal.`);
      if (r.fallidas.length) partes.push(`${r.fallidas.length} fueron rechazadas por ControlT.`);
      if (r.omitidas.length) partes.push(`${r.omitidas.length} quedaron para el auxiliar: el GPS indica vehículo detenido o sin reporte reciente.`);
      if (r.candidatas === 0) partes.splice(0, partes.length, 'No hay llamadas de seguimiento que cumplan las condiciones de atención automática.');
      return NextResponse.json({
        success: r.fallidas.length === 0,
        live: true,
        message: partes.join(' '),
        candidatas: r.candidatas,
        atendidas: r.atendidas,
        fallidas: r.fallidas.map((a) => a.id),
        duplicadas: r.duplicadas.map((a) => a.id),
        omitidas: r.omitidas.map((o) => ({ id: o.alarma.id, placa: o.alarma.placa, motivo: o.motivo })),
      });
    }

    if (!alarmaId) {
      return NextResponse.json({ success: false, error: 'Falta el campo obligatorio alarmaId' }, { status: 400 });
    }

    const r = await atenderAlarmaReal({
      alarmaId: String(alarmaId),
      comentario: typeof comentario === 'string' && comentario.trim() ? comentario.trim().slice(0, 500) : undefined,
      usuario,
      canal: 'WEB_APP',
    });

    switch (r.estado) {
      case 'OK':
        return NextResponse.json({ success: true, live: true, message: 'Alarma atendida y cerrada en ControlT', alarma: r.alarma });
      case 'DUPLICADA':
        return NextResponse.json({ success: false, duplicate: true, error: r.mensaje }, { status: 409 });
      case 'NO_ENCONTRADA':
        return NextResponse.json({ success: false, error: r.mensaje }, { status: 404 });
      case 'SIN_CONEXION':
        return NextResponse.json({ success: false, live: false, error: r.mensaje }, { status: 503 });
      default:
        return NextResponse.json({ success: false, live: true, error: r.mensaje, alarma: r.alarma }, { status: 502 });
    }
  } catch (err: any) {
    console.error('[attend] Error atendiendo alarma:', err);
    return NextResponse.json({ success: false, error: 'Error interno atendiendo la alarma.' }, { status: 500 });
  }
}
