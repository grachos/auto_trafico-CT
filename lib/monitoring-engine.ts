import { controltClient, isAttendSuccess, isDuplicateAttend } from '@/lib/controlt-service';
import { obtenerResumenViajesCompleto, obtenerAlarmasPendientesCompleto, mapViajeControlT, atenderLoteATiempoReal } from '@/lib/fleet-repository';
import { procesarIncidentesCita } from '@/lib/incidentes';
import { notificarViaje } from '@/lib/notificaciones';
import { sincronizarDespachadores } from '@/lib/despachadores';
import { procesarDetenciones, type ResumenDetenciones } from '@/lib/detenciones';
import {
  getMySqlPool,
  getAllConfiguracion,
  setConfiguracion,
  fueAlertaNotificadaRecientemente,
  registrarAlertaNotificada,
  registrarAuditoriaDB,
} from '@/lib/db';

export interface AnomaliaCritica {
  tipo: 'FUERA_DE_RUTA' | 'ZONA_PROHIBIDA' | 'EXCESO_VELOCIDAD' | 'RETRASO_CRITICO';
  /** ID de monitoreo del viaje: se usa para avisar a su despachador. */
  idMonitoreo?: string;
  placa: string;
  nroViaje: string;
  conductor: string;
  telefono: string;
  cliente: string;
  velocidadKmh: number;
  ubicacion: string;
  descripcion: string;
  fechaHora: string;
}

export interface CicloMonitoreoResult {
  timestamp: string;
  pilotoSeguimientoActivo: boolean;
  alertasSeguridadActivas: boolean;
  pilotoAutomaticoActivo?: boolean; // Compatibilidad retroactiva
  totalViajesSincronizados: number;
  totalAlarmasSincronizadas: number;
  alarmasAtendidasAutomaticamente: number;
  anomaliasCriticasDetectadas: number;
  alertasNotificadasTelegram: number;
  detallesAtenciones: Array<{ placa: string; viaje: string; evento: string }>;
  detallesAnomalias: AnomaliaCritica[];
  controltDisponible?: boolean;
  omitido?: string;
  descargaControlT?: {
    viajesDeclarados: number | null;
    viajesRecibidos: number;
    alarmasDeclaradas: number | null;
    alarmasRecibidas: number;
    descargaCompleta: boolean;
  };
  candidatasPiloto?: number;
  alarmasOmitidasPiloto?: Array<{ placa: string; viaje: string; motivo: string }>;
  /** Atenciones del piloto que ControlT no confirmó, con lo que respondió. */
  alarmasRechazadasPiloto?: Array<{ placa: string; viaje: string; motivo: string }>;
  incidentesCita?: { abiertos: number; nuevos: number; recordatorios: number; cerrados: number };
  despachadores?: { conocidos: number; consultados: number; nuevos: number; pendientes: number };
  detenciones?: ResumenDetenciones;
}

/**
 * Ejecuta el ciclo integral de monitoreo inteligente y piloto automático de ToCIE
 */
