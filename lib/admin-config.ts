/**
 * Configuración de administradores principales ("super admins").
 *
 * Se definen en la variable de entorno ADMIN_EMAILS (lista separada por comas).
 * Si no está definida, se usa CONTROLT_USERNAME como respaldo.
 *
 * Los super admins:
 *  - siempre tienen rol ADMIN y estado ACTIVO;
 *  - no pueden ser desactivados ni degradados desde el panel;
 *  - son los únicos que ven el listado completo de usuarios.
 * El resto de administradores se gestiona con el rol ADMIN en la tabla usuarios_controlt_registro.
 */

function normalizar(v: string): string {
  return v.replace(/^["']|["']$/g, '').trim().toLowerCase();
}

export function getSuperAdmins(): string[] {
  const raw = process.env.ADMIN_EMAILS || process.env.CONTROLT_USERNAME || '';
  return raw
    .split(',')
    .map(normalizar)
    .filter((e) => e.length > 0);
}

export function isSuperAdmin(usuario: string | null | undefined): boolean {
  if (!usuario) return false;
  return getSuperAdmins().includes(normalizar(usuario));
}

/** Usuario por defecto para operaciones del sistema (piloto automático, admin key MCP). */
export function getUsuarioSistemaPorDefecto(): string {
  return getSuperAdmins()[0] || 'sistema';
}
