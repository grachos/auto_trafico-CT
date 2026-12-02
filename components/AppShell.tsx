'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Inbox, Truck, History, Settings, Bot, RefreshCw, LogOut, Smartphone, Menu, X, ChevronDown, CircleUser } from 'lucide-react';

export type Vista = 'bandeja' | 'viajes' | 'historial' | 'admin';

const NAV: { id: Vista; label: string; icon: React.ElementType; soloAdmin?: boolean }[] = [
  { id: 'bandeja', label: 'Bandeja', icon: Inbox },
  { id: 'viajes', label: 'Viajes', icon: Truck },
  { id: 'historial', label: 'Historial', icon: History },
  { id: 'admin', label: 'Administración', icon: Settings, soloAdmin: true },
];

const TITULOS: Record<Vista, string> = {
  bandeja: 'Bandeja de trabajo',
  viajes: 'Viajes activos',
  historial: 'Historial de atenciones',
  admin: 'Administración',
};

interface AppShellProps {
  vista: Vista;
  onCambiarVista: (v: Vista) => void;
  esAdmin: boolean;
  usuario: { username: string; name?: string };
  enVivo: boolean;
  cargando: boolean;
  pendientes: number;
  onActualizar: () => void;
  onAbrirCopiloto: () => void;
  onCerrarSesion: () => void;
  children: React.ReactNode;
}

export function AppShell(props: AppShellProps) {
  const { vista, onCambiarVista, esAdmin, usuario, enVivo, cargando, pendientes, onActualizar, onAbrirCopiloto, onCerrarSesion, children } = props;
  const [menuMovil, setMenuMovil] = useState(false);
  const [menuUsuario, setMenuUsuario] = useState(false);
  const refUsuario = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cerrar = (e: MouseEvent) => {
      if (refUsuario.current && !refUsuario.current.contains(e.target as Node)) setMenuUsuario(false);
    };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, []);

  const ir = (v: Vista) => {
    onCambiarVista(v);
    setMenuMovil(false);
  };

  const navegacion = (
    <nav aria-label="Secciones" className="flex flex-1 flex-col gap-0.5 px-3">
      {NAV.filter((n) => !n.soloAdmin || esAdmin).map((n) => {
        const activo = vista === n.id;
        const Icono = n.icon;
        return (
          <button
            key={n.id}
            type="button"
            onClick={() => ir(n.id)}
            aria-current={activo ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-md px-3 py-2 text-left text-[14px] transition-colors ${
              activo ? 'bg-white/10 font-semibold text-white' : 'text-[#C9D6CC] hover:bg-white/5 hover:text-white'
            }`}
          >
            <Icono className="h-4 w-4 shrink-0" aria-hidden />
            <span className="flex-1">{n.label}</span>
            {n.id === 'bandeja' && pendientes > 0 && (
              <span className="rounded-full bg-[#F2C230] px-1.5 text-[12px] font-bold tabular-nums text-[#1B1B1B]">{pendientes}</span>
            )}
          </button>
        );
      })}

      <div className="mt-auto pb-4 pt-6">
        <button
          type="button"
          onClick={() => {
            onAbrirCopiloto();
            setMenuMovil(false);
          }}
          className="flex w-full items-center gap-3 rounded-md border border-white/15 px-3 py-2 text-left text-[14px] text-white hover:bg-white/10"
        >
          <Bot className="h-4 w-4" aria-hidden />
          Copiloto
        </button>
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-[#F7F9F7]">
      {/* Menú lateral (escritorio) */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-[#263028] lg:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <img src="/logo-elogia.png" alt="Elogia" className="h-7 w-auto rounded bg-white p-0.5" />
          <span className="text-[15px] font-semibold text-white">Torre de control</span>
        </div>
        {navegacion}
      </aside>

      {/* Menú lateral (móvil) */}
      {menuMovil && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMenuMovil(false)} />
          <aside className="relative flex h-full w-64 flex-col bg-[#263028]">
            <div className="flex items-center justify-between px-5 py-5">
              <span className="text-[15px] font-semibold text-white">Torre de control</span>
              <button type="button" onClick={() => setMenuMovil(false)} className="text-white" aria-label="Cerrar menú">
                <X className="h-5 w-5" />
              </button>
            </div>
            {navegacion}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-[#D2DFD4] bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
          <button type="button" onClick={() => setMenuMovil(true)} className="text-[#263028] lg:hidden" aria-label="Abrir menú">
            <Menu className="h-5 w-5" />
          </button>
          <h1 className="flex-1 truncate text-[18px] font-semibold text-[#263028]">{TITULOS[vista]}</h1>

          <span
            className={`hidden items-center gap-1.5 text-[13px] sm:inline-flex ${enVivo ? 'text-[#1E5531]' : 'text-[#8A1A12]'}`}
            title={enVivo ? 'Datos en vivo desde ControlT' : 'Sin conexión en vivo con ControlT'}
          >
            <span className={`h-2 w-2 rounded-full ${enVivo ? 'bg-[#2F7D4A]' : 'bg-[#B42318]'}`} aria-hidden />
            {enVivo ? 'En vivo' : 'Sin conexión'}
          </span>

          <button
            type="button"
            onClick={onActualizar}
            disabled={cargando}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#D2DFD4] px-2.5 py-1.5 text-[13px] text-[#263028] hover:bg-[#F7F9F7] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${cargando ? 'animate-spin' : ''}`} aria-hidden />
            <span className="hidden sm:inline">Actualizar</span>
          </button>

          <div className="relative" ref={refUsuario}>
            <button
              type="button"
              onClick={() => setMenuUsuario((v) => !v)}
              aria-expanded={menuUsuario}
              className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] text-[#263028] hover:bg-[#F7F9F7]"
            >
              <CircleUser className="h-5 w-5 shrink-0 sm:hidden" aria-label="Mi cuenta" />
              <span className="hidden truncate sm:inline">{usuario.name || usuario.username}</span>
              <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden />
            </button>
            {menuUsuario && (
              <div className="absolute right-0 mt-1 w-60 rounded-md border border-[#D2DFD4] bg-white py-1 shadow-lg">
                <p className="truncate px-3 py-2 text-[12px] text-[#5F7663]">{usuario.username}</p>
                <Link href="/vincular" className="flex items-center gap-2 px-3 py-2 text-[14px] text-[#263028] hover:bg-[#F7F9F7]">
                  <Smartphone className="h-4 w-4" aria-hidden /> Vincular Telegram o WhatsApp
                </Link>
                <button
                  type="button"
                  onClick={onCerrarSesion}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] text-[#263028] hover:bg-[#F7F9F7]"
                >
                  <LogOut className="h-4 w-4" aria-hidden /> Cerrar sesión
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 sm:py-6">{children}</main>
      </div>
    </div>
  );
}
