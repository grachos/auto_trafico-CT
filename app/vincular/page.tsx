'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Clock, Copy, Lock, MessageCircle, RefreshCw, Send, ShieldCheck, Smartphone } from 'lucide-react';

interface CodigoVinculacion {
  codigo: string;
  expiraEnSegundos: number;
  telegramLink: string | null;
  botUsername: string | null;
  comando: string;
}

export default function VincularPage() {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<{ username: string; name?: string } | null>(null);
  const [generando, setGenerando] = useState(false);
  const [codigo, setCodigo] = useState<CodigoVinculacion | null>(null);
  const [restante, setRestante] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/auth/me');
        const data = await res.json();
        if (data.authenticated) setUser(data.user);
      } catch {
        // sin sesión
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!codigo) return;
    setRestante(codigo.expiraEnSegundos);
    const t = setInterval(() => setRestante((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [codigo]);

  const generar = async () => {
    setGenerando(true);
    setError(null);
    setCopiado(false);
    try {
      const res = await fetch('/api/auth/vincular', { method: 'POST' });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || 'No se pudo generar el código.');
        setCodigo(null);
      } else {
        setCodigo(data);
      }
    } catch {
      setError('Error de conexión. Intenta nuevamente.');
    } finally {
      setGenerando(false);
    }
  };

  const copiar = async () => {
    if (!codigo) return;
    try {
      await navigator.clipboard.writeText(codigo.comando);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // portapapeles no disponible
    }
  };

  const vencido = codigo !== null && restante === 0;
  const mm = String(Math.floor(restante / 60)).padStart(2, '0');
  const ss = String(restante % 60).padStart(2, '0');

  if (checking) {
    return (
      <div className="min-h-screen bg-[#F7F9F6] flex items-center justify-center">
        <div className="flex items-center gap-3 text-[#5F7663]">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span className="font-medium text-sm">Verificando sesión...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F7F9F6] flex flex-col items-center justify-center px-4">
        <div className="max-w-md w-full bg-white rounded-xl border border-[#D2DFD4] p-6 shadow-sm text-center">
          <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-4 border border-amber-200">
            <Lock className="w-6 h-6 text-amber-700" />
          </div>
          <h2 className="text-lg font-bold text-[#263028] mb-2">Acceso requerido</h2>
          <p className="text-sm text-stone-600 mb-6">
            Inicia sesión en la Torre de Control para vincular tu Telegram o WhatsApp.
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-[#263028] hover:bg-[#1C241E] text-white font-medium rounded-lg text-sm transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Ir a iniciar sesión
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F9F6] text-[#263028]">
      <header className="bg-white border-b border-[#D2DFD4] sticky top-0 z-20">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
          <Link
            href="/"
            className="p-1.5 rounded-lg border border-[#D2DFD4] hover:bg-stone-50 text-stone-600 transition-colors"
            title="Volver a la Torre de Control"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-base font-bold leading-tight">Vincular Telegram o WhatsApp</h1>
            <p className="text-xs text-stone-500">{user.name || user.username}</p>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <section className="bg-white rounded-xl border border-[#D2DFD4] p-5 shadow-sm">
          <div className="flex items-start gap-3 mb-4">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <h2 className="font-bold text-sm">Vinculación sin contraseña</h2>
              <p className="text-sm text-stone-600">
                Genera un código de un solo uso y envíalo al bot. Vence en 10 minutos.
                Nunca escribas tu contraseña de ControlT en un chat.
              </p>
            </div>
          </div>

          {!codigo || vencido ? (
            <button
              onClick={generar}
              disabled={generando}
              className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-[#263028] hover:bg-[#1C241E] disabled:opacity-60 text-white font-medium rounded-lg text-sm transition-colors"
            >
              {generando ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Smartphone className="w-4 h-4" />}
              {vencido ? 'El código venció — generar uno nuevo' : 'Generar código de vinculación'}
            </button>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#D2DFD4] bg-[#F7F9F6] p-4 text-center">
                <div className="text-xs uppercase tracking-wide text-stone-500 mb-1">Tu código</div>
                <div className="font-mono text-3xl font-extrabold tracking-[0.2em]">{codigo.codigo}</div>
                <div className="mt-2 inline-flex items-center gap-1 text-xs text-stone-500">
                  <Clock className="w-3.5 h-3.5" /> Vence en {mm}:{ss}
                </div>
              </div>

              {codigo.telegramLink && (
                <a
                  href={codigo.telegramLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-[#229ED9] hover:bg-[#1c8cc2] text-white font-medium rounded-lg text-sm transition-colors"
                >
                  <Send className="w-4 h-4" />
                  Abrir Telegram y vincular automáticamente
                </a>
              )}

              <div className="text-sm text-stone-600">
                <div className="flex items-center gap-2 font-semibold text-[#263028] mb-1">
                  <MessageCircle className="w-4 h-4" /> O envía este mensaje al bot (Telegram o WhatsApp):
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-stone-100 border border-stone-200 rounded px-3 py-2 font-mono text-sm">
                    {codigo.comando}
                  </code>
                  <button
                    onClick={copiar}
                    className="p-2 rounded-lg border border-[#D2DFD4] hover:bg-stone-50 text-stone-600"
                    title="Copiar"
                  >
                    {copiado ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
                {codigo.botUsername && (
                  <p className="text-xs text-stone-500 mt-2">Bot de Telegram: @{codigo.botUsername}</p>
                )}
              </div>
            </div>
          )}

          {error && (
            <p className="mt-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}
        </section>

        <p className="text-xs text-stone-500 text-center">
          Para desvincular un chat, escribe <code>/logout</code> en el bot.
        </p>
      </main>
    </div>
  );
}
