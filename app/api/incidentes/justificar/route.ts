import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import { justificarIncidente } from '@/lib/incidentes';

/** POST { id, texto }: registra la justificación de un incidente de cita. */
export async function POST(request: Request) {
  const auth = await requireSession();
  if (auth.response) return auth.response;
  try {
    const { id, texto } = await request.json();
    const idNum = Number(id);
    if (!Number.isInteger(idNum) || idNum <= 0 || typeof texto !== 'string' || !texto.trim()) {
      return NextResponse.json({ success: false, error: 'Escribe la justificación.' }, { status: 400 });
    }
    const n = await justificarIncidente({ id: idNum, texto, usuario: auth.user.usuario });
    if (n === 0) {
      return NextResponse.json({ success: false, error: 'El incidente ya estaba justificado o cerrado.' }, { status: 409 });
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[incidentes/justificar]', err);
    return NextResponse.json({ success: false, error: 'No se pudo guardar la justificación.' }, { status: 500 });
  }
}
