-- =====================================================================
-- Coordinadores por cliente (destino de las alertas de cada viaje)
-- Ejecutar UNA vez en phpMyAdmin (Hostinger) - base u279856486_control_T
-- =====================================================================
CREATE TABLE IF NOT EXISTS coordinadores_cliente (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cliente VARCHAR(150) NOT NULL,
  usuario_controlt VARCHAR(120) NOT NULL,
  creado_por VARCHAR(120) NULL,
  creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_cliente_usuario (cliente, usuario_controlt),
  INDEX idx_coord_cliente (cliente)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SHOW TABLES LIKE 'coordinadores_cliente';
