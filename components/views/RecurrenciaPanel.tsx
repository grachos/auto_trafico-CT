'use client';

import React, { useEffect, useState } from 'react';
import { duracion } from './DetencionesPanel';

interface Reporte {
  dias: number;
  puntos: { latitud: number; longitud: number; ubicacion: string; detenciones: number; vehiculos: number; enZonaProhibida: number; minutosTotales: number }[];
  vehiculos: { placa: string; detenciones: number; enZonaProhibida: number; minutosTotales: number }[];
  conductores: { conductor: string; detenciones: number; enZonaProhibida: number }[];
}

/** Requerimiento 2.3: reincidencia de detenciones por punto, vehículo y conductor (sin pernoctes). */
export function RecurrenciaPanel() {
  const [dias, setDias] = useState(7);
  const [reporte, setReporte] = useState<Reporte | null>(null);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    let vigente = true;
    setCargando(true);
    fetch(`/api/detenciones?reporte=1&dias=${dias}`)
      .then((r) => r.json())
      .then((d) => vigente && d.success && setReporte(d.reporte))
      .catch(() => {})
      .finally(() => vigente && setCargando(false));
    return () => {
      vigente = false;
    };
  }, [dias]);

  const vacio = reporte && !reporte.puntos.length && !reporte.vehiculos.length && !reporte.conductores.length;
  const th = 'px-3 py-2 font-medium first:pl-5';
  const td = 'px-3 py-2 first:pl-5';

  return (
    <section aria-labelledby="recurrencia-titulo" className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <div>
          <h2 id="recurrencia-titulo" className="text-[15px] font-semibold text-[#263028]">
            Detenciones recurrentes
          </h2>
          <p className="text-[13px] text-[#5F7663]">
            Detenciones de más de 5 minutos en tránsito, sin contar pernoctes. Primero lo que ocurre en zonas prohibidas.
          </p>
        </div>
        <label className="text-[13px] text-[#4F5A51]">
          Periodo{' '}
          <select
            value={dias}
            onChange={(e) => setDias(Number(e.target.value))}
            className="ml-1 rounded-md border border-[#D2DFD4] bg-white px-2 py-1 text-[13px]"
          >
            <option value={1}>Último día</option>
            <option value={7}>Últimos 7 días</option>
            <option value={30}>Últimos 30 días</option>
          </select>
        </label>
      </div>

      {cargando ? (
        <p className="px-5 py-6 text-[14px] text-[#5F7663]">Cargando reporte…</p>
      ) : !reporte || vacio ? (
        <p className="px-5 py-6 text-[14px] text-[#5F7663]">
          Aún no hay detenciones repetidas en este periodo. El registro empieza a llenarse con cada ciclo del cron.
        </p>
      ) : (
        <div className="grid gap-0 divide-y divide-[#E8EFE9]">
          {reporte.puntos.length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="px-5 pt-3 text-[13px] font-semibold text-[#263028]">Puntos donde más se detienen</h3>
              <table className="w-full min-w-[620px] text-left text-[13px]">
                <thead className="text-[12px] text-[#5F7663]">
                  <tr>
                    <th scope="col" className={th}>Ubicación</th>
                    <th scope="col" className={`${th} text-right`}>Detenciones</th>
                    <th scope="col" className={`${th} text-right`}>Vehículos</th>
                    <th scope="col" className={`${th} text-right`}>En zona prohibida</th>
                    <th scope="col" className={`${th} text-right`}>Tiempo total</th>
                  </tr>
                </thead>
                <tbody className="text-[#263028]">
                  {reporte.puntos.map((p) => (
                    <tr key={`${p.latitud},${p.longitud}`} className="border-t border-[#F0F4F1]">
                      <td className={td}>
                        <a
                          href={`https://www.google.com/maps?q=${p.latitud},${p.longitud}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline-offset-2 hover:underline"
                        >
                          {p.ubicacion || `${p.latitud}, ${p.longitud}`}
                        </a>
                      </td>
                      <td className={`${td} text-right tabular-nums`}>{p.detenciones}</td>
                      <td className={`${td} text-right tabular-nums`}>{p.vehiculos}</td>
                      <td className={`${td} text-right tabular-nums ${p.enZonaProhibida ? 'font-semibold text-[#8A1A12]' : ''}`}>{p.enZonaProhibida}</td>
                      <td className={`${td} text-right tabular-nums`}>{duracion(p.minutosTotales)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="grid gap-0 md:grid-cols-2 md:divide-x md:divide-[#E8EFE9]">
            <div className="overflow-x-auto pb-2">
              <h3 className="px-5 pt-3 text-[13px] font-semibold text-[#263028]">Vehículos</h3>
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-[#5F7663]">
                  <tr>
                    <th scope="col" className={th}>Placa</th>
                    <th scope="col" className={`${th} text-right`}>Detenciones</th>
                    <th scope="col" className={`${th} text-right`}>En zona prohibida</th>
                  </tr>
                </thead>
                <tbody className="text-[#263028]">
                  {reporte.vehiculos.map((v) => (
                    <tr key={v.placa} className="border-t border-[#F0F4F1]">
                      <td className={`${td} font-semibold`}>{v.placa}</td>
                      <td className={`${td} text-right tabular-nums`}>{v.detenciones}</td>
                      <td className={`${td} text-right tabular-nums ${v.enZonaProhibida ? 'font-semibold text-[#8A1A12]' : ''}`}>{v.enZonaProhibida}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto pb-2">
              <h3 className="px-5 pt-3 text-[13px] font-semibold text-[#263028]">Conductores</h3>
              <table className="w-full text-left text-[13px]">
                <thead className="text-[12px] text-[#5F7663]">
                  <tr>
                    <th scope="col" className={th}>Conductor</th>
                    <th scope="col" className={`${th} text-right`}>Detenciones</th>
                    <th scope="col" className={`${th} text-right`}>En zona prohibida</th>
                  </tr>
                </thead>
                <tbody className="text-[#263028]">
                  {reporte.conductores.map((c) => (
                    <tr key={c.conductor} className="border-t border-[#F0F4F1]">
                      <td className={td}>{c.conductor}</td>
                      <td className={`${td} text-right tabular-nums`}>{c.detenciones}</td>
                      <td className={`${td} text-right tabular-nums ${c.enZonaProhibida ? 'font-semibold text-[#8A1A12]' : ''}`}>{c.enZonaProhibida}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
