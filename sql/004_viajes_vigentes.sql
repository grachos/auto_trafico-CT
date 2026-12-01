-- =====================================================================
-- Ronda 4 - Datos reales o nada
-- Ejecutar UNA vez en phpMyAdmin (Hostinger) - base u279856486_control_T
-- =====================================================================

-- 1) Columnas que usa la sincronización del cron (no hace nada si ya existen; MariaDB)
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS telefono VARCHAR(30) NULL;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;
ALTER TABLE viajes ADD INDEX IF NOT EXISTS idx_viajes_actualizado (actualizado_en);

-- 2) Limpieza: viajes que ya no reporta ControlT (incluye filas de demostración
--    que el cron pudo haber guardado cuando ControlT no respondía)
DELETE FROM viajes WHERE actualizado_en < (CURRENT_TIMESTAMP - INTERVAL 2 HOUR);

-- 3) Verificación: viajes vigentes (debe coincidir aprox. con los viajes activos en ControlT
--    después del siguiente ciclo del cron)
SELECT COUNT(*) AS viajes_vigentes FROM viajes;
