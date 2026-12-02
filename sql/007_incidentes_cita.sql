-- =====================================================================
-- Citas de descargue: guarda la cita programada, la ETA y el retraso exacto
-- Ejecutar UNA vez en phpMyAdmin (Hostinger) - base u279856486_control_T
-- (La app intenta agregarlas sola; este script es por si el usuario de BD no tiene permiso ALTER.)
-- =====================================================================
ALTER TABLE incidentes_viaje ADD COLUMN IF NOT EXISTS cita_programada VARCHAR(20) NULL;
ALTER TABLE incidentes_viaje ADD COLUMN IF NOT EXISTS eta_estimada VARCHAR(20) NULL;
ALTER TABLE incidentes_viaje ADD COLUMN IF NOT EXISTS retraso_min INT NULL;

SHOW COLUMNS FROM incidentes_viaje;
