import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/auth-guard';
import {
  listarCoordinadores,
  agregarCoordinador,
  eliminarCoordinador,
  listarClientesActivos,
  listarUsuariosParaAdmin,
} from '@/lib/db';

export const dynamic = 'force-dynamic';

/** GET: coordinadores asignados + clientes con viajes recientes + usuarios activos (para los selectores). */
export async function GET() {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  try {
    const [coordinadores, clientes, usuarios] = await Promise.all([
      listarCoordinadores(),
      listarClientesActivos(),
      listarUsuariosParaAdmin(auth.user.usuario).catch(() => []),
    ]);
    return NextResponse.json({
      success: true,
      coordinadores,
      clientes,
      usuarios: (usuarios as any[])
        .filter((u) => u.estado === 'ACTIVO')
        .map((u) => ({ usuario: u.usuario, nombre: u.nombre || u.usuario })),
    });
  } catch (err: any) {
    console.error('[coordinadores] GET', err);
    return NextResponse.json({ success: false, error: 'No se pudo cargar los coordinadores.' }, { status: 500 });
  }
}

/** POST { cliente, usuario }: asigna un coordinador a un cliente. */
export async function POST(request: Request) {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  try {
    const { cliente, usuario } = await request.json();
    if (!cliente || !usuario || String(cliente).length > 150) {
      return NextResponse.json({ success: false, error: 'Indica el cliente y el usuario.' }, { status: 400 });
    }
    await agregarCoordinador(String(cliente), String(usuario), auth.user.usuario);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[coordinadores] POST', err);
    return NextResponse.json({ success: false, error: 'No se pudo asignar el coordinador.' }, { status: 500 });
  }
}

/** DELETE ?id=: quita una asignación. */
export async function DELETE(request: Request) {
  const auth = await requireSession({ admin: true });
  if (auth.response) return auth.response;
  const id = Number(new URL(request.url).searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ success: false, error: 'Asignación no válida.' }, { status: 400 });
  }
  try {
    await eliminarCoordinador(id);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[coordinadores] DELETE', err);
    return NextResponse.json({ success: false, error: 'No se pudo quitar la asignación.' }, { status: 500 });
  }
}
