'use client';

import React from 'react';
import type { ResumenMetricas, SemaforoETA } from '@/types';
import { SEMAFORO } from '@/components/ui/Semaforo';

const ORDEN: SemaforoETA[] = ['A_TIEMPO', 'TOLERANCIA', 'TARDE', 'SIN_CALCULO'];

/**
 * Semáforo de la flota: una sola barra proporcional con el estado ETA de todos los viajes activos.
 * Cada tramo es un botón que abre la lista de viajes filtrada por ese estado.
 */
export function FleetSemaforo({
  metricas,
  onSeleccionar,
}: {
  metricas: ResumenMetricas | null;
  onSeleccionar: (estado: SemaforoETA) => void;
}) {
  const conteo: Record<SemaforoETA, number> = {
    A_TIEMPO: metricas?.aTiempo ?? 0,
    TOLERANCIA: metricas?.tolerancia ?? 0,
    TARDE: metricas?.tarde ?? 0,
    SIN_CALCULO: metricas?.sinCalculo ?? 0,
  };
  const total = metricas?.totalViajes ?? 0;

  return (
    <section aria-labelledby="semaforo-titulo" className="rounded-lg border border-[#D2DFD4] bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="semaforo-titulo" className="text-[15px] font-semibold text-[#263028]">
          Semáforo de la flota
        </h2>
        <p className="text-[13px] text-[#5F7663]">
          {metricas ? `${total} viajes activos` : 'Cargando viajes…'}
        </p>
      </div>

      <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-[#EEF1EE]" role="img" aria-label="Distribución del semáforo ETA">
        {total > 0 &&
          ORDEN.map((e) =>
            conteo[e] > 0 ? (
              <div key={e} style={{ width: `${(conteo[e] / total) * 100}%`, background: SEMAFORO[e].color }} />
            ) : null
          )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ORDEN.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => onSeleccionar(e)}
            className="group flex items-center justify-between gap-2 rounded-md border border-transparent px-2.5 py-2 text-left hover:border-[#D2DFD4] hover:bg-[#F7F9F7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5F7663]"
          >
            <span className="flex items-center gap-2 text-[13px] text-[#39473C]">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: SEMAFORO[e].color }} aria-hidden />
              {SEMAFORO[e].etiqueta}
            </span>
            <span className="font-plate text-[20px] font-bold tabular-nums text-[#263028]">{metricas ? conteo[e] : '–'}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
