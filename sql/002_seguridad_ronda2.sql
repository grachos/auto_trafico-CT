-- =====================================================================
-- Seguridad ronda 2 - ejecutar UNA vez en phpMyAdmin (Hostinger)
-- Base de datos: u279856486_control_T
-- =====================================================================

-- 1) Borrar tokens de ControlT guardados en texto plano.
--    La app ya no los guarda ni los necesita; las sesiones siguen activas.
UPDATE usuarios_controlt_sesiones SET token_controlt = NULL WHERE token_controlt IS NOT NULL;

-- 2) Eliminar códigos OAuth antiguos (flujo legado ya retirado, contenían tokens).
DELETE FROM usuarios_controlt_sesiones WHERE canal = 'OAUTH_CODE';

-- 3) Tabla de idempotencia de atención de alarmas.
--    (La app también la crea sola si no existe; este paso es por si acaso.)
CREATE TABLE IF NOT EXISTS alarmas_atencion_lock (
  alarma_id VARCHAR(64) NOT NULL PRIMARY KEY,
  claim_id CHAR(32) NOT NULL,
  usuario VARCHAR(120) NULL,
  estado ENUM('EN_PROCESO','OK','FALLIDA') NOT NULL DEFAULT 'EN_PROCESO',
  intentos INT NOT NULL DEFAULT 1,
  creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  actualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_lock_estado (estado, actualizado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Verificación: debe devolver 0
SELECT COUNT(*) AS tokens_restantes FROM usuarios_controlt_sesiones WHERE token_controlt IS NOT NULL;
