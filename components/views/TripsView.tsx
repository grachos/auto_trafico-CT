'use client';

import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import type { SemaforoETA, Viaje } from '@/types';
import { Plate } from '@/components/ui/Plate';
import { SEMAFORO, SemaforoChip } from '@/components/ui/Semaforo';
import { Download, Search } from 'lucide-react';

type Filtro = 'TODOS' | SemaforoETA;

export function TripsView({
  viajes,
  filtroInicial = 'TODOS',
  fuente,
}: {
  viajes: Viaje[];
  filtroInicial?: Filtro;
  fuente: string;
}) {
  const [filtro, setFiltro] = useState<Filtro>(filtroInicial);
  const [busqueda, setBusqueda] = useState('');

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return viajes.filter((v) => {
      if (filtro !== 'TODOS' && v.semaforoETA !== filtro) return false;
      if (!q) return true;
      return [v.placa, v.nroViaje, v.conductor, v.cliente, v.destino, v.origen].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [viajes, filtro, busqueda]);

  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(
      visibles.map((v) => ({
        Placa: v.placa,
        Viaje: v.nroViaje,
        Conductor: v.conductor,
        Teléfono: v.telefono || '',
        Cliente: v.cliente,
        Origen: v.origen,
        Destino: v.destino,
        Semáforo: SEMAFORO[v.semaforoETA]?.etiqueta || v.semaforoETA,
        Cita: v.citaProgramada,
        ETA: v.etaEstimada,
        'Avance %': v.porcentajeRuta,
        Novedad: v.novedadActual || '',
        'Estado del viaje': v.estadoViaje,
        Ubicación: v.ubicacion,
        'Último evento': v.ultimoEvento,
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Viajes');
    XLSX.writeFile(wb, `Viajes_ToCIE_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <section className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="flex flex-wrap items-center gap-3 border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <label className="relative min-w-[220px] flex-1">
          <span className="sr-only">Buscar viaje</span>
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#5F7663]" aria-hidden />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Placa, viaje, conductor, cliente o destino"
            className="w-full rounded-md border border-[#D2DFD4] py-2 pl-8 pr-3 text-[14px] text-[#263028] placeholder:text-[#8A968C] focus:border-[#5F7663] focus:outline-none"
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por semáforo">
          {(['TODOS', 'A_TIEMPO', 'TOLERANCIA', 'TARDE', 'SIN_CALCULO'] as Filtro[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFiltro(f)}
              aria-pressed={filtro === f}
              className={`rounded-full border px-3 py-1 text-[13px] ${
                filtro === f ? 'border-[#263028] bg-[#263028] text-white' : 'border-[#D2DFD4] text-[#39473C] hover:bg-[#F7F9F7]'
              }`}
            >
              {f === 'TODOS' ? 'Todos' : SEMAFORO[f].etiqueta}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={exportar}
          disabled={visibles.length === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#D2DFD4] px-3 py-1.5 text-[13px] text-[#263028] hover:bg-[#F7F9F7] disabled:opacity-50"
        >
          <Download className="h-4 w-4" aria-hidden /> Exportar Excel
        </button>
      </div>

      <p className="px-4 pt-3 text-[13px] text-[#5F7663] sm:px-5">
        {visibles.length} de {viajes.length} viajes
        {fuente === 'MYSQL' && ' (última sincronización; ControlT no respondió en vivo)'}
      </p>

      {visibles.length === 0 ? (
        <p className="px-5 py-10 text-center text-[14px] text-[#5F7663]">
          {viajes.length === 0 ? 'No hay datos de viajes disponibles en este momento.' : 'Ningún viaje coincide con la búsqueda.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-[13px]">
            <thead className="text-[12px] text-[#5F7663]">
              <tr className="border-b border-[#E8EFE9]">
                <th scope="col" className="px-5 py-2.5 font-medium">Vehículo</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Conductor y cliente</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Ruta</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Semáforo</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Cita y ETA</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Avance</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Novedad</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Ubicación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EFE9] text-[#263028]">
              {visibles.map((v) => (
                <tr key={v.id} className="hover:bg-[#F7F9F7]">
                  <td className="px-5 py-2.5">
                    <Plate placa={v.placa} size="sm" />
                    <div className="mt-1 whitespace-nowrap text-[12px] text-[#5F7663]">Viaje {v.nroViaje}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div>{v.conductor}</div>
                    <div className="text-[12px] text-[#5F7663]">{v.cliente}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    {v.origen} a {v.destino}
                  </td>
                  <td className="px-3 py-2.5">
                    <SemaforoChip estado={v.semaforoETA} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[#4F5A51]">
                    {v.citaProgramada !== 'N/A' ? (
                      <>
                        <div>{v.citaProgramada}</div>
                        <div className="text-[#5F7663]">ETA {v.etaEstimada}</div>
                      </>
                    ) : (
                      <span className="text-[#8A968C]">Sin dato</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{Math.round(v.porcentajeRuta)}%</td>
                  <td className="px-3 py-2.5 text-[#4F5A51]">{v.novedadActual || ''}</td>
                  <td className="max-w-[260px] truncate px-5 py-2.5 text-[#4F5A51]" title={v.ubicacion}>
                    {v.ubicacion}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
