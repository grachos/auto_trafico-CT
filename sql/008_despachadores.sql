-- Despachador de cada viaje (DetailsAlarm.username de ControlT) y Telegram que recibe sus alertas.
-- Los despachadores NO son usuarios de ToCIE: su chat solo recibe avisos.
CREATE TABLE IF NOT EXISTS viajes_despachador (
  id_monitoreo VARCHAR(30) NOT NULL PRIMARY KEY,
  nro_viaje VARCHAR(20) NULL,
  despachador VARCHAR(60) NULL,
  consultado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_vd_despachador (despachador)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS despachadores_telegram (
  despachador VARCHAR(60) NOT NULL,
  chat_id VARCHAR(40) NOT NULL,
  nombre_chat VARCHAR(150) NULL,
  creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (despachador, chat_id),
  INDEX idx_dt_chat (chat_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
