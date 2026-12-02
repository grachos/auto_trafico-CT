import React from 'react';

/**
 * Placa colombiana (fondo amarillo, borde y texto negros).
 * Es el identificador con el que el equipo de tráfico reconoce cada vehículo.
 */
export function Plate({ placa, size = 'md' }: { placa: string; size?: 'sm' | 'md' }) {
  const limpia = String(placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const texto = limpia.length === 6 ? `${limpia.slice(0, 3)} ${limpia.slice(3)}` : limpia || 'N/A';
  return (
    <span
      className={`plate inline-flex items-center justify-center rounded-[3px] border-2 border-[#1B1B1B] bg-[#F2C230] font-plate font-bold text-[#1B1B1B] leading-none tracking-[0.06em] whitespace-nowrap ${
        size === 'sm' ? 'min-w-[76px] px-1.5 py-0.5 text-[12px]' : 'min-w-[92px] px-2 py-1 text-[15px]'
      }`}
      aria-label={`Placa ${limpia}`}
    >
      {texto}
    </span>
  );
}
