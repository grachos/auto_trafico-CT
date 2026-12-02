'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type { Alarma, ResumenMetricas, SemaforoETA, Viaje } from '@/types';
import { AppShell, type Vista } from '@/components/AppShell';
import { FleetSemaforo } from '@/components/views/FleetSemaforo';
import { AlarmInbox } from '@/components/views/AlarmInbox';
import { TripsView } from '@/components/views/TripsView';
import { HistoryView, type HistorialItem } from '@/components/views/HistoryView';
import { AdminView } from '@/components/views/AdminView';
import { CitasPanel, type IncidenteCita } from '@/components/views/CitasPanel';
import { DetencionesPanel, type EventoDetencion } from '@/components/views/DetencionesPanel';
import { RecurrenciaPanel } from '@/components/views/RecurrenciaPanel';
import { TrafficChat } from '@/components/TrafficChat';
import { LoginForm } from '@/components/LoginForm';
import { UserManagementModal } from '@/components/UserManagementModal';
import { RefreshCw } from 'lucide-react';

type Usuario = { username: string; name?: string; role?: string; rol?: string };
type Aviso = { tipo: 'ok' | 'error'; texto: string } | null;

const REFRESCO_MS = 60_000;

export default function Home() {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [verificandoSesion, setVerificandoSesion] = useState(true);
  const [vista, setVista] = useState<Vista>('bandeja');
  const [filtroViajes, setFiltroViajes] = useState<'TODOS' | SemaforoETA>('TODOS');

  const [metricas, setMetricas] = useState<ResumenMetricas | null>(null);
  const [viajes, setViajes] = useState<Viaje[]>([]);
  const [fuenteViajes, setFuenteViajes] = useState('SIN_DATOS');
  const [alarmas, setAlarmas] = useState<Alarma[]>([]);
  const [alarmasDisponibles, setAlarmasDisponibles] = useState(true);
  const [historial, setHistorial] = useState<HistorialItem[]>([]);
  const [incidentes, setIncidentes] = useState<IncidenteCita[]>([]);
  const [detenciones, setDetenciones] = useState<EventoDetencion[]>([]);
  const [piloto, setPiloto] = useState(false);
  const [alertas, setAlertas] = useState(false);

  const [cargando, setCargando] = useState(false);
  const [procesando, setProcesando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [copilotoAbierto, setCopilotoAbierto] = useState(false);
  const [usuariosAbierto, setUsuariosAbierto] = useState(false);

  const esAdmin = usuario?.role === 'ADMIN' || usuario?.rol === 'ADMIN';

  const cargarDatos = useCallback(async () => {
    setCargando(true);
    try {
      const [rResumen, rAlarmas, rConfig, rIncidentes, rDetenciones] = await Promise.all([
        fetch('/api/controlt/summary'),
        fetch('/api/controlt/alarms'),
        fetch('/api/admin/config'),
        fetch('/api/incidentes'),
        fetch('/api/detenciones'),
      ]);
      if (rResumen.status === 401) {
        setUsuario(null);
        return;
      }
      const resumen = await rResumen.json();
      const dAlarmas = await rAlarmas.json();
      const config = await rConfig.json().catch(() => null);
      const dIncidentes = await rIncidentes.json().catch(() => null);
      if (dIncidentes?.success) setIncidentes(dIncidentes.incidentes || []);
      const dDetenciones = await rDetenciones.json().catch(() => null);
      if (dDetenciones?.success) setDetenciones(dDetenciones.detenciones || []);

      if (resumen.success) {
        setMetricas(resumen.metricas);
        setViajes(resumen.viajes || []);
        setFuenteViajes(resumen.fuente || 'SIN_DATOS');
      }
      if (dAlarmas.success) {
        setAlarmas(dAlarmas.alarmas || []);
        setAlarmasDisponibles(Boolean(dAlarmas.live));
        setHistorial(dAlarmas.historial || []);
      }
      if (config?.success && config.config) {
        setPiloto((config.config.piloto_seguimiento || config.config.piloto_automatico) === 'ACTIVO');
        setAlertas(config.config.alertas_seguridad === 'ACTIVO' || config.config.alertas_telegram === '1');
      }
    } catch {
      setAviso({ tipo: 'error', texto: 'No se pudo actualizar la información. Revisa tu conexión y pulsa Actualizar.' });
    } finally {
      setCargando(false);
    }
  }, []);

  // Sesión: la fuente de verdad es el servidor (/api/auth/me)
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/auth/me');
        const data = await res.json();
        if (data.authenticated && data.user) {
          setUsuario(data.user);
          cargarDatos();
        }
      } catch {
        // sin conexión: se muestra el inicio de sesión
      } finally {
        setVerificandoSesion(false);
      }
    })();
  }, [cargarDatos]);

  // Refresco periódico mientras la pestaña está visible
  useEffect(() => {
    if (!usuario) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') cargarDatos();
    }, REFRESCO_MS);
    return () => clearInterval(t);
  }, [usuario, cargarDatos]);

  // Los avisos se ocultan solos
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 6000);
    return () => clearTimeout(t);
  }, [aviso]);

  const cerrarSesion = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    localStorage.removeItem('ct_user_session');
    setUsuario(null);
    setMetricas(null);
  };

  const guardarConfig = async (updates: Record<string, string>) => {
    const res = await fetch('/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'No se pudo guardar la configuración.');
  };

  const cambiarPiloto = async () => {
    const siguiente = piloto ? 'MANUAL' : 'ACTIVO';
    try {
      await guardarConfig({ piloto_seguimiento: siguiente, piloto_automatico: siguiente });
      setPiloto(siguiente === 'ACTIVO');
      setAviso({ tipo: 'ok', texto: siguiente === 'ACTIVO' ? 'Piloto de seguimiento activado.' : 'Piloto de seguimiento en modo manual.' });
    } catch (e: any) {
      setAviso({ tipo: 'error', texto: e.message });
    }
  };

  const cambiarAlertas = async () => {
    const siguiente = alertas ? 'PAUSA' : 'ACTIVO';
    try {
      await guardarConfig({ alertas_seguridad: siguiente, alertas_telegram: siguiente === 'ACTIVO' ? '1' : '0' });
      setAlertas(siguiente === 'ACTIVO');
      setAviso({ tipo: 'ok', texto: siguiente === 'ACTIVO' ? 'Alertas críticas activadas.' : 'Alertas críticas en pausa.' });
    } catch (e: any) {
      setAviso({ tipo: 'error', texto: e.message });
    }
  };

  const atender = async (a: Alarma) => {
    setProcesando(a.id);
    try {
      const res = await fetch('/api/controlt/attend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alarmaId: a.id }),
      });
      const data = await res.json();
      setAviso(
        data.success
          ? { tipo: 'ok', texto: `Alarma de ${a.placa} atendida en ControlT.` }
          : { tipo: 'error', texto: data.error || `ControlT no confirmó la alarma de ${a.placa}.` }
      );
      await cargarDatos();
    } catch {
      setAviso({ tipo: 'error', texto: 'No se pudo enviar la atención. Intenta de nuevo.' });
    } finally {
      setProcesando(null);
    }
  };

  const atenderLote = async () => {
    setProcesando('LOTE');
    try {
      const res = await fetch('/api/controlt/attend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'BATCH_ON_TIME' }),
      });
      const data = await res.json();
      setAviso({ tipo: data.success ? 'ok' : 'error', texto: data.message || data.error || 'Lote procesado.' });
      await cargarDatos();
    } catch {
      setAviso({ tipo: 'error', texto: 'No se pudo atender el lote. Intenta de nuevo.' });
    } finally {
      setProcesando(null);
    }
  };

  if (verificandoSesion) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F9F7] text-[#5F7663]">
        <RefreshCw className="mr-2 h-5 w-5 animate-spin" aria-hidden />
        <span className="text-[14px]">Cargando la torre de control…</span>
      </div>
    );
  }

  if (!usuario) {
    return (
      <LoginForm
        onLoginSuccess={async () => {
          // El rol se obtiene del servidor, no de la respuesta del formulario
          const res = await fetch('/api/auth/me');
          const data = await res.json();
          if (data.authenticated) {
            setUsuario(data.user);
            cargarDatos();
          }
        }}
      />
    );
  }

  return (
    <>
      <AppShell
        vista={vista}
        onCambiarVista={setVista}
        esAdmin={esAdmin}
        usuario={usuario}
        enVivo={fuenteViajes === 'CONTROLT' && alarmasDisponibles}
        cargando={cargando}
        pendientes={alarmas.length}
        onActualizar={cargarDatos}
        onAbrirCopiloto={() => setCopilotoAbierto(true)}
        onCerrarSesion={cerrarSesion}
      >
        <div aria-live="polite" className="empty:hidden">
          {aviso && (
            <p
              className={`mb-4 rounded-md px-4 py-2.5 text-[14px] ${
                aviso.tipo === 'ok' ? 'bg-[#E3F1E7] text-[#1E5531]' : 'bg-[#FBE4E1] text-[#8A1A12]'
              }`}
            >
              {aviso.texto}
            </p>
          )}
        </div>

        {vista === 'bandeja' && (
          <div className="space-y-5">
            <FleetSemaforo
              metricas={metricas}
              onSeleccionar={(e) => {
                setFiltroViajes(e);
                setVista('viajes');
              }}
            />
            <CitasPanel incidentes={incidentes} onJustificado={() => {
              setAviso({ tipo: 'ok', texto: 'Justificación guardada. Se suspenden los recordatorios.' });
              cargarDatos();
            }} />
            <DetencionesPanel eventos={detenciones} />
            <AlarmInbox
              alarmas={alarmas}
              disponible={alarmasDisponibles}
              procesando={procesando}
              onAtender={atender}
              onAtenderLote={atenderLote}
            />
          </div>
        )}

        {vista === 'viajes' && <TripsView key={filtroViajes} viajes={viajes} filtroInicial={filtroViajes} fuente={fuenteViajes} />}

        {vista === 'historial' && (
          <div className="space-y-5">
            <RecurrenciaPanel />
            <HistoryView historial={historial} />
          </div>
        )}

        {vista === 'admin' && esAdmin && (
          <AdminView
            piloto={piloto}
            alertas={alertas}
            onCambiarPiloto={cambiarPiloto}
            onCambiarAlertas={cambiarAlertas}
            onAbrirUsuarios={() => setUsuariosAbierto(true)}
          />
        )}
      </AppShell>

      <TrafficChat isOpen={copilotoAbierto} onClose={() => setCopilotoAbierto(false)} onActionComplete={cargarDatos} />
      <UserManagementModal isOpen={usuariosAbierto} onClose={() => setUsuariosAbierto(false)} currentUser={usuario} />
    </>
  );
}