export async function ejecutarCicloMonitoreoInteligente(): Promise<CicloMonitoreoResult> {
  const timestamp = new Date().toISOString();
  const config = await getAllConfiguracion();
  const pilotoSeguimientoActivo = (config.piloto_seguimiento || config.piloto_automatico) === 'ACTIVO';
  const alertasSeguridadActivas = config.alertas_seguridad === 'ACTIVO' || config.alertas_telegram === '1';
  const umbralVelocidad = Number(config.umbral_velocidad_kmh) || 80;

  const resultado: CicloMonitoreoResult = {
    timestamp,
    pilotoSeguimientoActivo,
    alertasSeguridadActivas,
    pilotoAutomaticoActivo: pilotoSeguimientoActivo,
    totalViajesSincronizados: 0,
    totalAlarmasSincronizadas: 0,
    alarmasAtendidasAutomaticamente: 0,
    anomaliasCriticasDetectadas: 0,
    alertasNotificadasTelegram: 0,
    detallesAtenciones: [],
    detallesAnomalias: [],
  };

  const pool = getMySqlPool();

  // 1. Obtener viajes y alarmas EN VIVO de ControlT.
  //    Regla: datos reales o nada. Si ControlT no responde NO se usan datos de ejemplo:
  //    se omite el ciclo para no sincronizar ni alertar sobre información falsa.
  const resumenViajes = await obtenerResumenViajesCompleto();
  const viajesCrudos = resumenViajes ? resumenViajes.result : null;
  const resumenAlarmas = await obtenerAlarmasPendientesCompleto();
  const alarmasCrudas = resumenAlarmas ? resumenAlarmas.result : null;
  const rawTrips: any[] = viajesCrudos || [];
  const rawAlarms: any[] = alarmasCrudas || [];
  resultado.controltDisponible = viajesCrudos !== null || alarmasCrudas !== null;
  // Control de paginación: lo que ControlT declara (info.count) frente a lo recibido
  resultado.descargaControlT = {
    viajesDeclarados: resumenViajes ? resumenViajes.info.count : null,
    viajesRecibidos: viajesCrudos ? viajesCrudos.length : 0,
    alarmasDeclaradas: resumenAlarmas ? resumenAlarmas.info.count : null,
    alarmasRecibidas: alarmasCrudas ? alarmasCrudas.length : 0,
    descargaCompleta: Boolean(resumenViajes?.completo && resumenAlarmas?.completo),
  };

  if (!resultado.controltDisponible) {
    resultado.omitido = 'ControlT no está configurado o no respondió; ciclo omitido (sin datos de ejemplo).';
    console.warn('[Monitoreo] ' + resultado.omitido);
    return resultado;
  }

  resultado.totalViajesSincronizados = rawTrips.length;
  resultado.totalAlarmasSincronizadas = rawAlarms.length;

  // 2. Sincronización en MySQL de los viajes (snapshot usado por reportes y consultas).
  //    actualizado_en se fuerza en cada ciclo para poder distinguir viajes vigentes de finalizados.
  if (pool && rawTrips.length > 0) {
    for (const r of rawTrips) {
      try {
        const v = mapViajeControlT(r);
        await pool.execute(
          `INSERT INTO viajes 
           (id, nro_viaje, placa, conductor, telefono, cliente, origen, destino, semaforo_eta, porcentaje_ruta, velocidad_kmh, ubicacion, ultimo_evento, actualizado_en)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON DUPLICATE KEY UPDATE 
           placa = VALUES(placa),
           conductor = VALUES(conductor),
           telefono = VALUES(telefono),
           semaforo_eta = VALUES(semaforo_eta),
           porcentaje_ruta = VALUES(porcentaje_ruta),
           velocidad_kmh = VALUES(velocidad_kmh),
           ubicacion = VALUES(ubicacion),
           ultimo_evento = VALUES(ultimo_evento),
           actualizado_en = CURRENT_TIMESTAMP`,
          [
            v.id.substring(0, 36),
            v.nroViaje.substring(0, 20),
            v.placa.substring(0, 10),
            v.conductor.substring(0, 120),
            (v.telefono || '').substring(0, 30) || null,
            v.cliente.substring(0, 120),
            v.origen.substring(0, 80),
            v.destino.substring(0, 80),
            v.semaforoETA,
            v.porcentajeRuta,
            v.velocidadKmh,
            v.ubicacion,
            v.ultimoEvento,
          ]
        );
      } catch (e: any) {
        console.warn('[Monitoreo] No se pudo sincronizar un viaje:', e.code || e.message);
      }
    }

    // Limpieza: viajes que ControlT dejó de reportar hace más de 7 días (finalizados)
    try {
      await pool.execute(`DELETE FROM viajes WHERE actualizado_en < (CURRENT_TIMESTAMP - INTERVAL 7 DAY)`);
    } catch (e: any) {
      console.warn('[Monitoreo] No se pudo limpiar viajes antiguos:', e.code || e.message);
    }
  }

  // =========================================================================
  // RUTINA A: PILOTO DE SEGUIMIENTO (Solo si el Administrador lo activó)
  // =========================================================================
  if (pilotoSeguimientoActivo) {
    // Requerimiento 1.1: misma regla que el botón de lote del tablero (verde, En tránsito,
    // novedad distinta de falla mecánica y vehículo en movimiento según GPS en vivo).
    try {
      const lote = await atenderLoteATiempoReal({
        usuario: 'Piloto Automático ToCIE',
        canal: 'PILOTO_AUTOMATICO',
        limite: 15,
        alarmasCrudas: rawAlarms,
        viajesCrudos: viajesCrudos,
      });
      resultado.alarmasAtendidasAutomaticamente = lote.atendidas.length;
      resultado.detallesAtenciones = lote.atendidas.map((a) => ({ placa: a.placa, viaje: a.nroViaje, evento: a.evento }));
      resultado.alarmasOmitidasPiloto = lote.omitidas.map((o) => ({ placa: o.alarma.placa, viaje: o.alarma.nroViaje, motivo: o.motivo }));
      resultado.candidatasPiloto = lote.candidatas;
      resultado.alarmasRechazadasPiloto = lote.rechazos.map((o) => ({ placa: o.alarma.placa, viaje: o.alarma.nroViaje, motivo: o.motivo }));
      if (lote.fallidas.length) console.warn(`[Piloto] ControlT rechazó ${lote.fallidas.length} atenciones`);
    } catch (err: any) {
      console.error('Error en piloto automático:', err.message);
    }
  }

  // Despachador de cada viaje (solo se consulta para viajes nuevos): destino de las alertas
  if (rawTrips.length > 0) {
    try {
      resultado.despachadores = await sincronizarDespachadores(rawTrips);
    } catch (err: any) {
      console.error('[Despachadores] Error sincronizando:', err.message);
    }
  }

  // =========================================================================
  // RUTINA C: SEGUIMIENTO DE CITAS DE DESCARGUE (requerimientos 1.2 y 2.4)
  // =========================================================================
  if (rawTrips.length > 0) {
    try {
      resultado.incidentesCita = await procesarIncidentesCita(rawTrips, Boolean(resumenViajes?.completo), alertasSeguridadActivas);
    } catch (err: any) {
      console.error('[Incidentes] Error procesando citas:', err.message);
    }
  }

  // =========================================================================
  // RUTINA D: DETENCIONES Y TRAZABILIDAD (requerimientos 1.3, 2.1 y 2.3)
  // =========================================================================
  if (rawTrips.length > 0) {
    try {
      resultado.detenciones = await procesarDetenciones(rawTrips, Boolean(resumenViajes?.completo), alertasSeguridadActivas);
    } catch (err: any) {
      console.error('[Detenciones] Error procesando:', err.message);
    }
  }

  // =========================================================================
  // RUTINA B: MOTOR DE SEGURIDAD Y ANOMALÍAS CRÍTICAS (Siempre activo)
  // =========================================================================
  const anomaliasEncontradas: AnomaliaCritica[] = [];

  // B.1. Escaneo en Cola de Alarmas
  for (const a of rawAlarms) {
    const prioridad = String(a.priority || a.priorityName || '').toUpperCase();
    const evento = String(a.alarm_name || a.eventName || a.event || '').toUpperCase();
    const placa = String(a.license_plate || a.vehiclePlate || '').toUpperCase().trim();
    const idMonitoreo = a.id_monitoring_order !== undefined && a.id_monitoring_order !== null ? String(a.id_monitoring_order) : undefined;
    const nroViaje = String(a.trip_number || a.tripNumber || 'N/A');
    const conductor = String(a.driver_name || a.driverName || 'Sin conductor');
    const telefono = String(a.driver_phone || a.driverPhone || a.telephone || '').trim();
    const cliente = String(a.company_customer_name || a.customerName || 'General');
    const velocidad = Number(a.speed || 0);
    const ubicacion = String(a.address || a.current_address_location || 'En ruta');

    if (!placa || placa === 'N/A') continue;

    // Caso: Fuera de Ruta o Crítica
    if (evento.includes('FUERA DE RUTA') || prioridad.includes('CRITIC') || evento.includes('PANICO') || evento.includes('PÁNICO')) {
      anomaliasEncontradas.push({
        idMonitoreo,
        tipo: 'FUERA_DE_RUTA',
        placa,
        nroViaje,
        conductor,
        telefono,
        cliente,
        velocidadKmh: velocidad,
        ubicacion,
        descripcion: `Alarma ${prioridad}: ${evento}. Vehículo fuera del corredor autorizado.`,
        fechaHora: new Date().toLocaleTimeString(),
      });
    }

    // Caso: Zona Prohibida
    if (evento.includes('ZONA PROHIBIDA') || evento.includes('PUNTO ROJO') || evento.includes('NO AUTORIZADA')) {
      anomaliasEncontradas.push({
        idMonitoreo,
        tipo: 'ZONA_PROHIBIDA',
        placa,
        nroViaje,
        conductor,
        telefono,
        cliente,
        velocidadKmh: velocidad,
        ubicacion,
        descripcion: `Ingreso o permanencia en zona de alto riesgo: ${evento}.`,
        fechaHora: new Date().toLocaleTimeString(),
      });
    }
  }

  // B.2. Escaneo en Telemetría de Viajes (Excesos de velocidad y eventos en tránsito)
  for (const v of rawTrips) {
    const placa = String(v.license_plate || v.vehiclePlate || '').toUpperCase().trim();
    const idMonitoreo = v.id_monitoring_order !== undefined && v.id_monitoring_order !== null ? String(v.id_monitoring_order) : undefined;
    const nroViaje = String(v.trip_number || v.tripNumber || 'N/A');
    const conductor = String(v.driver_name || v.driverName || 'Sin conductor');
    const telefono = String(v.driver_phone || v.driverPhone || v.telephone || '').trim();
    const cliente = String(v.company_customer_name || v.customerName || 'General');
    const velocidad = Number(v.speed || 0);
    const ubicacion = String(v.current_address_location || v.currentLocation || 'En ruta');

    if (!placa || placa === 'N/A') continue;

    // Caso: Exceso de velocidad
    if (velocidad > umbralVelocidad) {
      anomaliasEncontradas.push({
        idMonitoreo,
        tipo: 'EXCESO_VELOCIDAD',
        placa,
        nroViaje,
        conductor,
        telefono,
        cliente,
        velocidadKmh: velocidad,
        ubicacion,
        descripcion: `Exceso de velocidad registrado: ${velocidad} km/h (Límite configurado: ${umbralVelocidad} km/h).`,
        fechaHora: new Date().toLocaleTimeString(),
      });
    }

    // La permanencia en zona prohibida la controla la Rutina D (detenido > 5 min dentro de la zona).
  }

  // B.3. Deduplicación Anti-Spam y Despacho a Telegram
  resultado.anomaliasCriticasDetectadas = anomaliasEncontradas.length;

  for (const anomalia of anomaliasEncontradas) {
    // Si las alertas están en pausa, no se despachan ni se marcan como notificadas
    if (!alertasSeguridadActivas) {
      resultado.detallesAnomalias.push(anomalia);
      continue;
    }

    // Verificar si ya fue notificada en los últimos 60 minutos
    const yaNotificada = await fueAlertaNotificadaRecientemente(anomalia.placa, anomalia.tipo, 60);
    if (yaNotificada) {
      continue; // Evitar saturación si ya se le avisó al operador hace poco
    }

    resultado.detallesAnomalias.push(anomalia);

    const emojiTipo = 
      anomalia.tipo === 'FUERA_DE_RUTA' ? '🚨 FUERA DE RUTA / DESVÍO' :
      anomalia.tipo === 'ZONA_PROHIBIDA' ? '⛔ ZONA PROHIBIDA DETECTADA' :
      anomalia.tipo === 'EXCESO_VELOCIDAD' ? '⚡ EXCESO DE VELOCIDAD CRÍTICO' : '⚠️ ALERTA OPERATIVA';

    const mensajeTelegram = 
      `🚨 *ALERTA CRÍTICA DE TRÁFICO — ToCIE* 🚛\n\n` +
      `• *Severidad:* ${emojiTipo}\n` +
      `• *Vehículo:* \`${anomalia.placa}\` (Viaje \`${anomalia.nroViaje}\`)\n` +
      `• *Cliente:* ${anomalia.cliente}\n` +
      `• *Conductor:* ${anomalia.conductor}\n` +
      `• *Teléfono:* ${anomalia.telefono ? `\`${anomalia.telefono}\`` : 'Sin teléfono registrado en ControlT'}\n` +
      `• *Velocidad:* *${anomalia.velocidadKmh} km/h*\n` +
      `• *Ubicación:* ${anomalia.ubicacion}\n` +
      `• *Detalle:* _${anomalia.descripcion}_\n\n` +
      `⚠️ *Acción Requerida:* Llamar inmediatamente al conductor para verificar novedad.`;

    const mapsQuery = encodeURIComponent(`${anomalia.ubicacion}, Colombia`);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`;

    const cleanPhone = anomalia.telefono.replace(/[^0-9]/g, '');
    const waUrl = cleanPhone.length >= 10 ? `https://wa.me/57${cleanPhone.slice(-10)}` : undefined;

    const actionRow: any[] = [];
    if (waUrl) {
      actionRow.push({ text: `💬 WhatsApp: ${anomalia.telefono}`, url: waUrl });
    }
    actionRow.push({ text: '🗺️ Ver en Google Maps', url: mapsUrl });

    const keyboard: any[] = [
      actionRow,
      [
        { text: '🌐 Abrir Tablero ToCIE', url: 'https://auto-trafico-ct.vercel.app' },
      ],
    ];

    // Al despachador del viaje (solo aviso + WhatsApp/Maps); si no vinculó Telegram, a todos los usuarios con Telegram
    const resTelegram = await notificarViaje({ idMonitoreo: anomalia.idMonitoreo, cliente: anomalia.cliente, texto: mensajeTelegram, teclado: keyboard });
    if (resTelegram.enviados > 0) {
      resultado.alertasNotificadasTelegram++;

      // Guardar en la base de datos de alertas notificadas SOLO cuando se despachó con éxito
      await registrarAlertaNotificada({
        tipoEvento: anomalia.tipo,
        nroViaje: anomalia.nroViaje,
        placa: anomalia.placa,
        conductor: anomalia.conductor,
        telefono: anomalia.telefono,
        cliente: anomalia.cliente,
        velocidadKmh: anomalia.velocidadKmh,
        ubicacion: anomalia.ubicacion,
        descripcion: anomalia.descripcion,
        canalNotificado: 'TELEGRAM',
      });
    }
  }

  try {
    const horaCol = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
    await setConfiguracion('ultimo_cron_ejecutado', horaCol, 'Hostinger Cron');
  } catch (e) {}

  return resultado;
}

