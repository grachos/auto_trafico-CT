-- Detenciones y trazabilidad (1.3, 2.1, 2.3): posición de cada viaje entre ciclos y eventos de detención / sin GPS.
-- Las fechas (gps_en, quieto_desde, inicio, fin) se guardan en UTC.

CREATE TABLE IF NOT EXISTS posicion_viaje (
  id_monitoreo VARCHAR(30) NOT NULL PRIMARY KEY,
  nro_viaje VARCHAR(20) NULL,
  placa VARCHAR(10) NULL,
  latitud DOUBLE NOT NULL,
  longitud DOUBLE NOT NULL,
  gps_en DATETIME NOT NULL,
  quieto_desde DATETIME NULL,
  quieto_lat DOUBLE NULL,
  quieto_lon DOUBLE NULL,
  movido_en DATETIME NULL,
  actualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS eventos_detencion (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tipo VARCHAR(20) NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'ABIERTO',
  id_monitoreo VARCHAR(30) NOT NULL,
  nro_viaje VARCHAR(20) NULL,
  placa VARCHAR(10) NULL,
  conductor VARCHAR(150) NULL,
  telefono VARCHAR(30) NULL,
  cliente VARCHAR(150) NULL,
  latitud DOUBLE NULL,
  longitud DOUBLE NULL,
  ubicacion VARCHAR(255) NULL,
  zona VARCHAR(150) NULL,
  inicio DATETIME NOT NULL,
  fin DATETIME NULL,
  duracion_min INT NULL,
  detalle VARCHAR(255) NULL,
  notificado TINYINT(1) NOT NULL DEFAULT 0,
  creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ed_estado (estado, tipo),
  INDEX idx_ed_viaje (id_monitoreo, tipo),
  INDEX idx_ed_placa (placa, tipo, inicio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Viajes que el resumen muestra «en tránsito» pero ControlT ya tiene finalizados (reports-api AllFinished)
CREATE TABLE IF NOT EXISTS viajes_finalizados (
  nro_viaje VARCHAR(20) NOT NULL PRIMARY KEY,
  finalizado TINYINT(1) NOT NULL DEFAULT 0,
  consultado TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
