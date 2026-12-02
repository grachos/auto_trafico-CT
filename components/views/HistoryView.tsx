'use client';

import React from 'react';
import * as XLSX from 'xlsx';
import { Download } from 'lucide-react';

export interface HistorialItem {
  id: string;
  alarmaId: string;
  viaje: string;
  placa: string;
  novedad: string;
  comentario: string;
  fecha: string;
  usuario?: string;
  canal?: string;
  exitoso?: boolean;
}

const CANAL: Record<string, string> = {
  WEB_APP: 'Tablero web',
  TELEGRAM: 'Telegram',
  MCP_AGENT: 'Claude / ChatGPT',
  PILOTO_AUTOMATICO: 'Piloto automático',
};

export function HistoryView({ historial }: { historial: HistorialItem[] }) {
  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(
      historial.map((h) => ({
        Fecha: h.fecha,
        Placa: h.placa,
        Viaje: h.viaje,
        Alarma: h.alarmaId,
        Novedad: h.novedad,
        Comentario: h.comentario,
        Usuario: h.usuario || '',
        Canal: CANAL[h.canal || ''] || h.canal || '',
        Resultado: h.exitoso === false ? 'Rechazada por ControlT' : 'Confirmada',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Historial');
    XLSX.writeFile(wb, `Historial_ToCIE_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <section className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <p className="text-[13px] text-[#5F7663]">Últimas {historial.length} atenciones registradas, de todos los canales.</p>
        <button
          type="button"
          onClick={exportar}
          disabled={historial.length === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#D2DFD4] px-3 py-1.5 text-[13px] text-[#263028] hover:bg-[#F7F9F7] disabled:opacity-50"
        >
          <Download className="h-4 w-4" aria-hidden /> Exportar Excel
        </button>
      </div>
      {historial.length === 0 ? (
        <p className="px-5 py-10 text-center text-[14px] text-[#5F7663]">Todavía no hay atenciones registradas.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="text-[12px] text-[#5F7663]">
              <tr className="border-b border-[#E8EFE9]">
                <th scope="col" className="px-5 py-2.5 font-medium">Fecha</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Vehículo</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Novedad y comentario</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Quién</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EFE9] text-[#263028]">
              {historial.map((h) => (
                <tr key={h.id}>
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums text-[#4F5A51]">{h.fecha}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-semibold">{h.placa}</span>
                    <div className="text-[12px] text-[#5F7663]">Viaje {h.viaje}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div>{h.novedad}</div>
                    <div className="text-[12px] text-[#5F7663]">{h.comentario}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div>{h.usuario || 'Sin registrar'}</div>
                    <div className="text-[12px] text-[#5F7663]">{CANAL[h.canal || ''] || h.canal}</div>
                  </td>
                  <td className="px-5 py-2.5">
                    {h.exitoso === false ? (
                      <span className="text-[#8A1A12]">Rechazada por ControlT</span>
                    ) : (
                      <span className="text-[#1E5531]">Confirmada</span>
                    )}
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
