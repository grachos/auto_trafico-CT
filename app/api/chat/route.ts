import { NextResponse } from 'next/server';
import { trafficAgent } from '@/lib/traffic-agent';
import { aiService } from '@/lib/ai-service';
import { controltClient } from '@/lib/controlt-service';
import { registrarAuditoriaDB } from '@/lib/db';
import { requireSession } from '@/lib/auth-guard';

export async function POST(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;
  const usuario = auth.user.usuario;

  try {
    const body = await request.json();
    const { message } = body;

    if (!message || typeof message !== 'string') {
      return NextResponse.json({ success: false, error: 'Mensaje vacío' }, { status: 400 });
    }

    const reply = await trafficAgent.processMessage(message, 'user', usuario);

    // En modo en vivo el agente ya audita cada atención contra ControlT; aquí solo se
    // audita el modo local (sin ControlT) para no duplicar registros.
    if (reply.actionTaken && reply.actionTaken.type === 'ATTEND_BATCH' && !controltClient.isConfigured()) {
      const details = reply.actionTaken.details || [];
      for (const a of details) {
        await registrarAuditoriaDB({
          alarmaId: String(a.id || a.alarmaId),
          nroViaje: a.nroViaje,
          placa: a.placa,
          novedad: a.novedadAplicada || 'En ruta sin novedad alguna',
          comentario: a.comentarioRegistrado || '',
          canalOrigen: 'WEB_APP',
          usuarioOrigen: usuario,
          exitoso: true,
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: reply,
      aiProvider: aiService.getProvider(),
      aiLastError: aiService.lastError,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

