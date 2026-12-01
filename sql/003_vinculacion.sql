-- =====================================================================
-- Ronda 3 - Códigos de vinculación Telegram/WhatsApp
-- Ejecutar UNA vez en phpMyAdmin (Hostinger) - base u279856486_control_T
-- =====================================================================
CREATE TABLE IF NOT EXISTS vinculacion_codigos (
  codigo_hash CHAR(64) NOT NULL PRIMARY KEY,
  usuario VARCHAR(120) NOT NULL,
  nombre VARCHAR(150) NULL,
  expira DATETIME NOT NULL,
  usado TINYINT(1) NOT NULL DEFAULT 0,
  canal_usado VARCHAR(30) NULL,
  creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_vinc_usuario (usuario, creado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Verificación: debe listar la tabla
SHOW TABLES LIKE 'vinculacion_codigos';
