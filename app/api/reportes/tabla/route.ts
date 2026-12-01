import { NextResponse } from 'next/server';
import { getVehiclesForReport, buildHtmlReport } from '@/lib/report-generator';
import { getSessionUser, verificarEnlaceReporte, escapeHtml } from '@/lib/auth-guard';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    // Acceso: sesión web válida O enlace firmado (generado por el bot de Telegram, expira en 24h)
    const user = await getSessionUser();
    if (!user) {
      const firmaValida = verificarEnlaceReporte(
        {
          q: searchParams.get('q') ?? '',
          semaforo: searchParams.get('semaforo') ?? '',
          velocidad: searchParams.get('velocidad') ?? '',
          minAvance: searchParams.get('minAvance') ?? '',
          maxAvance: searchParams.get('maxAvance') ?? '',
        },
        searchParams.get('exp'),
        searchParams.get('sig')
      );
      if (!firmaValida) {
        return new NextResponse(
          '<h1>Acceso no autorizado</h1><p>Inicia sesión en el tablero web o solicita un nuevo enlace desde el bot.</p>',
          { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    }
    // Con enlace firmado solo se usan los parámetros cubiertos por la firma (sin alias)
    const viaFirma = !user;
    const query = viaFirma
      ? searchParams.get('q') || ''
      : searchParams.get('q') || searchParams.get('cliente') || searchParams.get('busqueda') || '';
    const filtro = viaFirma
      ? searchParams.get('semaforo') || 'TODOS'
      : searchParams.get('filtro') || searchParams.get('semaforo') || 'TODOS';
    const velocidad = (searchParams.get('velocidad') || 'TODOS') as 'TODOS' | 'EN_MOVIMIENTO' | 'DETENIDO';
    const minAvance = searchParams.get('minAvance') ? Number(searchParams.get('minAvance')) : undefined;
    const maxAvance = searchParams.get('maxAvance') ? Number(searchParams.get('maxAvance')) : undefined;
    const isDownload = searchParams.get('download') === 'true';

    const vehicles = await getVehiclesForReport(query, filtro, velocidad, minAvance, maxAvance);

    const title = query
      ? `Reporte de Flota: ${query.toUpperCase()}`
      : 'Reporte General de Flota Activa';

    const html = buildHtmlReport(vehicles, title);

    const headers: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    };

    if (isDownload) {
      const cleanName = title.replace(/[^a-zA-Z0-9]/g, '_');
      headers['Content-Disposition'] = `attachment; filename="${cleanName}.html"`;
    }

    return new NextResponse(html, {
      status: 200,
      headers,
    });
  } catch (error: any) {
    console.error('Error generando reporte:', error);
    return new NextResponse(`<h1>Error generando reporte</h1><p>${escapeHtml('Intenta nuevamente en unos minutos.')}</p>`, {
      status: 500,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}

