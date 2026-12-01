import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth-guard';
import { trafficAgent } from '@/lib/traffic-agent';
import {
  verificarSesionUsuario,
  registrarSesionUsuario,
  cerrarSesionUsuario,
  verificarEstadoUsuario,
  canjearCodigoVinculacion,
} from '@/lib/db';

// Verificación de Webhook para Meta (WhatsApp / Instagram)
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  const VERIFY_TOKEN = (process.env.WEBHOOK_VERIFY_TOKEN || '').trim();

  if (VERIFY_TOKEN && mode === 'subscribe' && safeEqual(token, VERIFY_TOKEN)) {
    return new Response(challenge, { status: 200 });
  }

  return new Response('Forbidden', { status: 403 });
}

// Recepción de mensajes entrantes desde WhatsApp o Instagram
/**
 * Verifica la firma X-Hub-Signature-256 que Meta adjunta a cada evento del webhook.
 * Requiere WHATSAPP_APP_SECRET (App Secret de la app de Meta).
 */
function firmaMetaValida(rawBody: string, signatureHeader: string | null): boolean {
  const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
  if (!appSecret || !signatureHeader) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
  return safeEqual(expected, signatureHeader);
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!firmaMetaValida(rawBody, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = JSON.parse(rawBody);

    // Detección de estructura de WhatsApp Cloud API
    const entry = body.entry?.[0];
    const changes = entry?.changes?.[0];
    const messageObj = changes?.value?.messages?.[0];

    let userText = '';
    let fromNumber = '';

    if (messageObj && messageObj.text?.body) {
      userText = messageObj.text.body;
      fromNumber = messageObj.from;
    }
    // Nota: se eliminó el formato genérico {message, from}; solo se aceptan eventos firmados por Meta.

    if (userText && fromNumber) {
      const textTrim = userText.trim();

      const appUrlBase = (process.env.NEXT_PUBLIC_APP_URL || 'https://auto-trafico-ct.vercel.app').replace(/\/+$/, '');

      // 1. Vinculación con código de un solo uso generado en la web: "/vincular XXXX-XXXX"
      const vincMatch = textTrim.match(/^\/?vincular\s+([A-Za-z0-9-]{6,20})$/i);
      if (vincMatch) {
        const datos = await canjearCodigoVinculacion(vincMatch[1], 'WHATSAPP', fromNumber);
        if (!datos) {
          return NextResponse.json({
            success: true,
            source: 'WhatsApp Webhook',
            from: fromNumber,
            reply: `❌ *Código inválido o vencido.* Genera uno nuevo en ${appUrlBase}/vincular`,
          });
        }
        const estadoVinc = await verificarEstadoUsuario(datos.usuario);
        if (estadoVinc.estado === 'INACTIVO') {
          return NextResponse.json({
            success: true,
            source: 'WhatsApp Webhook',
            from: fromNumber,
            reply: `❌ *Acceso Denegado*\n\nTu usuario (${datos.usuario}) se encuentra INACTIVO. Comunícate con un administrador de la plataforma.`,
          });
        }
        await registrarSesionUsuario({
          usuario: datos.usuario,
          canal: 'WHATSAPP',
          identificador: fromNumber,
          nombre: datos.nombre,
        });
        return NextResponse.json({
          success: true,
          source: 'WhatsApp Webhook',
          from: fromNumber,
          reply: `✅ *¡WhatsApp vinculado!*\n\nBienvenido(a) *${datos.nombre}*. Ya puedes consultar la flota y atender alarmas con lenguaje natural.`,
        });
      }

      // 1b. "/login" con contraseña quedó RETIRADO por seguridad
      if (/^\/?login\b/i.test(textTrim)) {
        return NextResponse.json({
          success: true,
          source: 'WhatsApp Webhook',
          from: fromNumber,
          reply:
            `🔐 *El inicio de sesión con contraseña por chat fue retirado por seguridad.*\n\n` +
            `Si enviaste tu contraseña, borra el mensaje y considera cambiarla.\n\n` +
            `Para vincular este número entra a ${appUrlBase}/vincular, genera tu código y envía aquí: /vincular TU-CODIGO`,
        });
      }

      // 2. Verificar Sesión Activa en WhatsApp
      const session = await verificarSesionUsuario('WHATSAPP', fromNumber);

      // Si envía /logout o salir
      if (textTrim === '/logout' || textTrim.toLowerCase() === 'salir') {
        await cerrarSesionUsuario('WHATSAPP', fromNumber);
        return NextResponse.json({
          success: true,
          source: 'WhatsApp Webhook',
          from: fromNumber,
          reply: `👋 Tu sesión de ControlT ha sido cerrada en WhatsApp. Para volver a vincularla, genera un código en ${appUrlBase}/vincular`,
        });
      }

      // Si NO está autenticado, solicitar credenciales
      if (!session.autenticado || !session.usuario) {
        return NextResponse.json({
          success: true,
          source: 'WhatsApp Webhook',
          from: fromNumber,
          reply: `🔒 *Acceso Restringido — ControlT*\n\nPara usar el asistente vincula este número: entra a ${appUrlBase}/vincular, genera tu código y envía aquí /vincular TU-CODIGO`,
        });
      }

      // Si está autenticado, verificar si fue desactivado por el administrador
      const estadoGlobalMsg = await verificarEstadoUsuario(session.usuario);
      if (estadoGlobalMsg.estado === 'INACTIVO') {
        await cerrarSesionUsuario('WHATSAPP', fromNumber);
        return NextResponse.json({
          success: true,
          source: 'WhatsApp Webhook',
          from: fromNumber,
          reply: `❌ *Acceso Suspendido*\n\nTu usuario (${session.usuario}) se encuentra INACTIVO en la plataforma. Comunícate con un administrador de la plataforma.`,
        });
      }

      // 3. Procesar texto mediante el motor del agente para usuario autenticado
      const agentResponse = await trafficAgent.processMessage(userText, 'user', session.usuario);

      return NextResponse.json({
        success: true,
        source: 'WhatsApp Webhook',
        from: fromNumber,
        operador: session.nombre || session.usuario,
        input: userText,
        agentReply: agentResponse.text,
        actionTaken: agentResponse.actionTaken,
      });
    }

    return NextResponse.json({ received: true });
  } catch (error: any) {
    console.error('Error en webhook WhatsApp:', error);
    return NextResponse.json({ success: false, error: 'Error interno' }, { status: 500 });
  }
}
