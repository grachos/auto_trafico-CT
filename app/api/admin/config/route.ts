import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth-guard';
import {
  getAllConfiguracion,
  setConfiguracion,
  obtenerUltimasAlertasCriticas,
} from '@/lib/db';

async function getUserFromRequest(_request: Request): Promise<{ usuario: string | null; isAdmin: boolean }> {
  // Identidad exclusivamente desde la cookie de sesión validada (sin headers del cliente)
  const user = await getSessionUser();
  if (!user) return { usuario: null, isAdmin: false };
  return { usuario: user.usuario, isAdmin: user.rol === 'ADMIN' };
}

export async function GET(request: Request) {
  try {
    const { usuario, isAdmin } = await getUserFromRequest(request);
    if (!usuario) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }
    const config = await getAllConfiguracion();
    const ultimasAlertas = await obtenerUltimasAlertasCriticas(15);

    return NextResponse.json({
      success: true,
      config,
      isAdmin,
      usuario,
      ultimasAlertas,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { usuario, isAdmin } = await getUserFromRequest(request);

    if (!isAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: 'Acceso no autorizado: Solo el administrador principal (ggomez@elogia.com.co) puede modificar la configuración del Piloto Automático y alertas.',
        },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { clave, valor, updates } = body;

    const actualizador = usuario as string;

    if (updates && typeof updates === 'object') {
      for (const [k, v] of Object.entries(updates)) {
        await setConfiguracion(k, String(v), actualizador);
      }
    } else if (clave && valor !== undefined) {
      await setConfiguracion(clave, String(valor), actualizador);
    } else {
      return NextResponse.json(
        { success: false, error: 'Se requiere "clave" y "valor" o un objeto "updates"' },
        { status: 400 }
      );
    }

    const updatedConfig = await getAllConfiguracion();

    return NextResponse.json({
      success: true,
      message: 'Configuración actualizada exitosamente en MySQL.',
      config: updatedConfig,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

