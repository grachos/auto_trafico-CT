'use client';

import React, { useEffect, useState } from 'react';

interface Despachador {
  despachador: string;
  viajesActivos: number;
  chats: number;
  vinculadoEn: string | null;
}

interface CodigoGenerado {
  despachador: string;
  codigo: string;
  comando: string;
  telegramLink: string | null;
}

/**
 * Despachadores: el login de ControlT que despacha cada viaje. No son usuarios de ToCIE;
 * con un código de un solo uso vinculan su Telegram y SOLO reciben las alertas de sus viajes.
 */
export function DespachadoresPanel() {
  const [lista, setLista] = useState<Despachador[]>([]);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [codigo, setCodigo] = useState<CodigoGenerado | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  const cargar = async () => {
    setCargando(true);
    try {
      const res = await fetch('/api/admin/despachadores');
      const data = await res.json();
      if (data.success) setLista(data.despachadores);
      else setMensaje({ tipo: 'error', texto: data.error });
    } catch {
      setMensaje({ tipo: 'error', texto: 'No se pudo cargar los despachadores.' });
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargar();
  }, []);

  const generar = async (despachador: string) => {
    setOcupado(despachador);
    setMensaje(null);
    setCopiado(false);
    try {
      const res = await fetch('/api/admin/despachadores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ despachador }),
      });
      const data = await res.json();
      if (data.success) setCodigo({ despachador, codigo: data.codigo, comando: data.comando, telegramLink: data.telegramLink });
      else setMensaje({ tipo: 'error', texto: data.error });
    } finally {
      setOcupado(null);
    }
  };

  const quitar = async (despachador: string) => {
    if (!window.confirm(`¿Dejar de enviar alertas al Telegram de ${despachador}?`)) return;
    setOcupado(despachador);
    try {
      const res = await fetch(`/api/admin/despachadores?despachador=${encodeURIComponent(despachador)}`, { method: 'DELETE' });
      const data = await res.json();
      setMensaje(data.success ? { tipo: 'ok', texto: `${despachador} ya no recibe alertas.` } : { tipo: 'error', texto: data.error });
      if (data.success) cargar();
    } finally {
      setOcupado(null);
    }
  };

  const textoParaEnviar = codigo
    ? `Alertas de tus viajes en Telegram (${codigo.despachador}):\n` +
      (codigo.telegramLink ? `Abre ${codigo.telegramLink}\n` : '') +
      `o envía al bot: ${codigo.comando}\nEl código vence en 24 horas y sirve una sola vez.`
    : '';

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoParaEnviar);
      setCopiado(true);
    } catch {
      setCopiado(false);
    }
  };

  const sinVincular = lista.filter((d) => d.chats === 0 && d.viajesActivos > 0);

  return (
    <section className="rounded-lg border border-[#D2DFD4] bg-white">
      <div className="border-b border-[#E8EFE9] px-4 py-3 sm:px-5">
        <h2 className="text-[15px] font-semibold text-[#263028]">Despachadores</h2>
        <p className="mt-0.5 text-[13px] text-[#5F7663]">
          Quien despacha cada viaje en ControlT recibe en Telegram las alertas de sus viajes. No necesita cuenta en ToCIE:
          genera su código y envíaselo. Su chat solo recibe avisos, sin acceso al asistente.
        </p>
      </div>

      {mensaje && (
        <p className={`mx-4 mt-3 rounded-md px-3 py-2 text-[13px] sm:mx-5 ${mensaje.tipo === 'ok' ? 'bg-[#E3F1E7] text-[#1E5531]' : 'bg-[#FBE4E1] text-[#8A1A12]'}`}>
          {mensaje.texto}
        </p>
      )}

      {codigo && (
        <div className="mx-4 mt-3 rounded-md border border-[#D2DFD4] bg-[#F4F8F5] px-4 py-3 sm:mx-5">
          <p className="text-[13px] text-[#263028]">
            Código para <strong>{codigo.despachador}</strong> (vence en 24 horas, un solo uso):
          </p>
          <p className="mt-1 text-[22px] font-semibold tracking-[0.12em] text-[#263028] tabular-nums">{codigo.codigo}</p>
          <pre className="mt-2 whitespace-pre-wrap rounded bg-white px-3 py-2 text-[12px] text-[#3E4F41]">{textoParaEnviar}</pre>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              onClick={copiar}
              className="rounded-md bg-[#263028] px-3 py-1.5 text-[13px] font-medium text-white hover:bg-[#3E4F41] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#263028]"
            >
              {copiado ? 'Copiado' : 'Copiar mensaje'}
            </button>
            <button
              onClick={() => {
                setCodigo(null);
                cargar();
              }}
              className="rounded-md border border-[#D2DFD4] px-3 py-1.5 text-[13px] text-[#263028] hover:bg-white"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {cargando ? (
        <p className="px-5 py-6 text-[14px] text-[#5F7663]">Cargando despachadores…</p>
      ) : lista.length === 0 ? (
        <p className="px-5 py-6 text-[14px] text-[#5F7663]">
          Aún no hay despachadores identificados. El cron los consulta en ControlT (hasta 40 viajes nuevos por ciclo).
        </p>
      ) : (
        <>
          {sinVincular.length > 0 && (
            <p className="px-4 pt-3 text-[13px] text-[#8A1A12] sm:px-5">
              {sinVincular.length} {sinVincular.length === 1 ? 'despachador con viajes activos no recibe' : 'despachadores con viajes activos no reciben'} alertas
              todavía. Mientras tanto, las alertas de esos viajes van a todos los usuarios con Telegram.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="text-[12px] text-[#5F7663]">
                <tr className="border-b border-[#E8EFE9]">
                  <th scope="col" className="px-5 py-2.5 font-medium">Despachador</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Viajes activos</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Telegram</th>
                  <th scope="col" className="px-5 py-2.5 text-right font-medium"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EFE9] text-[#263028]">
                {lista.map((d) => (
                  <tr key={d.despachador}>
                    <td className="px-5 py-2.5 font-semibold">{d.despachador}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{d.viajesActivos}</td>
                    <td className="px-3 py-2.5">
                      {d.chats > 0 ? (
                        <span className="text-[#1E5531]">Recibe alertas{d.chats > 1 ? ` (${d.chats} chats)` : ''}</span>
                      ) : (
                        <span className="text-[#8A1A12]">Sin vincular</span>
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-right whitespace-nowrap">
                      <button
                        onClick={() => generar(d.despachador)}
                        disabled={ocupado === d.despachador}
                        className="rounded-md border border-[#D2DFD4] px-2.5 py-1 text-[13px] hover:bg-[#F4F8F5] disabled:opacity-50"
                      >
                        {d.chats > 0 ? 'Otro código' : 'Generar código'}
                      </button>
                      {d.chats > 0 && (
                        <button
                          onClick={() => quitar(d.despachador)}
                          disabled={ocupado === d.despachador}
                          className="ml-2 rounded-md px-2.5 py-1 text-[13px] text-[#8A1A12] hover:bg-[#FBE4E1] disabled:opacity-50"
                        >
                          Quitar alertas
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
