'use client';

import React, { useMemo, useState } from 'react';
import type { Alarma, PrioridadAlarma } from '@/types';
import { Plate } from '@/components/ui/Plate';
import { SemaforoChip } from '@/components/ui/Semaforo';
import { Phone, MapPin, Gauge, CheckCircle2, AlertTriangle } from 'lucide-react';

const ORDEN_PRIORIDAD: PrioridadAlarma[] = ['CRITICA', 'ALTA', 'MEDIA', 'BAJA'];
const PRIORIDAD: Record<PrioridadAlarma, { etiqueta: string; color: string }> = {
  CRITICA: { etiqueta: 'Crítica', color: '#B42318' },
  ALTA: { etiqueta: 'Alta', color: '#C08A1E' },
  MEDIA: { etiqueta: 'Media', color: '#5F7663' },
  BAJA: { etiqueta: 'Baja', color: '#8A968C' },
};

/** Una alarma se puede cerrar desde aquí solo si es llamada de seguimiento de un viaje a tiempo. */
export function esAtendibleDesdeConsola(a: Alarma): boolean {
  return a.semaforoETA === 'A_TIEMPO' && /SEGUIMIENTO/i.test(a.evento);
}

interface Props {
  alarmas: Alarma[];
  disponible: boolean;
  procesando: string | null; // id de alarma en proceso o 'LOTE'
  onAtender: (a: Alarma) => void;
  onAtenderLote: () => void;
}

export function AlarmInbox({ alarmas, disponible, procesando, onAtender, onAtenderLote }: Props) {
  const [filtro, setFiltro] = useState<'TODAS' | PrioridadAlarma>('TODAS');

  const ordenadas = useMemo(
    () => [...alarmas].sort((a, b) => ORDEN_PRIORIDAD.indexOf(a.prioridad) - ORDEN_PRIORIDAD.indexOf(b.prioridad)),
    [alarmas]
  );
  const visibles = filtro === 'TODAS' ? ordenadas : ordenadas.filter((a) => a.prioridad === filtro);
  const atendibles = alarmas.filter(esAtendibleDesdeConsola).length;
  const conteo = (p: PrioridadAlarma) => alarmas.filter((a) => a.prioridad === p).length;

  return (
    <section aria-labelledby="cola-titulo" className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <div>
          <h2 id="cola-titulo" className="text-[15px] font-semibold text-[#263028]">
            Alarmas pendientes en ControlT
          </h2>
          <p className="text-[13px] text-[#5F7663]">
            {disponible ? `${alarmas.length} por revisar` : 'Sin conexión con ControlT: la cola no está disponible.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onAtenderLote}
          disabled={!disponible || atendibles === 0 || procesando !== null}
          className="inline-flex items-center gap-2 rounded-md bg-[#263028] px-3.5 py-2 text-[14px] font-medium text-white hover:bg-[#39473C] disabled:cursor-not-allowed disabled:opacity-50"
          title="Cierra con la novedad «En ruta» las llamadas de seguimiento de vehículos a tiempo"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden />
          {procesando === 'LOTE' ? 'Atendiendo…' : `Atender seguimientos a tiempo (${atendibles})`}
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5 px-4 pt-3 sm:px-5" role="group" aria-label="Filtrar por prioridad">
        {(['TODAS', ...ORDEN_PRIORIDAD] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setFiltro(p)}
            aria-pressed={filtro === p}
            className={`rounded-full border px-3 py-1 text-[13px] ${
              filtro === p ? 'border-[#263028] bg-[#263028] text-white' : 'border-[#D2DFD4] text-[#39473C] hover:bg-[#F7F9F7]'
            }`}
          >
            {p === 'TODAS' ? `Todas (${alarmas.length})` : `${PRIORIDAD[p].etiqueta} (${conteo(p)})`}
          </button>
        ))}
      </div>

      {visibles.length === 0 ? (
        <p className="px-5 py-10 text-center text-[14px] text-[#5F7663]">
          {disponible ? 'No hay alarmas pendientes con este filtro.' : 'Revisa la conexión con ControlT y pulsa Actualizar.'}
        </p>
      ) : (
        <ul className="divide-y divide-[#E8EFE9]">
          {visibles.map((a) => {
            const atendible = esAtendibleDesdeConsola(a);
            const tel = (a.telefono || '').replace(/[^0-9]/g, '');
            return (
              <li key={a.id} className="grid grid-cols-1 gap-3 px-4 py-3.5 sm:px-5 md:grid-cols-[auto_1fr_auto] md:items-center">
                <div className="flex items-center gap-3">
                  <span className="h-9 w-1 rounded-full" style={{ background: PRIORIDAD[a.prioridad].color }} aria-hidden />
                  <Plate placa={a.placa} />
                </div>

                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-[#263028]">
                    {a.evento}
                    <span className="ml-2 font-normal text-[#5F7663]">{PRIORIDAD[a.prioridad].etiqueta}</span>
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#4F5A51]">
                    <span>Viaje {a.nroViaje}</span>
                    <span>{a.conductor}</span>
                    {tel.length >= 10 && (
                      <a href={`tel:${tel}`} className="inline-flex items-center gap-1 text-[#4B5E4F] underline-offset-2 hover:underline">
                        <Phone className="h-3.5 w-3.5" aria-hidden /> {a.telefono}
                      </a>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Gauge className="h-3.5 w-3.5" aria-hidden /> {a.velocidadKmh} km/h
                    </span>
                    <SemaforoChip estado={a.semaforoETA} />
                  </p>
                  <p className="mt-0.5 flex items-start gap-1 truncate text-[13px] text-[#5F7663]">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{a.ubicacion}</span>
                  </p>
                </div>

                <div className="md:text-right">
                  {atendible ? (
                    <button
                      type="button"
                      onClick={() => onAtender(a)}
                      disabled={procesando !== null}
                      className="rounded-md border border-[#5F7663] px-3 py-1.5 text-[14px] font-medium text-[#263028] hover:bg-[#E8EFE9] disabled:opacity-50"
                    >
                      {procesando === a.id ? 'Atendiendo…' : 'Atender en ruta'}
                    </button>
                  ) : (
                    <span
                      className={`inline-flex items-center gap-1.5 text-[13px] ${a.prioridad === 'CRITICA' ? 'font-medium text-[#8A1A12]' : 'text-[#5F7663]'}`}
                      title="No cumple las condiciones de atención automática: la revisa el auxiliar de tráfico"
                    >
                      <AlertTriangle className="h-4 w-4" aria-hidden /> Revisión del auxiliar
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
