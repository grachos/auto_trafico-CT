'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { DespachadoresPanel } from './DespachadoresPanel';
import { Users, KeyRound } from 'lucide-react';

function Interruptor({
  activo,
  onCambiar,
  etiqueta,
  descripcion,
  ocupado,
}: {
  activo: boolean;
  onCambiar: () => void;
  etiqueta: string;
  descripcion: string;
  ocupado: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <p className="text-[14px] font-medium text-[#263028]">{etiqueta}</p>
        <p className="mt-0.5 max-w-prose text-[13px] text-[#5F7663]">{descripcion}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={activo}
        aria-label={etiqueta}
        onClick={onCambiar}
        disabled={ocupado}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
          activo ? 'bg-[#2F7D4A]' : 'bg-[#C9D2CB]'
        }`}
      >
        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${activo ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  );
}

export function AdminView({
  piloto,
  alertas,
  onCambiarPiloto,
  onCambiarAlertas,
  onAbrirUsuarios,
}: {
  piloto: boolean;
  alertas: boolean;
  onCambiarPiloto: () => Promise<void>;
  onCambiarAlertas: () => Promise<void>;
  onAbrirUsuarios: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const cambiar = async (fn: () => Promise<void>) => {
    setOcupado(true);
    try {
      await fn();
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="space-y-5">
        <section className="rounded-lg border border-[#D2DFD4] bg-white px-4 py-2 sm:px-5">
          <h2 className="pt-3 text-[15px] font-semibold text-[#263028]">Operación automática</h2>
          <div className="divide-y divide-[#E8EFE9]">
            <Interruptor
              etiqueta="Piloto de seguimiento"
              descripcion="Cada 5 minutos el servidor atiende las llamadas de seguimiento con semáforo verde, viaje en tránsito, sin falla mecánica y vehículo en movimiento según GPS. Registra la novedad «En ruta sin novedad alguna» con el comentario «Cargado en ruta sin novedad at.». Las demás quedan para el auxiliar."
              activo={piloto}
              ocupado={ocupado}
              onCambiar={() => cambiar(onCambiarPiloto)}
            />
            <Interruptor
              etiqueta="Alertas críticas por Telegram"
              descripcion="Envía al despachador de cada viaje los desvíos, zonas prohibidas y excesos de velocidad, y los viajes que pierden o están por perder la cita de descargue."
              activo={alertas}
              ocupado={ocupado}
              onCambiar={() => cambiar(onCambiarAlertas)}
            />
          </div>
        </section>

        <DespachadoresPanel />
      </div>

      <aside className="space-y-3">
        <button
          type="button"
          onClick={onAbrirUsuarios}
          className="flex w-full items-start gap-3 rounded-lg border border-[#D2DFD4] bg-white p-4 text-left hover:bg-[#F7F9F7]"
        >
          <Users className="mt-0.5 h-5 w-5 text-[#5F7663]" aria-hidden />
          <span>
            <span className="block text-[14px] font-medium text-[#263028]">Usuarios y roles</span>
            <span className="block text-[13px] text-[#5F7663]">Activa, desactiva y asigna administradores.</span>
          </span>
        </button>
        <Link href="/mcp" className="flex items-start gap-3 rounded-lg border border-[#D2DFD4] bg-white p-4 hover:bg-[#F7F9F7]">
          <KeyRound className="mt-0.5 h-5 w-5 text-[#5F7663]" aria-hidden />
          <span>
            <span className="block text-[14px] font-medium text-[#263028]">Conector Claude y ChatGPT</span>
            <span className="block text-[13px] text-[#5F7663]">Genera tickets de acceso y revoca conexiones.</span>
          </span>
        </Link>
      </aside>
    </div>
  );
}
