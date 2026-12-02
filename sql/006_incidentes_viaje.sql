-- =====================================================================
-- Requerimientos 1.2 / 2.4 - Seguimiento de citas de descargue
-- Ejecutar UNA vez en phpMyAdmin (Hostinger) - base u279856486_control_T
-- =====================================================================
CREATE TABLE IF NOT EXISTS incidentes_viaje (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tipo VARCHAR(20) NOT NULL,              -- PERDIDA_CITA | RIESGO_CITA
  id_monitoreo VARCHAR(30) NULL,
  nro_viaje VARCHAR(20) NOT NULL,
  placa VARCHAR(10) NOT NULL,
  cliente VARCHAR(150) NULL,
  conductor VARCHAR(150) NULL,
  telefono VARCHAR(30) NULL,
  destino VARCHAR(200) NULL,
  eta_texto VARCHAR(255) NULL,
  estado VARCHAR(15) NOT NULL DEFAULT 'ABIERTO',   -- ABIERTO | JUSTIFICADO | CERRADO
  abierto_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  ultimo_aviso TIMESTAMP NULL DEFAULT NULL,
  avisos INT NOT NULL DEFAULT 0,
  justificacion TEXT NULL,
  justificado_por VARCHAR(120) NULL,
  justificado_en TIMESTAMP NULL DEFAULT NULL,
  cerrado_en TIMESTAMP NULL DEFAULT NULL,
  motivo_cierre VARCHAR(255) NULL,
  cita_programada VARCHAR(20) NULL,
  eta_estimada VARCHAR(20) NULL,
  retraso_min INT NULL,
  INDEX idx_inc_estado (estado, tipo),
  INDEX idx_inc_viaje (nro_viaje)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SHOW TABLES LIKE 'incidentes_viaje';
