import React from 'react';
import type { SemaforoETA } from '@/types';

export const SEMAFORO: Record<SemaforoETA, { etiqueta: string; color: string; suave: string; texto: string }> = {
  A_TIEMPO: { etiqueta: 'A tiempo', color: '#2F7D4A', suave: '#E3F1E7', texto: '#1E5531' },
  TOLERANCIA: { etiqueta: 'Tolerancia', color: '#C08A1E', suave: '#FBF0D9', texto: '#7A560F' },
  TARDE: { etiqueta: 'Retrasado', color: '#B42318', suave: '#FBE4E1', texto: '#8A1A12' },
  SIN_CALCULO: { etiqueta: 'Sin cálculo', color: '#8A968C', suave: '#EEF1EE', texto: '#4F5A51' },
};

export function SemaforoChip({ estado }: { estado: SemaforoETA }) {
  const s = SEMAFORO[estado] || SEMAFORO.SIN_CALCULO;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium whitespace-nowrap"
      style={{ background: s.suave, color: s.texto }}
    >
      <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden />
      {s.etiqueta}
    </span>
  );
}
