import { NextResponse } from 'next/server';
import { dataStore } from '@/lib/data-store';
import { controltClient, isAttendSuccess, isDuplicateAttend } from '@/lib/controlt-service';
import { registrarAuditoriaDB } from '@/lib/db';
import { requireSession } from '@/lib/auth-guard';

export async function POST(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;

  try {
    const body = await request.json();
    const { mode, alarmaId, novedad, comentario } = body;
    // La autoría se toma de la sesión validada, nunca del cuerpo de la petición
    const atendidaPor = auth.user.usuario;

    if (mode === 'BATCH_ON_TIME') {
      const res = dataStore.atenderLoteATiempo(atendidaPor);
      const fallidas: string[] = [];
      const duplicadas: string[] = [];

      // Si está configurada la API en vivo, enviar cada una a ControlT
      if (controltClient.isConfigured()) {
        for (const a of res.atendidas) {
          try {
            const r = await controltClient.attendAlarm({
              idMonitoringOrdersAlarm: a.id,
              numberTrip: a.nroViaje,
              licensePlate: a.placa,
              noveltySelected: 1, // ID estándar para "En ruta sin novedad alguna"
              codeNoveltySelected: 'EN_RUTA',
              comment: a.comentarioRegistrado || 'En ruta sin novedad alguna',
            });
            if (isDuplicateAttend(r)) duplicadas.push(a.id);
            else if (!isAttendSuccess(r)) fallidas.push(a.id);
          } catch (e: any) {
            fallidas.push(a.id);
            console.error(`Error enviando atención de alarma ${a.id} a ControlT en vivo:`, e.message);
          }
        }
      }

      return NextResponse.json({
        success: fallidas.length === 0,
        live: controltClient.isConfigured(),
        message: fallidas.length === 0
          ? `Se atendieron ${res.total} alarmas automáticamente.`
          : `Se procesaron ${res.total} alarmas; ${fallidas.length} fueron rechazadas por ControlT.`,
        atendidas: res.atendidas,
        fallidas,
        duplicadas,
      });
    }

    if (!alarmaId || !novedad) {
      return NextResponse.json({ success: false, error: 'Faltan campos obligatorios' }, { status: 400 });
    }

    // 1. Guardar en el store local y auditoría
    const resultado = dataStore.atenderAlarma(alarmaId, novedad, comentario || 'En ruta sin novedad alguna', atendidaPor || 'Operador Web');

    if (!resultado) {
      return NextResponse.json({ success: false, error: 'Alarma no encontrada' }, { status: 404 });
    }

    // 2. Si está configurada la API de ControlT, enviar en VIVO a /Alarms/attend/Save/Novelty
    let controltResponse = null;
    const live = controltClient.isConfigured();
    let exitoso = !live; // en modo local (sin ControlT) la atención queda solo en el store
    if (live) {
      try {
        controltResponse = await controltClient.attendAlarm({
          idMonitoringOrdersAlarm: resultado.id,
          numberTrip: resultado.nroViaje,
          licensePlate: resultado.placa,
          noveltySelected: 1,
          codeNoveltySelected: 'EN_RUTA',
          comment: comentario || resultado.comentarioRegistrado || 'En ruta sin novedad alguna',
          address: resultado.ubicacion || 'En ruta',
        });
        exitoso = isAttendSuccess(controltResponse);
      } catch (err: any) {
        console.error('Error guardando en ControlT en vivo:', err.message);
      }

      if (isDuplicateAttend(controltResponse)) {
        return NextResponse.json(
          { success: false, duplicate: true, error: (controltResponse as any).error },
          { status: 409 }
        );
      }
    }

    // 3. Registrar en base de datos Supabase
    await registrarAuditoriaDB({
      alarmaId: resultado.id,
      nroViaje: resultado.nroViaje,
      placa: resultado.placa,
      novedad: resultado.novedadAplicada || novedad,
      comentario: resultado.comentarioRegistrado || comentario,
      canalOrigen: 'WEB_APP',
      usuarioOrigen: atendidaPor,
      exitoso,
    });

    return NextResponse.json({
      success: exitoso,
      live,
      message: exitoso
        ? 'Alarma atendida y cerrada exitosamente'
        : 'ControlT no confirmó la atención de la alarma. Verifica en la plataforma.',
      alarma: resultado,
      controltResponse,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
