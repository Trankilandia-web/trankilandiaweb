import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getStoredMembers, saveStoredMembers, GymMember } from '../../data/gymStore';

const mockRpc = vi.fn();
const mockUpdateEq = vi.fn();
const mockSelectMaybeSingle = vi.fn();

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: () => true,
  supabase: {
    rpc: (...args: any[]) => mockRpc(...args),
    from: (table: string) => {
      if (table === 'socios') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => mockSelectMaybeSingle(),
            }),
          }),
          update: (payload: any) => ({
            eq: (col: string, val: string) => mockUpdateEq(payload, col, val),
          }),
        };
      }
      return {
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
        }),
      };
    },
  },
}));

import { updateMemberProfile } from '../../lib/supabaseDb';

describe('Pruebas Unitarias · Sincronización de Saldo en updateMemberProfile', () => {
  const MEMBER_CON_DEUDA: GymMember = {
    id: 'MEM-906',
    name: 'Lisandra Villanueva Flores',
    dni: '42736878',
    plan: '1 mes · Musculación Libre',
    planPrice: 80,
    paymentType: 'advance',
    advancePaid: 7,
    balanceDue: 73,
    paymentMethod: 'efectivo',
    receiptNumber: 'B001-351553',
    membershipStatus: 'active',
    expiresAt: '2027-01-10',
    coachName: 'Coach Camila Mendoza',
    registeredAt: '2026-12-10',
    shift: 'manana',
  };

  beforeEach(() => {
    localStorage.clear();
    saveStoredMembers([MEMBER_CON_DEUDA]);
    vi.clearAllMocks();
    mockUpdateEq.mockResolvedValue({ error: null });
  });

  it('invoca liquidar_saldo_socio cuando se reduce balanceDue de un socio con deuda en Supabase', async () => {
    mockSelectMaybeSingle.mockResolvedValue({ data: { saldo_pendiente: 73 }, error: null });
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        saldo_restante: 0,
        adelanto_acumulado: 80,
        tipo_pago: 'full',
        numero_boleta: 'B001-999111',
      },
      error: null,
    });

    const result = await updateMemberProfile(
      'MEM-906',
      {
        ...MEMBER_CON_DEUDA,
        advancePaid: 80,
        balanceDue: 0,
        paymentType: 'full',
        paymentMethod: 'yape',
      },
      'Marisol'
    );

    expect(mockRpc).toHaveBeenCalledWith('liquidar_saldo_socio', {
      p_socio_id: 'MEM-906',
      p_monto: 73,
      p_metodo_pago: 'yape',
      p_operador: 'Marisol',
    });

    const updatePayload = mockUpdateEq.mock.calls[0][0];
    expect(updatePayload.saldo_pendiente).toBeUndefined();
    expect(updatePayload.adelanto_pagado).toBeUndefined();

    const updated = result.find((m) => m.id === 'MEM-906');
    expect(updated?.balanceDue).toBe(0);
    expect(updated?.advancePaid).toBe(80);
    expect(updated?.receiptNumber).toBe('B001-999111');
    expect(getStoredMembers().find((m) => m.id === 'MEM-906')?.balanceDue).toBe(0);
  });

  it('no modifica localStorage si liquidar_saldo_socio falla en Supabase', async () => {
    mockSelectMaybeSingle.mockResolvedValue({ data: { saldo_pendiente: 73 }, error: null });
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'Error de red simulado' },
    });

    await expect(
      updateMemberProfile('MEM-906', {
        ...MEMBER_CON_DEUDA,
        advancePaid: 80,
        balanceDue: 0,
        paymentType: 'full',
      })
    ).rejects.toThrow('Error al registrar el cobro en caja');

    expect(mockUpdateEq).not.toHaveBeenCalled();
    expect(getStoredMembers().find((m) => m.id === 'MEM-906')?.balanceDue).toBe(73);
  });

  it('no llama a liquidar_saldo_socio en ediciones normales sin reducción de deuda', async () => {
    mockSelectMaybeSingle.mockResolvedValue({ data: { saldo_pendiente: 73 }, error: null });

    await updateMemberProfile('MEM-906', {
      name: 'Lisandra Villanueva Flores',
      phone: '917621911',
      balanceDue: 73,
    });

    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockUpdateEq).toHaveBeenCalledTimes(1);
  });
});
