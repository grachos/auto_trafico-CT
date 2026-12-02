import crypto from 'crypto';
import mysql, { Pool } from 'mysql2/promise';
import { getSuperAdmins, isSuperAdmin } from './admin-config';
import { getMcpHmacSecret } from './mcp-crypto';

let pool: Pool | null = null;

export function getMySqlPool(): Pool | null {
  if (pool) return pool;

  const host = process.env.MYSQL_HOST || 'srv2184.hstgr.io';
  const port = Number(process.env.MYSQL_PORT) || 3306;
  const user = process.env.MYSQL_USER;
  const password = process.env.MYSQL_PASSWORD;
  const database = process.env.MYSQL_DATABASE || 'u279856486_control_T';

  if (!user || !password) {
    return null;
  }

  try {
    pool = mysql.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      connectTimeout: 3000,
      ssl: process.env.MYSQL_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    });

    console.log(`Pool MySQL inicializado hacia ${host}:${port}/${database}`);
    return pool;
  } catch (err: any) {
    console.error('Error inicializando pool MySQL:', err.message);
    return null;
  }
}

/**
 * Registra una atención del agente en la base de datos MySQL (u279856486_control_T)
 */
export async function registrarAuditoriaDB(params: {
  alarmaId: string;
  nroViaje: string;
  placa: string;
  novedad: string;
  comentario: string;
  canalOrigen: 'WEB_APP' | 'TELEGRAM' | 'MCP_AGENT' | 'PILOTO_AUTOMATICO';
  usuarioOrigen?: string;
  exitoso?: boolean;
}) {
  const p = getMySqlPool();
  if (!p) {
    return { recorded: false, reason: 'Variables de conexión MySQL no configuradas' };
  }

  try {
    const query = `
      INSERT INTO atenciones_auditoria 
      (alarma_id, nro_viaje, placa, novedad_aplicada, comentario, canal_origen, usuario_origen, exitoso)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const values = [
      params.alarmaId,
      params.nroViaje,
      params.placa,
      params.novedad,
      params.comentario,
      params.canalOrigen,
      params.usuarioOrigen || 'Desconocido',
      params.exitoso ? 1 : 0,
    ];

    const [result] = await p.execute(query, values);
    return { recorded: true, result };
  } catch (err: any) {
    console.error('Error registrando auditoría en MySQL:', err.message);
    return { recorded: false, error: err.message };
  }
}

/**
 * Verifica la conexión con el servidor MySQL (Hostinger)
 */
export async function testMySqlConnection(): Promise<{ connected: boolean; message: string; version?: string }> {
  const p = getMySqlPool();
  if (!p) {
    return { connected: false, message: 'Faltan MYSQL_USER y MYSQL_PASSWORD en variables de entorno' };
  }

  try {
    const [rows]: any = await p.query('SELECT VERSION() as version');
    const version = rows?.[0]?.version || 'MySQL';
    return { connected: true, message: 'Conectado exitosamente al servidor MySQL', version };
  } catch (err: any) {
    return { connected: false, message: `Error de conexión MySQL: ${err.message}` };
  }
}

/**
 * Inicializa la tabla de sesiones y registro de usuarios en MySQL si no existen
 */
export async function ensureAuthTableExists(): Promise<void> {
  const p = getMySqlPool();
  if (!p) return;
  try {
    await p.execute(`
      CREATE TABLE IF NOT EXISTS usuarios_controlt_sesiones (
        id INT AUTO_INCREMENT PRIMARY KEY,
        usuario_controlt VARCHAR(120) NOT NULL,
        canal VARCHAR(30) NOT NULL,
        identificador_canal VARCHAR(100) NOT NULL,
        nombre VARCHAR(120) NULL,
        token_controlt TEXT NULL,
        activo TINYINT(1) DEFAULT 1,
        fecha_login TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        ultimo_acceso TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_canal_identificador (canal, identificador_canal)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await p.execute(`
      CREATE TABLE IF NOT EXISTS usuarios_controlt_registro (
        id INT AUTO_INCREMENT PRIMARY KEY,
        usuario_controlt VARCHAR(120) NOT NULL UNIQUE,
        nombre VARCHAR(150) NULL,
        estado VARCHAR(20) DEFAULT 'ACTIVO',
        rol VARCHAR(20) DEFAULT 'OPERADOR',
        primer_login TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        ultimo_login TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        ultimo_canal VARCHAR(30) DEFAULT 'WEB'
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // Asegurar que los administradores principales (ADMIN_EMAILS) estén registrados y activos
    for (const adminEmail of getSuperAdmins()) {
      await p.execute(
        `INSERT INTO usuarios_controlt_registro (usuario_controlt, nombre, estado, rol, ultimo_canal)
         VALUES (?, ?, 'ACTIVO', 'ADMIN', 'WEB')
         ON DUPLICATE KEY UPDATE estado = 'ACTIVO', rol = 'ADMIN'`,
        [adminEmail, adminEmail]
      );
    }
  } catch (err: any) {
    console.warn('Error verificando tabla de sesiones y usuarios:', err.message);
  }
}

/**
 * Registra o actualiza la sesión de un usuario autenticado
 */
export async function registrarSesionUsuario(params: {
  usuario: string;
  canal: 'WEB' | 'TELEGRAM' | 'WHATSAPP' | 'MCP';
  identificador: string;
  token?: string;
  nombre?: string;
}): Promise<boolean> {
  const p = getMySqlPool();
  if (!p) return false;

  await ensureAuthTableExists();

  try {
    const rawId = params.identificador || '';
    // Si el identificador supera 100 caracteres (ej: token JWT de ControlT), usar los primeros 100 caracteres
    // para cumplir con la columna VARCHAR(100)
    const safeId = rawId.length > 100 ? rawId.substring(0, 100) : rawId;
    // Seguridad: el token de ControlT NO se persiste (la app no lo lee de la BD).
    // Cada canal re-autentica contra ControlT cuando lo necesita.

    const query = `
      INSERT INTO usuarios_controlt_sesiones
      (usuario_controlt, canal, identificador_canal, nombre, token_controlt, activo, ultimo_acceso)
      VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
      ON DUPLICATE KEY UPDATE
        usuario_controlt = VALUES(usuario_controlt),
        nombre = VALUES(nombre),
        token_controlt = NULL,
        activo = 1,
        ultimo_acceso = CURRENT_TIMESTAMP
    `;
    await p.execute(query, [
      params.usuario,
      params.canal,
      safeId,
      params.nombre || params.usuario,
      null,
    ]);
    return true;
  } catch (err: any) {
    console.error('Error registrando sesión de usuario en MySQL:', err.message);
    return false;
  }
}

/**
 * Verifica si un usuario/canal tiene una sesión activa
 */
export async function verificarSesionUsuario(
  canal: 'WEB' | 'TELEGRAM' | 'WHATSAPP' | 'MCP',
  identificador: string
): Promise<{ autenticado: boolean; usuario?: string; nombre?: string; token?: string }> {
  const p = getMySqlPool();
  if (!p) return { autenticado: false };

  await ensureAuthTableExists();

  try {
    const rawId = identificador || '';
    const prefix100 = rawId.length >= 100 ? rawId.substring(0, 100) : rawId;

    // Sesiones WEB: coincidencia exacta del token de sesión y expiración de 7 días en servidor.
    // Ya no se acepta el token de ControlT como identificador de sesión.
    const [rows]: any = canal === 'WEB'
      ? await p.execute(
          `SELECT usuario_controlt, nombre, token_controlt 
           FROM usuarios_controlt_sesiones 
           WHERE canal = 'WEB' 
             AND identificador_canal = ? 
             AND activo = 1 
             AND fecha_login >= (CURRENT_TIMESTAMP - INTERVAL 7 DAY)
           ORDER BY id DESC
           LIMIT 1`,
          [prefix100]
        )
      : await p.execute(
          `SELECT usuario_controlt, nombre, token_controlt 
           FROM usuarios_controlt_sesiones 
           WHERE canal = ? 
             AND (identificador_canal = ? OR identificador_canal = ?) 
             AND activo = 1 
           ORDER BY id DESC
           LIMIT 1`,
          [canal, rawId, prefix100]
        );

    if (rows && rows.length > 0) {
      const u = rows[0];
      return {
        autenticado: true,
        usuario: u.usuario_controlt,
        nombre: u.nombre || u.usuario_controlt,
        token: u.token_controlt,
      };
    }
    return { autenticado: false };
  } catch (err: any) {
    console.warn('Error verificando sesión en MySQL:', err.message);
    return { autenticado: false };
  }
}

/**
 * Cierra la sesión activa de un usuario en un canal
 */
export async function cerrarSesionUsuario(
  canal: 'WEB' | 'TELEGRAM' | 'WHATSAPP' | 'MCP' | 'OAUTH_CODE',
  identificador: string
): Promise<boolean> {
  const p = getMySqlPool();
  if (!p) return false;

  try {
    await p.execute(
      `UPDATE usuarios_controlt_sesiones SET activo = 0 WHERE canal = ? AND identificador_canal = ?`,
      [canal, identificador]
    );
    return true;
  } catch (err: any) {
    console.error('Error cerrando sesión en MySQL:', err.message);
    return false;
  }
}


// ---------------------------------------------------------------------------
// Idempotencia de atención de alarmas
// Garantiza que una misma alarma no sea atendida dos veces en paralelo por
// distintos canales (cron/piloto, web, chat IA, Telegram, MCP).
// ---------------------------------------------------------------------------

let lockTableReady = false;
const LOCK_STALE_MINUTES = 3;

async function ensureAlarmLockTable(p: Pool): Promise<void> {
  if (lockTableReady) return;
  // Si el usuario de BD no tiene permiso CREATE se continúa: la tabla debe existir vía sql/002.
  await crearTablaSiPermitido(p, `
    CREATE TABLE IF NOT EXISTS alarmas_atencion_lock (
      alarma_id VARCHAR(64) NOT NULL PRIMARY KEY,
      claim_id CHAR(32) NOT NULL,
      usuario VARCHAR(120) NULL,
      estado ENUM('EN_PROCESO','OK','FALLIDA') NOT NULL DEFAULT 'EN_PROCESO',
      intentos INT NOT NULL DEFAULT 1,
      creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      actualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_lock_estado (estado, actualizado)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  lockTableReady = true;
}

/**
 * Ejecuta un CREATE TABLE IF NOT EXISTS sin fallar si el usuario de BD carece del permiso CREATE
 * (común en hosting compartido). En ese caso la tabla debe crearse con los scripts de /sql.
 */
async function crearTablaSiPermitido(p: Pool, ddl: string): Promise<void> {
  try {
    await p.execute(ddl);
  } catch (err: any) {
    console.warn('[DB] No se pudo ejecutar CREATE TABLE (¿falta permiso CREATE?). Se asume que la tabla existe:', err.code || err.message);
  }
}

export type ReclamoAtencion =
  | { permitido: true; claimId: string | null }
  | { permitido: false; estado: 'EN_PROCESO' | 'OK'; usuario?: string };

/**
 * Reclama de forma atómica el derecho a atender una alarma.
 * - Si nadie la ha tocado, o el intento previo FALLÓ, o quedó colgado más de
 *   LOCK_STALE_MINUTES en EN_PROCESO → se concede.
 * - Si ya está OK o en proceso por otro canal → se rechaza (duplicada).
 * Si la BD no está disponible se permite la atención (fail-open) para no
 * bloquear la operación; queda registrado en logs.
 */
export async function reclamarAtencionAlarma(alarmaId: string, usuario: string): Promise<ReclamoAtencion> {
  const p = getMySqlPool();
  if (!p || !alarmaId) return { permitido: true, claimId: null };

  const claimId = crypto.randomBytes(16).toString('hex');
  try {
    await ensureAlarmLockTable(p);
    const puedeTomar = `(estado = 'FALLIDA' OR (estado = 'EN_PROCESO' AND actualizado < (CURRENT_TIMESTAMP - INTERVAL ${LOCK_STALE_MINUTES} MINUTE)))`;
    // Nota: claim_id se evalúa primero; las columnas siguientes solo cambian si este reclamo ganó.
    await p.execute(
      `INSERT INTO alarmas_atencion_lock (alarma_id, claim_id, usuario, estado, intentos, actualizado)
       VALUES (?, ?, ?, 'EN_PROCESO', 1, CURRENT_TIMESTAMP)
       ON DUPLICATE KEY UPDATE
         claim_id    = IF(${puedeTomar}, VALUES(claim_id), claim_id),
         usuario     = IF(claim_id = VALUES(claim_id), VALUES(usuario), usuario),
         intentos    = IF(claim_id = VALUES(claim_id), intentos + 1, intentos),
         estado      = IF(claim_id = VALUES(claim_id), 'EN_PROCESO', estado),
         actualizado = IF(claim_id = VALUES(claim_id), CURRENT_TIMESTAMP, actualizado)`,
      [String(alarmaId), claimId, usuario]
    );

    const [rows]: any = await p.execute(
      `SELECT claim_id, estado, usuario FROM alarmas_atencion_lock WHERE alarma_id = ? LIMIT 1`,
      [String(alarmaId)]
    );
    const row = rows?.[0];
    if (row && row.claim_id === claimId) return { permitido: true, claimId };
    return { permitido: false, estado: row?.estado === 'OK' ? 'OK' : 'EN_PROCESO', usuario: row?.usuario || undefined };
  } catch (err: any) {
    console.warn('[Idempotencia] No se pudo reclamar la alarma, se continúa sin bloqueo:', err.message);
    return { permitido: true, claimId: null };
  }
}

/** Cierra el reclamo con el resultado real (OK / FALLIDA). Solo afecta al reclamo propio. */
export async function finalizarAtencionAlarma(alarmaId: string, claimId: string | null, exitoso: boolean): Promise<void> {
  const p = getMySqlPool();
  if (!p || !claimId) return;
  try {
    await p.execute(
      `UPDATE alarmas_atencion_lock SET estado = ?, actualizado = CURRENT_TIMESTAMP WHERE alarma_id = ? AND claim_id = ?`,
      [exitoso ? 'OK' : 'FALLIDA', String(alarmaId), claimId]
    );
  } catch (err: any) {
    console.warn('[Idempotencia] No se pudo finalizar el reclamo de la alarma:', err.message);
  }
}

/**
 * Verifica o registra por primera vez un usuario en el registro global de operadores.
 * Retorna su estado actual ('ACTIVO' | 'INACTIVO') y su rol ('ADMIN' | 'OPERADOR').
 */
export async function verificarORegistrarUsuarioGlobal(params: {
  usuario: string;
  nombre?: string;
  canal: string;
}): Promise<{ estado: 'ACTIVO' | 'INACTIVO'; rol: 'ADMIN' | 'OPERADOR' }> {
  const p = getMySqlPool();
  const uClean = params.usuario.toLowerCase().trim();
  const esAdmin = isSuperAdmin(uClean);

  if (!p) {
    return { estado: 'ACTIVO', rol: esAdmin ? 'ADMIN' : 'OPERADOR' };
  }

  await ensureAuthTableExists();

  try {
    const [rows]: any = await p.execute(
      `SELECT estado, rol FROM usuarios_controlt_registro WHERE LOWER(usuario_controlt) = ? LIMIT 1`,
      [uClean]
    );

    if (rows && rows.length > 0) {
      let estado = rows[0].estado || 'ACTIVO';
      let rol = rows[0].rol || (esAdmin ? 'ADMIN' : 'OPERADOR');

      if (esAdmin) {
        estado = 'ACTIVO';
        rol = 'ADMIN';
      }

      await p.execute(
        `UPDATE usuarios_controlt_registro 
         SET ultimo_login = CURRENT_TIMESTAMP, ultimo_canal = ?, nombre = COALESCE(?, nombre), estado = ?, rol = ? 
         WHERE LOWER(usuario_controlt) = ?`,
        [params.canal, params.nombre || null, estado, rol, uClean]
      );

      return { estado: estado as 'ACTIVO' | 'INACTIVO', rol: rol as 'ADMIN' | 'OPERADOR' };
    } else {
      const initialEstado = 'ACTIVO';
      const initialRol = esAdmin ? 'ADMIN' : 'OPERADOR';

      await p.execute(
        `INSERT INTO usuarios_controlt_registro 
         (usuario_controlt, nombre, estado, rol, ultimo_canal) 
         VALUES (?, ?, ?, ?, ?)`,
        [uClean, params.nombre || uClean, initialEstado, initialRol, params.canal]
      );

      return { estado: initialEstado, rol: initialRol };
    }
  } catch (err: any) {
    console.error('Error en verificarORegistrarUsuarioGlobal:', err.message);
    // Fail-closed: ante error de BD no se concede acceso a operadores
    return { estado: esAdmin ? 'ACTIVO' : 'INACTIVO', rol: esAdmin ? 'ADMIN' : 'OPERADOR' };
  }
}

/**
 * Consulta el estado actual de un usuario sin modificar su último login
 */
export async function verificarEstadoUsuario(
  usuario: string
): Promise<{ estado: 'ACTIVO' | 'INACTIVO'; rol: 'ADMIN' | 'OPERADOR'; existe: boolean }> {
  const p = getMySqlPool();
  const uClean = usuario.toLowerCase().trim();
  const esAdmin = isSuperAdmin(uClean);

  if (!p) {
    return { estado: 'ACTIVO', rol: esAdmin ? 'ADMIN' : 'OPERADOR', existe: true };
  }

  await ensureAuthTableExists();

  try {
    const [rows]: any = await p.execute(
      `SELECT estado, rol FROM usuarios_controlt_registro WHERE LOWER(usuario_controlt) = ? LIMIT 1`,
      [uClean]
    );

    if (rows && rows.length > 0) {
      const estado = esAdmin ? 'ACTIVO' : (rows[0].estado || 'ACTIVO');
      const rol = esAdmin ? 'ADMIN' : (rows[0].rol || 'OPERADOR');
      return { estado: estado as 'ACTIVO' | 'INACTIVO', rol: rol as 'ADMIN' | 'OPERADOR', existe: true };
    }

    return { estado: 'ACTIVO', rol: esAdmin ? 'ADMIN' : 'OPERADOR', existe: false };
  } catch (err: any) {
    console.error('Error verificando estado de usuario:', err.message);
    // Fail-closed: ante error de BD no se concede acceso a operadores
    return { estado: esAdmin ? 'ACTIVO' : 'INACTIVO', rol: esAdmin ? 'ADMIN' : 'OPERADOR', existe: true };
  }
}

/**
 * Lista todos los usuarios que han iniciado sesión al menos una vez para el panel de administración
 */
export async function listarUsuariosParaAdmin(adminUser: string): Promise<any[]> {
  const p = getMySqlPool();
  const uClean = adminUser.toLowerCase().trim();
  const esAdmin = isSuperAdmin(uClean);

  if (!esAdmin) {
    throw new Error('Acceso no autorizado: Solo el administrador principal puede consultar la lista de usuarios.');
  }

  if (!p) return [];
  await ensureAuthTableExists();

  try {
    const superAdmins = getSuperAdmins();
    const [rows]: any = await p.execute(`
      SELECT 
        r.id,
        r.usuario_controlt as usuario,
        r.nombre,
        r.estado,
        r.rol,
        DATE_FORMAT(r.primer_login, '%Y-%m-%d %H:%i') as primerLogin,
        DATE_FORMAT(r.ultimo_login, '%Y-%m-%d %H:%i') as ultimoLogin,
        r.ultimo_canal as ultimoCanal,
        COALESCE((
          SELECT GROUP_CONCAT(DISTINCT s.canal SEPARATOR ', ')
          FROM usuarios_controlt_sesiones s
          WHERE LOWER(s.usuario_controlt) = LOWER(r.usuario_controlt)
        ), r.ultimo_canal) as canalesUsados
      FROM usuarios_controlt_registro r
      ORDER BY r.ultimo_login DESC
    `);

    // Marcar administradores principales (protegidos) y ubicarlos primero
    const lista = (rows || []).map((r: any) => ({
      ...r,
      protegido: superAdmins.includes(String(r.usuario || '').toLowerCase().trim()),
    }));
    lista.sort((a: any, b: any) => Number(b.protegido) - Number(a.protegido));
    return lista;
  } catch (err: any) {
    console.error('Error listando usuarios para admin:', err.message);
    return [];
  }
}

/**
 * Comprueba si un usuario tiene rol de Administrador en el sistema
 */
export async function esUsuarioAdmin(usuario: string): Promise<boolean> {
  const u = usuario?.toLowerCase().trim();
  if (!u) return false;
  
  // Los administradores principales (ADMIN_EMAILS) siempre son administradores
  if (isSuperAdmin(u)) {
    return true;
  }

  const p = getMySqlPool();
  if (!p) return false;

  await ensureAuthTableExists();

  try {
    const [rows]: any = await p.execute(
      `SELECT rol, estado FROM usuarios_controlt_registro WHERE LOWER(usuario_controlt) = ? LIMIT 1`,
      [u]
    );

    if (rows && rows.length > 0) {
      return rows[0].rol === 'ADMIN' && rows[0].estado === 'ACTIVO';
    }
  } catch (err: any) {
    console.error('Error verificando rol admin de usuario:', err.message);
  }

  return false;
}

/**
 * Activa o desactiva un usuario del sistema (ejecutable por administradores)
 */
export async function actualizarEstadoUsuarioPorAdmin(
  adminUser: string,
  targetUser: string,
  nuevoEstado: 'ACTIVO' | 'INACTIVO'
): Promise<{ success: boolean; message: string }> {
  const p = getMySqlPool();
  const uAdmin = adminUser.toLowerCase().trim();
  const uTarget = targetUser.toLowerCase().trim();
  const esAdmin = await esUsuarioAdmin(uAdmin);

  if (!esAdmin) {
    throw new Error('Acceso no autorizado: Solo un administrador puede modificar el estado de los usuarios.');
  }

  if (isSuperAdmin(uTarget)) {
    throw new Error('Operación no permitida: El administrador principal no puede ser desactivado.');
  }

  if (!p) {
    throw new Error('Base de datos no disponible.');
  }

  await ensureAuthTableExists();

  try {
    await p.execute(
      `UPDATE usuarios_controlt_registro SET estado = ? WHERE LOWER(usuario_controlt) = ?`,
      [nuevoEstado, uTarget]
    );

    // Si se inactiva, cerramos todas sus sesiones en curso
    if (nuevoEstado === 'INACTIVO') {
      await p.execute(
        `UPDATE usuarios_controlt_sesiones SET activo = 0 WHERE LOWER(usuario_controlt) = ?`,
        [uTarget]
      );
    }

    return {
      success: true,
      message: `Usuario ${uTarget} cambiado a estado ${nuevoEstado} con éxito.`,
    };
  } catch (err: any) {
    console.error('Error actualizando estado de usuario:', err.message);
    throw err;
  }
}

/**
 * Asigna el rol de Administrador u Operador a un usuario (ejecutable por administradores)
 */
export async function actualizarRolUsuarioPorAdmin(
  adminUser: string,
  targetUser: string,
  nuevoRol: 'ADMIN' | 'OPERADOR'
): Promise<{ success: boolean; message: string }> {
  const p = getMySqlPool();
  const uAdmin = adminUser.toLowerCase().trim();
  const uTarget = targetUser.toLowerCase().trim();
  const esAdmin = await esUsuarioAdmin(uAdmin);

  if (!esAdmin) {
    throw new Error('Acceso no autorizado: Solo un administrador puede asignar roles a usuarios.');
  }

  if (isSuperAdmin(uTarget) && nuevoRol !== 'ADMIN') {
    throw new Error('Operación no permitida: El administrador principal siempre debe mantener el rol ADMIN.');
  }

  if (!p) {
    throw new Error('Base de datos no disponible.');
  }

  await ensureAuthTableExists();

  try {
    await p.execute(
      `UPDATE usuarios_controlt_registro SET rol = ? WHERE LOWER(usuario_controlt) = ?`,
      [nuevoRol, uTarget]
    );

    return {
      success: true,
      message: `Rol de ${uTarget} actualizado a ${nuevoRol} con éxito.`,
    };
  } catch (err: any) {
    console.error('Error actualizando rol de usuario:', err.message);
    throw err;
  }
}

let configTablesChecked = false;

export async function ensureConfigTablesExists() {
  if (configTablesChecked) return;
  const p = getMySqlPool();
  if (!p) return;

  try {
    await p.execute(`
      CREATE TABLE IF NOT EXISTS configuracion_sistema (
        clave VARCHAR(64) PRIMARY KEY,
        valor TEXT NOT NULL,
        actualizado_por VARCHAR(120) NULL,
        actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // Valores iniciales si no existen
    await p.execute(`
      INSERT INTO configuracion_sistema (clave, valor, actualizado_por)
      VALUES 
        ('piloto_automatico', 'MANUAL', 'sistema'),
        ('piloto_seguimiento', 'MANUAL', 'sistema'),
        ('alertas_seguridad', 'ACTIVO', 'sistema'),
        ('alertas_telegram', '1', 'sistema'),
        ('alertas_whatsapp', '0', 'sistema'),
        ('umbral_velocidad_kmh', '80', 'sistema'),
        ('telegram_chat_id_alertas', '', 'sistema')
      ON DUPLICATE KEY UPDATE clave = clave;
    `);

    await p.execute(`
      CREATE TABLE IF NOT EXISTS alertas_notificadas (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tipo_evento VARCHAR(64) NOT NULL,
        nro_viaje VARCHAR(32) NOT NULL,
        placa VARCHAR(16) NOT NULL,
        conductor VARCHAR(120) NULL,
        telefono VARCHAR(30) NULL,
        cliente VARCHAR(120) NULL,
        velocidad_kmh DECIMAL(5,1) DEFAULT 0,
        ubicacion TEXT NULL,
        descripcion TEXT NULL,
        canal_notificado VARCHAR(32) DEFAULT 'TELEGRAM',
        fecha_notificacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_alertas_placa_evento (placa, tipo_evento),
        INDEX idx_alertas_fecha (fecha_notificacion DESC)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    configTablesChecked = true;
  } catch (err: any) {
    console.warn('Advertencia asegurando tablas de configuración:', err.message);
  }
}

/**
 * Obtiene el valor de una clave de configuración global
 */
export async function getConfiguracion(clave: string, defaultValue: string = ''): Promise<string> {
  const p = getMySqlPool();
  if (!p) return defaultValue;

  await ensureConfigTablesExists();

  try {
    const [rows]: any = await p.execute(
      `SELECT valor FROM configuracion_sistema WHERE clave = ? LIMIT 1`,
      [clave]
    );
    if (rows && rows.length > 0) {
      return String(rows[0].valor);
    }
    return defaultValue;
  } catch (err: any) {
    console.error(`Error leyendo configuración ${clave}:`, err.message);
    return defaultValue;
  }
}

/**
 * Guarda o actualiza una clave de configuración en MySQL
 */
export async function setConfiguracion(clave: string, valor: string, actualizadoPor: string = 'sistema'): Promise<boolean> {
  const p = getMySqlPool();
  if (!p) return false;

  await ensureConfigTablesExists();

  try {
    await p.execute(
      `INSERT INTO configuracion_sistema (clave, valor, actualizado_por)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE valor = VALUES(valor), actualizado_por = VALUES(actualizado_por)`,
      [clave, valor, actualizadoPor]
    );
    return true;
  } catch (err: any) {
    console.error(`Error guardando configuración ${clave}:`, err.message);
    return false;
  }
}

/**
 * Obtiene todas las configuraciones del sistema como objeto clave-valor
 */
export async function getAllConfiguracion(): Promise<Record<string, string>> {
  const p = getMySqlPool();
  const defaults: Record<string, string> = {
    piloto_automatico: 'MANUAL',
    piloto_seguimiento: 'MANUAL',
    alertas_seguridad: 'ACTIVO',
    alertas_telegram: '1',
    alertas_whatsapp: '0',
    umbral_velocidad_kmh: '80',
    telegram_chat_id_alertas: '',
  };

  if (!p) return defaults;

  await ensureConfigTablesExists();

  try {
    const [rows]: any = await p.execute(`SELECT clave, valor FROM configuracion_sistema`);
    const result: Record<string, string> = { ...defaults };
    if (Array.isArray(rows)) {
      for (const r of rows) {
        result[r.clave] = String(r.valor);
      }
    }
    return result;
  } catch (err: any) {
    console.error('Error obteniendo configuraciones globales:', err.message);
    return defaults;
  }
}

/**
 * Control Anti-Spam: Verifica si una alerta para la misma placa y tipo de evento ya fue notificada recientemente
 */
export async function fueAlertaNotificadaRecientemente(
  placa: string,
  tipoEvento: string,
  ventanaMinutos: number = 60
): Promise<boolean> {
  const p = getMySqlPool();
  if (!p) return false;

  await ensureConfigTablesExists();

  try {
    const [rows]: any = await p.execute(
      `SELECT id FROM alertas_notificadas 
       WHERE placa = ? AND tipo_evento = ? 
       AND fecha_notificacion >= NOW() - INTERVAL ? MINUTE 
       LIMIT 1`,
      [placa.toUpperCase().trim(), tipoEvento.toUpperCase().trim(), ventanaMinutos]
    );

    return Boolean(rows && rows.length > 0);
  } catch (err: any) {
    console.error('Error comprobando alerta reciente:', err.message);
    return false;
  }
}

/**
 * Registra una alerta crítica notificada en la base de datos
 */
export async function registrarAlertaNotificada(params: {
  tipoEvento: string;
  nroViaje: string;
  placa: string;
  conductor?: string;
  telefono?: string;
  cliente?: string;
  velocidadKmh?: number;
  ubicacion?: string;
  descripcion?: string;
  canalNotificado?: string;
}): Promise<boolean> {
  const p = getMySqlPool();
  if (!p) return false;

  await ensureConfigTablesExists();

  try {
    await p.execute(
      `INSERT INTO alertas_notificadas 
       (tipo_evento, nro_viaje, placa, conductor, telefono, cliente, velocidad_kmh, ubicacion, descripcion, canal_notificado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.tipoEvento.toUpperCase(),
        params.nroViaje,
        params.placa.toUpperCase(),
        params.conductor || 'Sin conductor',
        params.telefono || 'N/A',
        params.cliente || 'General',
        params.velocidadKmh || 0,
        params.ubicacion || 'En ruta',
        params.descripcion || '',
        params.canalNotificado || 'TELEGRAM',
      ]
    );
    return true;
  } catch (err: any) {
    console.error('Error registrando alerta notificada:', err.message);
    return false;
  }
}

/**
 * Obtiene el historial de las últimas alertas críticas detectadas
 */
export async function obtenerUltimasAlertasCriticas(limit: number = 30): Promise<any[]> {
  const p = getMySqlPool();
  if (!p) return [];

  await ensureConfigTablesExists();

  try {
    const [rows]: any = await p.execute(
      `SELECT * FROM alertas_notificadas ORDER BY fecha_notificacion DESC LIMIT ?`,
      [limit]
    );
    return Array.isArray(rows) ? rows : [];
  } catch (err: any) {
    console.error('Error consultando últimas alertas:', err.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Códigos de vinculación para Telegram / WhatsApp
// Reemplazan el antiguo "/login usuario contraseña" por chat: el usuario genera
// un código de un solo uso desde la web (sesión validada) y lo envía al bot.
// ---------------------------------------------------------------------------

const VINCULO_TTL_MINUTOS = 10;
const VINCULO_MAX_POR_HORA = 5;
const VINCULO_ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
let vinculoTableReady = false;

async function ensureVinculoTable(p: Pool): Promise<void> {
  if (vinculoTableReady) return;
  await crearTablaSiPermitido(p, `
    CREATE TABLE IF NOT EXISTS vinculacion_codigos (
      codigo_hash CHAR(64) NOT NULL PRIMARY KEY,
      usuario VARCHAR(120) NOT NULL,
      nombre VARCHAR(150) NULL,
      expira DATETIME NOT NULL,
      usado TINYINT(1) NOT NULL DEFAULT 0,
      canal_usado VARCHAR(30) NULL,
      creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_vinc_usuario (usuario, creado)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  vinculoTableReady = true;
}

export function normalizarCodigoVinculacion(codigo: string): string {
  return String(codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * USUARIO: vincula el chat a una cuenta de ToCIE (sesión con acceso al asistente).
 * DESPACHADOR: el chat SOLO recibe alertas de los viajes de ese despachador; no crea sesión.
 * Cada tipo usa su propio prefijo en el HMAC, así un código de despachador nunca puede canjearse como usuario.
 */
export type TipoVinculo = 'USUARIO' | 'DESPACHADOR';
export const PREFIJO_DESPACHADOR = 'despachador:';

function hashCodigoVinculacion(codigo: string, tipo: TipoVinculo = 'USUARIO'): string {
  return crypto
    .createHmac('sha256', getMcpHmacSecret())
    .update((tipo === 'DESPACHADOR' ? 'vinculo-desp:' : 'vinculo:') + normalizarCodigoVinculacion(codigo))
    .digest('hex');
}

/** Genera un código XXXX-XXXX de un solo uso (10 min). Invalida códigos previos sin usar del mismo usuario. */
export async function crearCodigoVinculacion(
  usuario: string,
  nombre?: string,
  opciones: { tipo?: TipoVinculo; ttlMinutos?: number } = {}
): Promise<{ ok: true; codigo: string; expiraEnSegundos: number } | { ok: false; error: string; detalle?: string }> {
  const p = getMySqlPool();
  if (!p) return { ok: false, error: 'Base de datos no disponible.' };
  const tipo: TipoVinculo = opciones.tipo || 'USUARIO';
  const ttl = Math.max(1, Math.min(Math.round(opciones.ttlMinutos || VINCULO_TTL_MINUTOS), 24 * 60));
  const u = usuario.toLowerCase().trim();
  // Un usuario de ToCIE no puede tener un nombre que se confunda con un despachador (y viceversa)
  if ((tipo === 'DESPACHADOR') !== u.startsWith(PREFIJO_DESPACHADOR)) {
    return { ok: false, error: 'Tipo de vinculación no válido.' };
  }

  try {
    await ensureVinculoTable(p);

    const [cnt]: any = await p.execute(
      `SELECT COUNT(*) AS n FROM vinculacion_codigos WHERE usuario = ? AND creado > (CURRENT_TIMESTAMP - INTERVAL 1 HOUR)`,
      [u]
    );
    if (Number(cnt?.[0]?.n || 0) >= VINCULO_MAX_POR_HORA) {
      return { ok: false, error: `Límite alcanzado: máximo ${VINCULO_MAX_POR_HORA} códigos por hora. Intenta más tarde.` };
    }

    // Solo un código vigente por usuario
    await p.execute(`UPDATE vinculacion_codigos SET usado = 1, canal_usado = 'REEMPLAZADO' WHERE usuario = ? AND usado = 0`, [u]);

    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let i = 0; i < 8; i++) raw += VINCULO_ALFABETO[bytes[i] % VINCULO_ALFABETO.length];
    const codigo = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;

    await p.execute(
      `INSERT INTO vinculacion_codigos (codigo_hash, usuario, nombre, expira)
       VALUES (?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${ttl} MINUTE))`,
      [hashCodigoVinculacion(codigo, tipo), u, nombre || u]
    );
    return { ok: true, codigo, expiraEnSegundos: ttl * 60 };
  } catch (err: any) {
    console.error('Error creando código de vinculación:', err.code || '', err.message);
    let detalle = `${err.code || 'ERROR'}: ${err.message}`;
    if (String(err.message || '').includes('MCP_HMAC_SECRET')) {
      detalle = 'Falta la variable MCP_HMAC_SECRET en Vercel.';
    } else if (err.code === 'ER_NO_SUCH_TABLE') {
      detalle = 'La tabla vinculacion_codigos no existe: ejecuta sql/003_vinculacion.sql en phpMyAdmin.';
    }
    return { ok: false, error: 'No se pudo generar el código. Intenta nuevamente.', detalle };
  }
}

/**
 * Canjea (una sola vez) un código vigente. Devuelve el usuario dueño o null.
 * Es idempotente para el MISMO chat: si Telegram reintenta la entrega del mensaje
 * (timeout/cold start), el segundo intento desde el mismo chat también tiene éxito.
 */
export async function canjearCodigoVinculacion(
  codigo: string,
  canal: 'TELEGRAM' | 'WHATSAPP',
  identificador: string,
  tipo: TipoVinculo = 'USUARIO'
): Promise<{ usuario: string; nombre: string } | null> {
  const p = getMySqlPool();
  const limpio = normalizarCodigoVinculacion(codigo);
  if (!p || limpio.length !== 8) return null;

  // Quién lo canjeó (cabe en canal_usado VARCHAR(30))
  const usadoPor = `${canal}:${String(identificador || '')}`.substring(0, 30);

  try {
    await ensureVinculoTable(p);
    const h = hashCodigoVinculacion(limpio, tipo);
    await p.execute(
      `UPDATE vinculacion_codigos SET usado = 1, canal_usado = ?
       WHERE codigo_hash = ? AND usado = 0 AND expira > CURRENT_TIMESTAMP`,
      [usadoPor, h]
    );

    // Válido si este chat lo canjeó ahora o en un reintento reciente (antes de su vencimiento)
    const [rows]: any = await p.execute(
      `SELECT usuario, nombre FROM vinculacion_codigos
       WHERE codigo_hash = ? AND usado = 1 AND canal_usado = ? AND expira > CURRENT_TIMESTAMP
       LIMIT 1`,
      [h, usadoPor]
    );
    if (!rows?.[0]) return null;
    const esDespachador = String(rows[0].usuario).startsWith(PREFIJO_DESPACHADOR);
    if (esDespachador !== (tipo === 'DESPACHADOR')) return null;
    return { usuario: rows[0].usuario, nombre: rows[0].nombre || rows[0].usuario };
  } catch (err: any) {
    console.error('Error canjeando código de vinculación:', err.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Coordinadores por cliente
// Cada alerta de un viaje se envía a los coordinadores asignados a su cliente
// (a su Telegram vinculado). Si el cliente no tiene coordinador, se avisa a todos.
// ---------------------------------------------------------------------------

let coordinadoresTableReady = false;

async function ensureCoordinadoresTable(p: Pool): Promise<void> {
  if (coordinadoresTableReady) return;
  await crearTablaSiPermitido(p, `
    CREATE TABLE IF NOT EXISTS coordinadores_cliente (
      id INT AUTO_INCREMENT PRIMARY KEY,
      cliente VARCHAR(150) NOT NULL,
      usuario_controlt VARCHAR(120) NOT NULL,
      creado_por VARCHAR(120) NULL,
      creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_cliente_usuario (cliente, usuario_controlt),
      INDEX idx_coord_cliente (cliente)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  coordinadoresTableReady = true;
}

function normalizarCliente(c: string): string {
  return String(c || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export interface CoordinadorCliente {
  id: number;
  cliente: string;
  usuario: string;
  nombre: string;
  telegramVinculado: boolean;
}

export async function listarCoordinadores(): Promise<CoordinadorCliente[]> {
  const p = getMySqlPool();
  if (!p) return [];
  await ensureCoordinadoresTable(p);
  const [rows]: any = await p.execute(`
    SELECT c.id, c.cliente, c.usuario_controlt AS usuario,
           COALESCE(r.nombre, c.usuario_controlt) AS nombre,
           EXISTS(
             SELECT 1 FROM usuarios_controlt_sesiones s
             WHERE LOWER(s.usuario_controlt) = LOWER(c.usuario_controlt) AND s.canal = 'TELEGRAM' AND s.activo = 1
           ) AS telegram
    FROM coordinadores_cliente c
    LEFT JOIN usuarios_controlt_registro r ON LOWER(r.usuario_controlt) = LOWER(c.usuario_controlt)
    ORDER BY c.cliente, nombre
  `);
  return (rows || []).map((r: any) => ({
    id: Number(r.id),
    cliente: r.cliente,
    usuario: r.usuario,
    nombre: r.nombre,
    telegramVinculado: Boolean(Number(r.telegram)),
  }));
}

export async function agregarCoordinador(cliente: string, usuario: string, creadoPor: string): Promise<void> {
  const p = getMySqlPool();
  if (!p) throw new Error('Base de datos no disponible.');
  await ensureCoordinadoresTable(p);
  await p.execute(
    `INSERT IGNORE INTO coordinadores_cliente (cliente, usuario_controlt, creado_por) VALUES (?, ?, ?)`,
    [normalizarCliente(cliente), usuario.trim().toLowerCase(), creadoPor]
  );
}

export async function eliminarCoordinador(id: number): Promise<void> {
  const p = getMySqlPool();
  if (!p) throw new Error('Base de datos no disponible.');
  await ensureCoordinadoresTable(p);
  await p.execute(`DELETE FROM coordinadores_cliente WHERE id = ?`, [id]);
}

/** Chat IDs de Telegram de los coordinadores asignados al cliente (solo usuarios activos y vinculados). */
export async function obtenerChatsCoordinadores(cliente: string): Promise<string[]> {
  const p = getMySqlPool();
  if (!p || !cliente) return [];
  try {
    await ensureCoordinadoresTable(p);
    const [rows]: any = await p.execute(
      `SELECT DISTINCT s.identificador_canal AS chat
       FROM coordinadores_cliente c
       JOIN usuarios_controlt_sesiones s
         ON LOWER(s.usuario_controlt) = LOWER(c.usuario_controlt) AND s.canal = 'TELEGRAM' AND s.activo = 1
       LEFT JOIN usuarios_controlt_registro r ON LOWER(r.usuario_controlt) = LOWER(c.usuario_controlt)
       WHERE c.cliente = ? AND COALESCE(r.estado, 'ACTIVO') = 'ACTIVO'`,
      [normalizarCliente(cliente)]
    );
    return (rows || []).map((r: any) => String(r.chat)).filter(Boolean);
  } catch (err: any) {
    console.warn('[Coordinadores] No se pudo consultar coordinadores:', err.code || err.message);
    return [];
  }
}

/** Clientes con viajes vigentes (para asignar coordinadores). */
export async function listarClientesActivos(): Promise<string[]> {
  const p = getMySqlPool();
  if (!p) return [];
  try {
    const [rows]: any = await p.execute(
      `SELECT DISTINCT UPPER(TRIM(cliente)) AS cliente FROM viajes
       WHERE actualizado_en >= (CURRENT_TIMESTAMP - INTERVAL 1 DAY) AND cliente IS NOT NULL AND cliente <> ''
       ORDER BY cliente`
    );
    return (rows || []).map((r: any) => String(r.cliente));
  } catch {
    return [];
  }
}
