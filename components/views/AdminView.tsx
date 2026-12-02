'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { DespachadoresPanel } from './DespachadoresPanel';
import { Users, KeyRound, Trash2, Plus, Stethoscope } from 'lucide-react';

interface Coordinador {
  id: number;
  cliente: string;
  usuario: string;
  nombre: string;
  telegramVinculado: boolean;
}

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
  const [coordinadores, setCoordinadores] = useState<Coordinador[]>([]);
  const [clientes, setClientes] = useState<string[]>([]);
  const [usuarios, setUsuarios] = useState<{ usuario: string; nombre: string }[]>([]);
  const [cliente, setCliente] = useState('');
  const [usuario, setUsuario] = useState('');
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [idDiagnostico, setIdDiagnostico] = useState('');

  const cargar = async () => {
    try {
      const res = await fetch('/api/admin/coordinadores');
      const data = await res.json();
      if (data.success) {
        setCoordinadores(data.coordinadores);
        setClientes(data.clientes);
        setUsuarios(data.usuarios);
      } else setMensaje({ tipo: 'error', texto: data.error });
    } catch {
      setMensaje({ tipo: 'error', texto: 'No se pudo cargar la lista de coordinadores.' });
    }
  };

  useEffect(() => {
    cargar();
  }, []);

  const cambiar = async (fn: () => Promise<void>) => {
    setOcupado(true);
    try {
      await fn();
    } finally {
      setOcupado(false);
    }
  };

  const asignar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente || !usuario) return;
    const res = await fetch('/api/admin/coordinadores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cliente, usuario }),
    });
    const data = await res.json();
    if (data.success) {
      setMensaje({ tipo: 'ok', texto: 'Coordinador asignado.' });
      setUsuario('');
      cargar();
    } else setMensaje({ tipo: 'error', texto: data.error });
  };

  const quitar = async (id: number) => {
    const res = await fetch(`/api/admin/coordinadores?id=${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      setMensaje({ tipo: 'ok', texto: 'Asignación quitada.' });
      cargar();
    } else setMensaje({ tipo: 'error', texto: data.error });
  };

  const clientesSinCoordinador = clientes.filter((c) => !coordinadores.some((k) => k.cliente === c));

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <div className="space-y-5">
        <section className="rounded-lg border border-[#D2DFD4] bg-white px-4 py-2 sm:px-5">
          <h2 className="pt-3 text-[15px] font-semibold text-[#263028]">Operación automática</h2>
          <div className="divide-y divide-[#E8EFE9]">
            <Interruptor
              etiqueta="Piloto de seguimiento"
              descripcion="Cada 5 minutos el servidor atiende las llamadas de seguimiento con semáforo verde, viaje en tránsito, sin falla mecánica y vehículo en movimiento según GPS. Registra «En ruta sin novedad alguna» con el comentario «Cargado en ruta sin novedad at.». Las demás quedan para el auxiliar."
              activo={piloto}
              ocupado={ocupado}
              onCambiar={() => cambiar(onCambiarPiloto)}
            />
            <Interruptor
              etiqueta="Alertas críticas por Telegram"
              descripcion="Envía al coordinador del cliente los desvíos, zonas prohibidas y excesos de velocidad, y los viajes que pierden o están por perder la cita de descargue."
              activo={alertas}
              ocupado={ocupado}
              onCambiar={() => cambiar(onCambiarAlertas)}
            />
          </div>
        </section>

        <DespachadoresPanel />

        <section className="rounded-lg border border-[#D2DFD4] bg-white">
          <div className="border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
            <h2 className="text-[15px] font-semibold text-[#263028]">Coordinadores por cliente</h2>
            <p className="mt-0.5 text-[13px] text-[#5F7663]">
              Reciben las alertas de los viajes de su cliente (junto con el despachador) y son quienes las justifican o atienden. Si un viaje no tiene despachador vinculado ni coordinador, la alerta se envía a todos.
            </p>
          </div>

          <form onSubmit={asignar} className="flex flex-wrap items-end gap-2 px-4 py-3 sm:px-5">
            <label className="min-w-[200px] flex-1 text-[13px] text-[#39473C]">
              Cliente
              <input
                list="clientes-activos"
                value={cliente}
                onChange={(e) => setCliente(e.target.value)}
                placeholder="Escribe o elige un cliente"
                className="mt-1 w-full rounded-md border border-[#D2DFD4] px-3 py-2 text-[14px] focus:border-[#5F7663] focus:outline-none"
              />
              <datalist id="clientes-activos">
                {clientes.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="min-w-[200px] flex-1 text-[13px] text-[#39473C]">
              Coordinador
              <select
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#D2DFD4] bg-white px-3 py-2 text-[14px] focus:border-[#5F7663] focus:outline-none"
              >
                <option value="">Elige un usuario</option>
                {usuarios.map((u) => (
                  <option key={u.usuario} value={u.usuario}>
                    {u.nombre} ({u.usuario})
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={!cliente || !usuario}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#263028] px-3.5 py-2 text-[14px] text-white hover:bg-[#39473C] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden /> Asignar
            </button>
          </form>

          {mensaje && (
            <p className={`mx-4 mb-3 rounded-md px-3 py-2 text-[13px] sm:mx-5 ${mensaje.tipo === 'ok' ? 'bg-[#E3F1E7] text-[#1E5531]' : 'bg-[#FBE4E1] text-[#8A1A12]'}`}>
              {mensaje.texto}
            </p>
          )}

          {coordinadores.length === 0 ? (
            <p className="px-5 pb-5 text-[14px] text-[#5F7663]">Aún no hay coordinadores asignados: todas las alertas van a todos los usuarios con Telegram vinculado.</p>
          ) : (
            <ul className="divide-y divide-[#E8EFE9] border-t border-[#E8EFE9]">
              {coordinadores.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium text-[#263028]">{c.cliente}</p>
                    <p className="text-[13px] text-[#5F7663]">
                      {c.nombre}
                      {c.telegramVinculado ? (
                        <span className="ml-2 text-[#1E5531]">Telegram vinculado</span>
                      ) : (
                        <span className="ml-2 text-[#8A1A12]">Sin Telegram: no recibirá alertas</span>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => quitar(c.id)}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[13px] text-[#8A1A12] hover:bg-[#FBE4E1]"
                    aria-label={`Quitar a ${c.nombre} de ${c.cliente}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden /> Quitar
                  </button>
                </li>
              ))}
            </ul>
          )}

          {clientesSinCoordinador.length > 0 && (
            <p className="border-t border-[#E8EFE9] px-4 py-3 text-[13px] text-[#5F7663] sm:px-5">
              Clientes con viajes recientes sin coordinador: {clientesSinCoordinador.join('; ')}
            </p>
          )}
        </section>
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
        <form
          className="rounded-lg border border-[#D2DFD4] bg-white p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const id = idDiagnostico.replace(/[^0-9]/g, '');
            window.open(`/api/admin/controlt-esquema${id ? `?id=${id}` : ''}`, '_blank', 'noopener');
          }}
        >
          <span className="flex items-start gap-3">
            <Stethoscope className="mt-0.5 h-5 w-5 text-[#5F7663]" aria-hidden />
            <span>
              <span className="block text-[14px] font-medium text-[#263028]">Diagnóstico de ControlT</span>
              <span className="block text-[13px] text-[#5F7663]">
                Campos que entrega ControlT y despachador de cada viaje. Deja el ID vacío para revisar los primeros viajes.
              </span>
            </span>
          </span>
          <div className="mt-3 flex gap-2">
            <label className="flex-1">
              <span className="sr-only">ID de monitoreo del viaje</span>
              <input
                value={idDiagnostico}
                onChange={(e) => setIdDiagnostico(e.target.value)}
                inputMode="numeric"
                placeholder="ID de monitoreo (opcional)"
                className="w-full rounded-md border border-[#D2DFD4] px-3 py-1.5 text-[14px] focus:border-[#5F7663] focus:outline-none"
              />
            </label>
            <button type="submit" className="rounded-md border border-[#5F7663] px-3 py-1.5 text-[14px] text-[#263028] hover:bg-[#E8EFE9]">
              Consultar
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
