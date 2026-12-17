import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getLocalPeruDateString,
  addMonthsToPeruDate,
  peruDayStartUTC,
  peruDayEndUTC,
  calculateDaysRemaining,
} from '../../lib/dateUtils';
import { getStoredMembers, saveStoredMembers, GymMember } from '../../data/gymStore';

const mockRpc = vi.fn();
const mockSociosMaybeSingle = vi.fn();
const mockProductosUpdate = vi.fn();
const mockIngresosInsert = vi.fn();
const mockProductosSelect = vi.fn();

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: () => true,
  supabase: {
    rpc: (...args: any[]) => mockRpc(...args),
    from: (table: string) => {
      if (table === 'socios') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => mockSociosMaybeSingle(),
            }),
          }),
        };
      }
      if (table === 'productos') {
        const orderChain = () => ({ order: () => mockProductosSelect() });
        return {
          select: () => ({
            eq: () => ({
              order: orderChain,
            }),
            order: orderChain,
          }),
          update: (payload: any) => {
            mockProductosUpdate(payload);
            return { eq: () => Promise.resolve({ error: null }) };
          },
        };
      }
      if (table === 'ingresos') {
        return {
          insert: (payload: any) => {
            mockIngresosInsert(payload);
            return Promise.resolve({ error: null });
          },
        };
      }
      return {
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    },
  },
}));

import {
  renovarMembresiaSocio,
  registrarVentaPOS,
  procesarColaVentasOffline,
} from '../../lib/supabaseDb';

