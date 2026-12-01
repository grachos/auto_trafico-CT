import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { verificarSesionUsuario, verificarEstadoUsuario } from '@/lib/db';

/**
 * Guard de autenticación centralizado para las rutas API.
 * La identidad SIEMPRE sale de la cookie de sesión HTTP-only validada en MySQL,
 * nunca de headers enviados por el cliente.
 */

export const SESSION_COOKIE = 'ct_session_token';
export const SESSION_PREFIX = 'ct_sess_';
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 días

export interface SessionUser {
  usuario: string;
  nombre: string;
  rol: 'ADMIN' | 'OPERADOR';
}

export type AuthResult =
  | { user: SessionUser; response: null }
  | { user: null; response: NextResponse };

/** Genera un token de sesión criptográficamente seguro (256 bits). */
export function generarTokenSesion(): string {
  return `${SESSION_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
}

/** Comparación en tiempo constante para secretos. */
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** Obtiene el usuario de la sesión web actual, o null si no hay sesión válida y activa. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const token = cookies().get(SESSION_COOKIE)?.value;
  if (!token || !token.startsWith(SESSION_PREFIX)) return null;

  const session = await verificarSesionUsuario('WEB', token);
  if (!session.autenticado || !session.usuario) return null;

  const estado = await verificarEstadoUsuario(session.usuario);
  if (estado.estado !== 'ACTIVO') return null;

  return {
    usuario: session.usuario,
    nombre: session.nombre || session.usuario,
    rol: estado.rol,
  };
}

/**
 * Exige sesión web válida. Uso:
 *   const auth = await requireSession();
 *   if (auth.response) return auth.response;
 *   const user = auth.user;
 */
export async function requireSession(opts: { admin?: boolean } = {}): Promise<AuthResult> {
  const user = await getSessionUser();
  if (!user) {
    return {
      user: null,
      response: NextResponse.json(
        { success: false, error: 'No autenticado. Inicia sesión nuevamente.' },
        { status: 401 }
      ),
    };
  }
  if (opts.admin && user.rol !== 'ADMIN') {
    return {
      user: null,
      response: NextResponse.json(
        { success: false, error: 'Acceso no autorizado: se requiere rol ADMIN.' },
        { status: 403 }
      ),
    };
  }
  return { user, response: null };
}

// ---------------------------------------------------------------------------
// Enlaces firmados para reportes (usados por Telegram, donde no hay cookie web)
// ---------------------------------------------------------------------------

const REPORT_LINK_TTL_SECONDS = 24 * 60 * 60; // 24 horas

function getLinkSecret(): string | null {
  const s = (process.env.MCP_HMAC_SECRET || '').replace(/^["']|["']$/g, '').trim();
  return s || null;
}

export interface ReportLinkParams {
  q: string;
  semaforo: string;
  velocidad: string;
  minAvance: string;
  maxAvance: string;
}

function canonicalReportString(p: ReportLinkParams, exp: number): string {
  return ['report', p.q, p.semaforo, p.velocidad, p.minAvance, p.maxAvance, String(exp)].join('|');
}

/** Devuelve "&exp=...&sig=..." para anexar a la URL del reporte, o '' si no hay secreto configurado. */
export function firmarEnlaceReporte(p: ReportLinkParams): string {
  const secret = getLinkSecret();
  if (!secret) return '';
  const exp = Math.floor(Date.now() / 1000) + REPORT_LINK_TTL_SECONDS;
  const sig = crypto.createHmac('sha256', secret).update(canonicalReportString(p, exp)).digest('base64url');
  return `&exp=${exp}&sig=${sig}`;
}

export function verificarEnlaceReporte(p: ReportLinkParams, exp: string | null, sig: string | null): boolean {
  const secret = getLinkSecret();
  if (!secret || !exp || !sig) return false;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', secret).update(canonicalReportString(p, expNum)).digest('base64url');
  return safeEqual(expected, sig);
}

/** Escapa texto para insertarlo de forma segura en HTML. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
