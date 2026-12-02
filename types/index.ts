export type SemaforoETA = 'A_TIEMPO' | 'TARDE' | 'TOLERANCIA' | 'SIN_CALCULO';

export type PrioridadAlarma = 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAJA';

export interface Viaje {
  id: string;
  nroViaje: string;
  placa: string;
  conductor: string;
  telefono?: string;
  cliente: string;
  origen: string;
  destino: string;
  citaProgramada: string;
  etaEstimada: string;
  semaforoETA: SemaforoETA;
  porcentajeRuta: number;
  velocidadKmh: number;
  ubicacion: string;
  ultimoEvento: string;
  novedadResumen?: string;
  estadoViaje: 'En Transíto' | 'Iniciado' | 'Descargando' | 'Completado';
  /** ID de monitoreo de ControlT (id_monitoring_order). */
  idMonitoreo?: string;
  /** Última novedad registrada en el viaje (campo novelty de ControlT). */
  novedadActual?: string;
  /** Texto de ETA al destino que calcula ControlT (appointment_fulfillment). */
  etaTexto?: string;
  /** Sitio de entrega (destiny_location_name). */
  destinoLugar?: string;
  /** Último reporte GPS (ISO). */
  ultimoReporteGps?: string;
  latitud?: number;
  longitud?: number;
}

export interface Alarma {
  id: string;
  prioridad: PrioridadAlarma;
  evento: string;
  nroViaje: string;
  placa: string;
  conductor: string;
  telefono?: string;
  cliente: string;
  fechaHora: string;
  ubicacion: string;
  velocidadKmh: number;
  semaforoETA: SemaforoETA;
  ultimoEventoResumen: string;
  estado: 'PENDIENTE' | 'ATENDIDA';
  novedadAplicada?: string;
  comentarioRegistrado?: string;
  atendidaPor?: string;
  fechaAtencion?: string;
  /** Datos del viaje asociado (las alarmas de ControlT no traen semáforo ni estado del viaje). */
  idMonitoreo?: string;
  estadoViaje?: string;
  novedadViaje?: string;
  /** Motivos por los que NO se puede atender automáticamente (vacío = cumple las condiciones estáticas). */
  motivosNoAutomatica?: string[];
}

export interface ResumenMetricas {
  totalViajes: number;
  aTiempo: number;
  tarde: number;
  tolerancia: number;
  sinCalculo: number;
  totalAlarmas: number;
  alarmasCriticas: number;
  alarmasAltas: number;
  alarmasBajas: number;
  alarmasAtendidasHoy: number;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'agent' | 'system';
  text: string;
  timestamp: string;
  actionTaken?: {
    type: 'ATTEND_SINGLE' | 'ATTEND_BATCH' | 'GENERATE_REPORT' | 'FILTER' | 'PAGINATION_AVAILABLE';
    summary: string;
    affectedCount?: number;
    details?: any;
    pagination?: {
      busqueda?: string;
      filtroSemaforo?: string;
      paginaActual: number;
      proximaPagina: number | null;
      total: number;
      totalPaginas: number;
    };
  };
}

