import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getStoredMembers, saveStoredMembers, GymMember } from '../../data/gymStore';

const mockUpdate = vi.fn();

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: () => true,
  supabase: {
    rpc: vi.fn(),
    from: (table: string) => {
      if (table === 'socios') {
        return {
          update: (payload: any) => {
            mockUpdate(payload);
            return {
              eq: () => ({
                select: () => ({
                  single: () =>
                    Promise.resolve({
                      data: {
                        id: 'MEM-906',
                        nombre: payload.nombre ?? 'Lisandra Villanueva Flores',
                        dni: '42736878',
                        email: null,
                        celular: payload.celular ?? '917621911',
                        plan: '1 mes · Musculación Libre',
                        precio_plan: 80,
                        tipo_pago: 'advance',
                        adelanto_pagado: 7,
                        saldo_pendiente: 73,
                        fecha_limite_pago: null,
                        metodo_pago: 'efectivo',
                        numero_boleta: 'B001-351553',
                        turno: 'manana',
                        coach_asignado: 'Coach Camila Mendoza',
                        observaciones: null,
                        edad: null,
                        sexo: 'Femenino',
                        fecha_inicio: '2026-12-10',
                        fecha_fin: '2027-01-10',
                      },
                      error: null,
                    }),
                }),
              }),
            };
          },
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

describe('Pruebas Unitarias · updateMemberProfile solo edita datos personales (A1)', () => {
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
  });

  it('ignora campos financieros, plan y fechas de vigencia aunque se envíen en el payload', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await updateMemberProfile('MEM-906', {
      name: 'Lisandra Villanueva',
      phone: '999888777',
      balanceDue: 0,
      advancePaid: 80,
      paymentType: 'full',
      plan: 'Otro Plan',
      planPrice: 500,
      expiresAt: '2025-01-01',
      registeredAt: '2025-01-01',
    });

    const sentPayload = mockUpdate.mock.calls[0][0];
    expect(sentPayload.nombre).toBe('Lisandra Villanueva');
    expect(sentPayload.celular).toBe('999888777');
    expect(sentPayload.saldo_pendiente).toBeUndefined();
    expect(sentPayload.adelanto_pagado).toBeUndefined();
    expect(sentPayload.tipo_pago).toBeUndefined();
    expect(sentPayload.plan).toBeUndefined();
    expect(sentPayload.precio_plan).toBeUndefined();
    expect(sentPayload.fecha_fin).toBeUndefined();
    expect(sentPayload.fecha_inicio).toBeUndefined();
    expect(warnSpy).toHaveBeenCalled();

    const updated = result.find((m) => m.id === 'MEM-906');
    expect(updated?.balanceDue).toBe(73);
    expect(updated?.expiresAt).toBe('2027-01-10');
    expect(getStoredMembers().find((m) => m.id === 'MEM-906')?.balanceDue).toBe(73);

    warnSpy.mockRestore();
  });
});
