import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth-guard';
import { trafficAgent } from '@/lib/traffic-agent';
import { controltClient } from '@/lib/controlt-service';
import {
  verificarSesionUsuario,
  registrarSesionUsuario,
  cerrarSesionUsuario,
  verificarORegistrarUsuarioGlobal,
  verificarEstadoUsuario,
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

      // 1. Comando de Login: /login <usuario> <contraseña>
      const loginMatch = textTrim.match(/^\/?login(?:\s+(\S+)\s+(.+))?$/i);
      if (loginMatch) {
        const u = loginMatch[1]?.trim();
        const p = loginMatch[2]?.trim();

        if (!u || !p) {
          return NextResponse.json({
            success: true,
            source: 'WhatsApp Webhook',
            from: fromNumber,
            reply: 'ℹ️ *Formato de Inicio de Sesión ControlT:*\n\nEscribe:\n`/login <tu_usuario> <tu_contraseña>`\n\nEjemplo:\n`/login operador@empresa.com Clave2026*`',
          });
        }

        const authResult = await controltClient.authenticateUser(u, p);
        if (authResult.success) {
          const userClean = u.toLowerCase().trim();
          const userDisplayName = authResult.userName || u;

          // Verificar si el usuario está activo o inactivo
          const estadoGlobal = await verificarORegistrarUsuarioGlobal({
            usuario: userClean,
            nombre: userDisplayName,
            canal: 'WHATSAPP',
          });

          if (estadoGlobal.estado === 'INACTIVO') {
            return NextResponse.json({
              success: true,
              source: 'WhatsApp Webhook',
              from: fromNumber,
              reply: `❌ *Acceso Denegado*\n\nTu usuario (${u}) se encuentra INACTIVO en la plataforma. Comunícate con el administrador (ggomez@elogia.com.co) para activar tu cuenta.`,
            });
          }

          await registrarSesionUsuario({
            usuario: userClean,
            canal: 'WHATSAPP',
            identificador: fromNumber,
            token: authResult.token,
            nombre: userDisplayName,
          });

          return NextResponse.json({
            success: true,
            source: 'WhatsApp Webhook',
            from: fromNumber,
            reply: `✅ *¡Autenticación Exitosa con ControlT!*\n\nBienvenido(a) *${userDisplayName}*. Tu número de WhatsApp ha sido vinculado. Ya puedes consultar la flota y atender alarmas con lenguaje natural.`,
          });
        } else {
          return NextResponse.json({
            success: true,
            source: 'WhatsApp Webhook',
            from: fromNumber,
            reply: `❌ *Error en ControlT:*\n\n${authResult.error || 'Credenciales inválidas. Verifica tu usuario y contraseña de ControlT.'}`,
          });
        }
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
          reply: '👋 Tu sesión de ControlT ha sido cerrada en WhatsApp. Para volver a ingresar, usa `/login <usuario> <contraseña>`.',
        });
      }

      // Si NO está autenticado, solicitar credenciales
      if (!session.autenticado || !session.usuario) {
        return NextResponse.json({
          success: true,
          source: 'WhatsApp Webhook',
          from: fromNumber,
          reply: '🔒 *Acceso Restringido — ControlT*\n\nPara usar el asistente debes identificarte con tus credenciales de ControlT enviando:\n`/login <usuario> <contraseña>`',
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
          reply: `❌ *Acceso Suspendido*\n\nTu usuario (${session.usuario}) se encuentra INACTIVO en la plataforma. Comunícate con el administrador (ggomez@elogia.com.co).`,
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
