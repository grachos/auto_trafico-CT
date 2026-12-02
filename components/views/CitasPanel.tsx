'use client';

import React, { useState } from 'react';
import { Plate } from '@/components/ui/Plate';
import { Clock, MessageSquareText } from 'lucide-react';

export interface IncidenteCita {
  id: number;
  tipo: 'PERDIDA_CITA' | 'RIESGO_CITA';
  estado: 'ABIERTO' | 'JUSTIFICADO';
  nroViaje: string;
  placa: string;
  cliente: string;
  conductor: string;
  telefono: string;
  destino: string;
  etaTexto: string;
  citaProgramada: string | null;
  etaEstimada: string | null;
  retrasoMin: number | null;
  minutosAbierto: number;
  justificacion: string | null;
  justificadoPor: string | null;
}

function duracion(min: number): string {
  const m = Math.max(0, Math.round(Math.abs(min)));
  if (m >= 1440) return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${m} min`;
}

/**
 * Requerimientos 1.2 y 2.4: viajes en tránsito que perdieron la cita de descargue (rojo) o están
 * en riesgo (tolerancia). Los que perdieron la cita requieren una justificación.
 */
export function CitasPanel({ incidentes, onJustificado }: { incidentes: IncidenteCita[]; onJustificado: () => void }) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (incidentes.length === 0) return null;

  const perdidas = incidentes.filter((i) => i.tipo === 'PERDIDA_CITA');
  const riesgos = incidentes.filter((i) => i.tipo === 'RIESGO_CITA');
  const sinJustificar = perdidas.filter((i) => i.estado === 'ABIERTO').length;

  const guardar = async (id: number) => {
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch('/api/incidentes/justificar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, texto }),
      });
      const data = await res.json();
      if (!data.success) setError(data.error || 'No se pudo guardar la justificación.');
      else {
        setAbierto(null);
        setTexto('');
        onJustificado();
      }
    } catch {
      setError('No se pudo guardar la justificación. Intenta de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const fila = (i: IncidenteCita) => (
    <li key={i.id} className="px-4 py-3 sm:px-5">
      <div className="grid gap-3 md:grid-cols-[auto_1fr_auto] md:items-center">
        <div className="flex items-center gap-3">
          <span className="h-9 w-1 rounded-full" style={{ background: i.tipo === 'PERDIDA_CITA' ? '#B42318' : '#C08A1E' }} aria-hidden />
          <Plate placa={i.placa} />
        </div>
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-[#263028]">
            {i.tipo === 'PERDIDA_CITA' ? 'Perdió la cita de descargue' : 'En riesgo de perder la cita'}
            <span className="ml-2 font-normal text-[#5F7663]">{i.cliente}</span>
          </p>
          <p className="mt-0.5 text-[13px] text-[#4F5A51]">
            Viaje {i.nroViaje} hacia {i.destino || 'destino sin nombre'}
            {i.conductor && <span className="ml-3">{i.conductor}</span>}
            {i.telefono && (
              <a href={`tel:${i.telefono.replace(/[^0-9]/g, '')}`} className="ml-3 text-[#4B5E4F] underline-offset-2 hover:underline">
                {i.telefono}
              </a>
            )}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-4 text-[13px] text-[#4F5A51]">
            {i.citaProgramada && i.etaEstimada && i.retrasoMin !== null ? (
              <>
                <span>Cita {i.citaProgramada}</span>
                <span>ETA {i.etaEstimada}</span>
                {i.retrasoMin > 0 ? (
                  <span className="font-semibold text-[#8A1A12]">Retraso {duracion(i.retrasoMin)}</span>
                ) : (
                  <span className="font-semibold text-[#7A560F]">Margen {duracion(-i.retrasoMin)}</span>
                )}
              </>
            ) : (
              i.etaTexto && <span>{i.etaTexto}</span>
            )}
            <span className="inline-flex items-center gap-1 text-[#5F7663]">
              <Clock className="h-3.5 w-3.5" aria-hidden /> Detectado hace {duracion(i.minutosAbierto)}
            </span>
          </p>
          {i.estado === 'JUSTIFICADO' && (
            <p className="mt-1 text-[13px] text-[#1E5531]">
              Justificado por {i.justificadoPor}: {i.justificacion}
            </p>
          )}
        </div>
        <div className="md:text-right">
          {i.tipo === 'PERDIDA_CITA' && i.estado === 'ABIERTO' && abierto !== i.id && (
            <button
              type="button"
              onClick={() => {
                setAbierto(i.id);
                setTexto('');
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#5F7663] px-3 py-1.5 text-[14px] font-medium text-[#263028] hover:bg-[#E8EFE9]"
            >
              <MessageSquareText className="h-4 w-4" aria-hidden /> Justificar
            </button>
          )}
        </div>
      </div>

      {abierto === i.id && (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start"
          onSubmit={(e) => {
            e.preventDefault();
            guardar(i.id);
          }}
        >
          <label className="flex-1">
            <span className="sr-only">Justificación</span>
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={2}
              maxLength={1000}
              autoFocus
              placeholder="Qué pasó y qué acción se tomó (ej.: cierre vial en Ciénaga, cliente informado de nueva hora)"
              className="w-full rounded-md border border-[#D2DFD4] px-3 py-2 text-[14px] focus:border-[#5F7663] focus:outline-none"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={guardando || !texto.trim()}
              className="rounded-md bg-[#263028] px-3.5 py-2 text-[14px] text-white hover:bg-[#39473C] disabled:opacity-50"
            >
              {guardando ? 'Guardando…' : 'Guardar justificación'}
            </button>
            <button type="button" onClick={() => setAbierto(null)} className="rounded-md px-3 py-2 text-[14px] text-[#39473C] hover:bg-[#F7F9F7]">
              Cancelar
            </button>
          </div>
          {error && <p className="text-[13px] text-[#8A1A12] sm:basis-full">{error}</p>}
        </form>
      )}
    </li>
  );

  return (
    <section aria-labelledby="citas-titulo" className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <h2 id="citas-titulo" className="text-[15px] font-semibold text-[#263028]">
          Citas de descargue
        </h2>
        <p className="text-[13px] text-[#5F7663]">
          {perdidas.length} {perdidas.length === 1 ? 'perdió' : 'perdieron'} la cita ({sinJustificar} sin justificar) y {riesgos.length}{' '}
          {riesgos.length === 1 ? 'está' : 'están'} en riesgo. El despachador del viaje recibe un recordatorio cada hora hasta que se justifique.
        </p>
      </div>
      <ul className="divide-y divide-[#E8EFE9]">{[...perdidas, ...riesgos].map(fila)}</ul>
    </section>
  );
}