describe('Fase 7 · Pruebas Unitarias de Procesos de Negocio', () => {
  const SOCIO_BASE: GymMember = {
    id: 'MEM-900',
    name: 'Socio Prueba Negocio',
    dni: '70001111',
    plan: '1 mes · Musculación Libre',
    planPrice: 80,
    paymentType: 'advance',
    advancePaid: 50,
    balanceDue: 30,
    paymentMethod: 'efectivo',
    receiptNumber: 'B001-000100',
    membershipStatus: 'active',
    expiresAt: '2026-12-26',
    coachName: 'Coach Marcos Rivas',
    registeredAt: '2026-11-26',
    shift: 'manana',
  };

  beforeEach(() => {
    localStorage.clear();
    saveStoredMembers([SOCIO_BASE]);
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    mockProductosSelect.mockResolvedValue({
      data: [
        {
          id: 'BEB-001',
          nombre: 'Agua Mineral 600ml',
          categoria: 'Bebidas',
          precio_venta: 2.0,
          stock_actual: 10,
          stock_minimo: 2,
          activo: true,
        },
      ],
      error: null,
    });
  });

  describe('Fechas en hora de Perú (A3)', () => {
    it('addMonthsToPeruDate suma meses sin desbordar fin de mes y maneja pase diario (0 meses)', () => {
      expect(addMonthsToPeruDate('2026-01-31', 1)).toBe('2026-02-28');
      expect(addMonthsToPeruDate('2024-01-31', 1)).toBe('2024-02-29');
      expect(addMonthsToPeruDate('2026-12-16', 0)).toBe('2026-12-16');
      expect(addMonthsToPeruDate('2026-12-10', 1)).toBe('2027-01-10');
    });

    it('peruDayStartUTC y peruDayEndUTC usan desfase -05:00', () => {
      expect(peruDayStartUTC('2026-12-16')).toBe('2026-12-16T00:00:00-05:00');
      expect(peruDayEndUTC('2026-12-16')).toBe('2026-12-16T23:59:59.999-05:00');
    });

    it('a las 23:30 de Lima (04:30 UTC del día siguiente) sigue siendo el mismo día en Perú', () => {
      const lima2330 = new Date('2026-12-17T04:30:00.000Z'); // 23:30 del 16/12 en Lima
      const hoyLima = getLocalPeruDateString(lima2330);
      expect(hoyLima).toBe('2026-12-16');
      expect(calculateDaysRemaining('2026-12-16', hoyLima)).toBe(0);
    });
  });

  describe('renovarMembresiaSocio (A2)', () => {
    it('suma deuda anterior de BD, aplica continuidad si sigue vigente y actualiza caché', async () => {
      const hoyPeru = getLocalPeruDateString();
      const venceEn10Dias = addMonthsToPeruDate(hoyPeru, 0).replace(/\d{2}$/, (d) =>
        String(Math.min(28, Number(d) + 1)).padStart(2, '0')
      );
      const fechaVigenteFutura = venceEn10Dias >= hoyPeru ? '2099-01-10' : '2099-01-10';

      mockSociosMaybeSingle
        .mockResolvedValueOnce({
          data: { id: 'MEM-900', saldo_pendiente: 30, fecha_fin: fechaVigenteFutura },
          error: null,
        })
        .mockResolvedValueOnce({
          data: {
            id: 'MEM-900',
            nombre: 'Socio Prueba Negocio',
            dni: '70001111',
            plan: 'Plan Libre Mensual (Adulto)',
            precio_plan: 80,
            tipo_pago: 'advance',
            adelanto_pagado: 50,
            saldo_pendiente: 60,
            fecha_inicio: '2099-01-11',
            fecha_fin: '2099-02-11',
            numero_boleta: 'B001-888001',
            turno: 'manana',
            coach_asignado: 'Coach Marcos Rivas',
          },
          error: null,
        });

      mockRpc.mockResolvedValue({
        data: { success: true, numero_boleta: 'B001-888001' },
        error: null,
      });

      const res = await renovarMembresiaSocio({
        socioId: 'MEM-900',
        plan: 'Plan Libre Mensual (Adulto)',
        precioPlan: 80,
        tipoPago: 'advance',
        adelantoPagado: 50,
        saldoPendiente: 30,
        fechaInicio: hoyPeru,
        fechaFin: addMonthsToPeruDate(hoyPeru, 1),
        mesesDuracion: 1,
        metodoPago: 'yape',
        operador: 'Caja',
      });

      expect(res.success).toBe(true);
      expect(mockRpc).toHaveBeenCalledWith(
        'renovar_membresia_socio',
        expect.objectContaining({
          p_socio_id: 'MEM-900',
          p_saldo_pendiente: 60, // 30 deuda anterior + 30 nueva
          p_fecha_inicio: '2099-01-11', // día siguiente al vencimiento vigente
          p_fecha_fin: '2099-02-11',
        })
      );

      const cached = getStoredMembers().find((m) => m.id === 'MEM-900');
      expect(cached?.balanceDue).toBe(60);
      expect(cached?.expiresAt).toBe('2099-02-11');
    });

    it('lanza error sin fallback ni mutación local cuando falla la RPC renovar_membresia_socio', async () => {
      mockSociosMaybeSingle.mockResolvedValueOnce({
        data: { id: 'MEM-900', saldo_pendiente: 30, fecha_fin: '2026-11-01' },
        error: null,
      });
      mockRpc.mockResolvedValue({
        data: null,
        error: { message: 'RPC caída' },
      });

      await expect(
        renovarMembresiaSocio({
          socioId: 'MEM-900',
          plan: 'Plan Libre Mensual (Adulto)',
          precioPlan: 80,
          tipoPago: 'full',
          adelantoPagado: 80,
          saldoPendiente: 0,
          fechaInicio: '2026-12-16',
          fechaFin: '2027-01-16',
        })
      ).rejects.toThrow('No se pudo completar la renovación en el servidor');

      const cached = getStoredMembers().find((m) => m.id === 'MEM-900');
      expect(cached?.balanceDue).toBe(30);
      expect(cached?.expiresAt).toBe('2026-12-26');
    });
  });

  describe('POS sin conexión (A6)', () => {
    it('no descuenta stock en BD al encolar offline y registra descuento al sincronizar', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Sin conexión' },
      });

      const resOffline = await registrarVentaPOS(
        [{ producto_id: 'BEB-001', cantidad: 2 }],
        'efectivo',
        'Cliente Mostrador',
        '',
        { monto: 1.0, motivo: 'Promo', autorizadoPor: 'Marisol' }
      );

      expect(resOffline.success).toBe(true);
      expect(resOffline.total).toBe(3.0);
      expect(mockProductosUpdate).not.toHaveBeenCalled();

      // Al reconectar: procesarColaVentasOffline llama a registrar_venta_pos y registra Descuento POS
      mockRpc.mockResolvedValueOnce({
        data: { venta_id: 999, numero_ticket: 'TK-SYNC-001', total: 4.0 },
        error: null,
      });

      const synced = await procesarColaVentasOffline();
      expect(synced).toBe(1);
      expect(mockIngresosInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          venta_id: 999,
          monto: -1.0,
          tipo: 'Descuento POS',
        })
      );
    });
  });
});
