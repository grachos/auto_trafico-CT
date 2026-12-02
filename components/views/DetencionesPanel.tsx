'use client';

import React from 'react';
import { Plate } from '@/components/ui/Plate';
import { Clock, MapPin } from 'lucide-react';

export interface EventoDetencion {
  id: number;
  tipo: 'DETENCION_PROHIBIDA' | 'SIN_GPS';
  nroViaje: string;
  placa: string;
  conductor: string;
  telefono: string;
  cliente: string;
  latitud: number | null;
  longitud: number | null;
  ubicacion: string;
  zona: string | null;
  inicio: string;
  duracionMin: number;
}

export function duracion(min: number): string {
  const m = Math.max(0, Math.round(Math.abs(min)));
  if (m >= 1440) return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${m} min`;
}

const hora = (iso: string) =>
  iso ? new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';

/**
 * Requerimientos 1.3 y 2.1: vehículos detenidos más de 5 min en zonas prohibidas y vehículos en tránsito
 * que dejaron de reportar posición. Se cierran solos cuando el vehículo reanuda la marcha o vuelve a reportar.
 */
export function DetencionesPanel({ eventos }: { eventos: EventoDetencion[] }) {
  if (eventos.length === 0) return null;
  const prohibidas = eventos.filter((e) => e.tipo === 'DETENCION_PROHIBIDA');
  const sinGps = eventos.filter((e) => e.tipo === 'SIN_GPS');

  const fila = (e: EventoDetencion) => (
    <li key={e.id} className="px-4 py-3 sm:px-5">
      <div className="grid gap-3 md:grid-cols-[auto_1fr_auto] md:items-center">
        <div className="flex items-center gap-3">
          <span className="h-9 w-1 rounded-full" style={{ background: e.tipo === 'DETENCION_PROHIBIDA' ? '#B42318' : '#7A8A7D' }} aria-hidden />
          <Plate placa={e.placa} />
        </div>
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-[#263028]">
            {e.tipo === 'DETENCION_PROHIBIDA' ? `Detenido en ${e.zona || 'zona prohibida'}` : 'Sin reportar posición'}
            <span className="ml-2 font-normal text-[#5F7663]">{e.cliente}</span>
          </p>
          <p className="mt-0.5 text-[13px] text-[#4F5A51]">
            Viaje {e.nroViaje}
            {e.conductor && <span className="ml-3">{e.conductor}</span>}
            {e.telefono && (
              <a href={`tel:${e.telefono.replace(/[^0-9]/g, '')}`} className="ml-3 text-[#4B5E4F] underline-offset-2 hover:underline">
                {e.telefono}
              </a>
            )}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-4 text-[13px] text-[#4F5A51]">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              {e.tipo === 'DETENCION_PROHIBIDA' ? 'Detenido desde' : 'Último reporte'} {hora(e.inicio)} · hace {duracion(e.duracionMin)}
            </span>
            {e.ubicacion && <span>{e.ubicacion}</span>}
          </p>
        </div>
        <div className="md:text-right">
          {e.latitud !== null && e.longitud !== null && (
            <a
              href={`https://www.google.com/maps?q=${e.latitud},${e.longitud}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#5F7663] px-3 py-1.5 text-[14px] font-medium text-[#263028] hover:bg-[#E8EFE9]"
            >
              <MapPin className="h-4 w-4" aria-hidden /> Ver en mapa
            </a>
          )}
        </div>
      </div>
    </li>
  );

  return (
    <section aria-labelledby="detenciones-titulo" className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <h2 id="detenciones-titulo" className="text-[15px] font-semibold text-[#263028]">
          Detenciones y GPS
        </h2>
        <p className="text-[13px] text-[#5F7663]">
          {prohibidas.length} {prohibidas.length === 1 ? 'vehículo detenido' : 'vehículos detenidos'} en zona prohibida y {sinGps.length}{' '}
          sin reportar posición. Desaparecen solos cuando el vehículo arranca o vuelve a reportar.
        </p>
      </div>
      <ul className="divide-y divide-[#E8EFE9]">{[...prohibidas, ...sinGps].map(fila)}</ul>
    </section>
  );
}
