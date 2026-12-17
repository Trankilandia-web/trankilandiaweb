import { useState, useRef, useCallback } from 'react';
import { GymMember } from '../data/gymStore';
import {
  SocioRecepcion,
  AsistenciaActiva,
  registrarAsistencia,
  deduplicarAsistenciasActivas,
  fetchSocioEstadoPorDni,
} from '../lib/supabaseDb';
import { extraerDniPeru } from '../lib/dniParser';
import { getLocalPeruDateString, calculateDaysRemaining } from '../lib/dateUtils';
import { playGymAlert } from '../lib/audioVoiceAlerts';

export type ScanStatus = 'activo' | 'por_vencer' | 'vencido' | 'deuda' | 'no_inscrito' | null;

export function playAttendanceTone(tipo: 'ok' | 'alerta' | 'error' | 'saludable' | 'por_vencer' | 'vencida'): void {
  if (tipo === 'ok' || tipo === 'saludable') {
    playGymAlert('saludable');
  } else if (tipo === 'alerta' || tipo === 'por_vencer') {
    playGymAlert('por_vencer');
  } else {
    playGymAlert('vencida');
  }
}

export interface UseMemberAttendanceOptions {
  members: GymMember[];
  asistencias?: AsistenciaActiva[];
  setAsistencias: React.Dispatch<React.SetStateAction<AsistenciaActiva[]>>;
}

export interface UseMemberAttendanceReturn {
  scanInput: string;
  setScanInput: React.Dispatch<React.SetStateAction<string>>;
  lastScannedSocio: SocioRecepcion | null;
  setLastScannedSocio: React.Dispatch<React.SetStateAction<SocioRecepcion | null>>;
  lastScanStatus: ScanStatus;
  setLastScanStatus: React.Dispatch<React.SetStateAction<ScanStatus>>;
  lastScanMessage: string;
  setLastScanMessage: React.Dispatch<React.SetStateAction<string>>;
  scanInputRef: React.RefObject<HTMLInputElement | null>;
  handleScanSubmit: (e: React.FormEvent) => Promise<void>;
  procesarQuery: (query: string) => Promise<void>;
  procesarSocioDirecto: (socio: GymMember) => Promise<void>;
  registrarIngreso: (socio: GymMember) => Promise<void>;
  playTone: (tipo: 'ok' | 'alerta' | 'error') => void;
  resetScanner: () => void;
}

export function useMemberAttendance({
  members,
  asistencias,
  setAsistencias,
}: UseMemberAttendanceOptions): UseMemberAttendanceReturn {
  const [scanInput, setScanInput] = useState('');
  const [lastScannedSocio, setLastScannedSocio] = useState<SocioRecepcion | null>(null);
  const [lastScanStatus, setLastScanStatus] = useState<ScanStatus>(null);
  const [lastScanMessage, setLastScanMessage] = useState<string>('');
  const scanInputRef = useRef<HTMLInputElement>(null);
  const lastScanTimestamp = useRef<number>(0);
  const isScanningLock = useRef<boolean>(false);

  const playTone = useCallback((tipo: 'ok' | 'alerta' | 'error') => {
    playAttendanceTone(tipo);
  }, []);

  const resetScanner = useCallback(() => {
    setScanInput('');
    setLastScannedSocio(null);
    setLastScanStatus(null);
    setLastScanMessage('');
  }, []);

  const registrarIngreso = useCallback(
    async (socio: GymMember) => {
      try {
        const res = await registrarAsistencia({
          socio_id: socio.id,
          dni: socio.dni || '',
          nombre: socio.name,
          turno: socio.shift || 'manana',
        });
        const newId = res?.data?.id || `ast-${Date.now()}`;
        setAsistencias((prev) =>
          deduplicarAsistenciasActivas([
            {
              id: newId,
              socio_id: socio.id,
              dni: socio.dni || '',
              nombre: socio.name,
              turno: socio.shift || 'manana',
              fecha_ingreso: new Date().toISOString(),
            },
            ...prev,
          ])
        );
      } catch {
        // Fallback local
        setAsistencias((prev) =>
          deduplicarAsistenciasActivas([
            {
              id: `local-${Date.now()}`,
              socio_id: socio.id,
              dni: socio.dni || '',
              nombre: socio.name,
              turno: socio.shift || 'manana',
              fecha_ingreso: new Date().toISOString(),
            },
            ...prev,
          ])
        );
      }
    },
    [setAsistencias]
  );

  const procesarSocioDirecto = useCallback(
    async (socio: GymMember) => {
      const today = getLocalPeruDateString();
      let effectiveSocio = socio;
      let exp = effectiveSocio.expiresAt || today;
      let diffDays = calculateDaysRemaining(exp, today);
      let hasDebt = effectiveSocio.balanceDue > 0;
      const cleanDni = effectiveSocio.dni ? effectiveSocio.dni.replace(/\D/g, '').slice(0, 8) : '';

      // Antes de bloquear o avisar por vencido/deuda, consultar estado fresco en v_socios_estado
      if ((diffDays < 0 || hasDebt) && cleanDni.length === 8 && typeof fetchSocioEstadoPorDni === 'function') {
        const fresh = await fetchSocioEstadoPorDni(cleanDni);
        if (fresh) {
          exp = fresh.fecha_fin || exp;
          diffDays = Number.isFinite(fresh.dias_restantes) ? fresh.dias_restantes : calculateDaysRemaining(exp, today);
          hasDebt = fresh.saldo_pendiente > 0;
          effectiveSocio = {
            ...effectiveSocio,
            name: fresh.nombre || effectiveSocio.name,
            plan: fresh.plan || effectiveSocio.plan,
            planPrice: fresh.precio_plan,
            paymentType: fresh.tipo_pago,
            advancePaid: fresh.adelanto_pagado,
            balanceDue: fresh.saldo_pendiente,
            paymentDueDate: fresh.fecha_limite_pago || undefined,
            expiresAt: exp,
            shift: fresh.turno,
            coachName: fresh.coach_asignado,
            receiptNumber: fresh.numero_boleta,
            membershipStatus: fresh.estado_calculado === 'vencido' ? 'inactive' : 'active',
          };
        }
      }

      const socioRecepcion: SocioRecepcion = {
        id: effectiveSocio.id,
        dni: effectiveSocio.dni || '',
        nombre: effectiveSocio.name,
        plan: effectiveSocio.plan,
        precio_plan: effectiveSocio.planPrice,
        tipo_pago: effectiveSocio.paymentType,
        adelanto_pagado: effectiveSocio.advancePaid,
        saldo_pendiente: effectiveSocio.balanceDue,
        fecha_limite_pago: effectiveSocio.paymentDueDate || null,
        fecha_fin: effectiveSocio.expiresAt,
        turno: effectiveSocio.shift || 'manana',
        coach_asignado: effectiveSocio.coachName || 'Coach Marcos Rivas',
        dias_restantes: diffDays,
        estado_calculado: diffDays < 0 ? 'vencido' : diffDays <= 7 ? 'por_vencer' : 'activo',
        tiene_deuda_activa: hasDebt,
        numero_boleta: effectiveSocio.receiptNumber,
      };

      setLastScannedSocio(socioRecepcion);
      setScanInput('');

      // Regla de negocio: Bloqueo estricto de múltiples ingresos en menos de 90 minutos
      const ninetyMinMs = 90 * 60 * 1000;
      const now = Date.now();
      const yaEnSala = asistencias?.find((a) => {
        const aCleanDni = a.dni ? a.dni.replace(/\D/g, '').slice(0, 8) : '';
        const match =
          (a.socio_id && effectiveSocio.id && a.socio_id === effectiveSocio.id) ||
          (cleanDni && aCleanDni && cleanDni === aCleanDni) ||
          (a.nombre && effectiveSocio.name && a.nombre.trim().toLowerCase() === effectiveSocio.name.trim().toLowerCase());
        if (!match) return false;
        const diffMs = now - new Date(a.fecha_ingreso).getTime();
        return diffMs >= 0 && diffMs < ninetyMinMs;
      });

      if (yaEnSala) {
        const horaIngreso = new Date(yaEnSala.fecha_ingreso).toLocaleTimeString('es-PE', {
          hour: '2-digit',
          minute: '2-digit',
        });
        playGymAlert('rebote');
        setLastScanStatus('activo');
        setLastScanMessage(
          `El atleta ${effectiveSocio.name} ya se encuentra entrenando en sala (ingresó a las ${horaIngreso}). No se duplica su ingreso.`
        );
        return;
      }

      if (diffDays < 0) {
        playGymAlert('vencida');
        setLastScanStatus('vencido');
        setLastScanMessage(`Membresía vencida hace ${Math.abs(diffDays)} días (${effectiveSocio.expiresAt}).`);
      } else if (hasDebt) {
        playGymAlert('por_vencer');
        setLastScanStatus('deuda');
        setLastScanMessage(`Membresía activa pero DEBE S/. ${effectiveSocio.balanceDue}.00.`);
      } else if (diffDays <= 7) {
        playGymAlert('por_vencer');
        setLastScanStatus('por_vencer');
        setLastScanMessage(`Membresía por vencer en ${diffDays} días (${effectiveSocio.expiresAt}).`);
        await registrarIngreso(effectiveSocio);
      } else {
        playGymAlert('saludable');
        setLastScanStatus('activo');
        setLastScanMessage(`¡Pase Libre! Membresía vigente con ${diffDays} días restantes.`);
        await registrarIngreso(effectiveSocio);
      }
    },
    [asistencias, registrarIngreso]
  );

  const procesarQuery = useCallback(
    async (queryInput: string) => {
      const now = Date.now();
      if (now - lastScanTimestamp.current < 800 || isScanningLock.current) {
        return;
      }

      const query = queryInput.trim();
      if (!query) return;

      try {
        isScanningLock.current = true;
        lastScanTimestamp.current = now;

        const queryLower = query.toLowerCase().trim();
        const rawDigits = query.replace(/\D/g, '');
        const tokens = queryLower.split(/\s+/).filter((t) => t.length >= 2);

        // 1. Coincidencia directa por DNI o documento registrado (exacto o por dígitos numéricos limpios)
        let socio = members.find((m) => {
          if (!m.dni) return false;
          const mTrim = m.dni.trim();
          const mDigits = mTrim.replace(/\D/g, '');
          return (
            mTrim.toLowerCase() === queryLower ||
            (rawDigits.length >= 6 && mDigits === rawDigits)
          );
        });

        // 2. Si no hubo coincidencia directa y es escaneo óptico / PDF417 / DNI con dígito verificador
        if (!socio) {
          const knownDnis = members.map((m) => m.dni).filter(Boolean) as string[];
          const parsedDni = extraerDniPeru(query, knownDnis);
          if (parsedDni) {
            socio = members.find((m) => {
              if (!m.dni) return false;
              const mDigits = m.dni.replace(/\D/g, '');
              return m.dni.trim() === parsedDni || mDigits === parsedDni;
            });
          }
        }

        // 3. Coincidencia de nombre completo o contenido
        if (!socio) {
          socio = members.find((m) => m.name.toLowerCase().includes(queryLower));
        }

        // 4. Coincidencia si todas las palabras buscadas están en el nombre (independiente del orden)
        if (!socio && tokens.length > 1) {
          socio = members.find((m) => {
            const mName = m.name.toLowerCase();
            return tokens.every((t) => mName.includes(t));
          });
        }

        // 5. Coincidencia por token distintivo de al menos 4 caracteres (ej. apellido "asto", "cayama")
        if (!socio && tokens.length > 0) {
          socio = members.find((m) => {
            const mName = m.name.toLowerCase();
            return tokens.some((t) => t.length >= 4 && mName.includes(t));
          });
        }

        if (!socio) {
          playGymAlert('error');
          setLastScanStatus('no_inscrito');
          setLastScannedSocio(null);
          setLastScanMessage(`DNI o atleta "${query}" no registrado en el padrón.`);
          setScanInput('');
          return;
        }

        await procesarSocioDirecto(socio);
      } finally {
        isScanningLock.current = false;
      }
    },
    [members, procesarSocioDirecto]
  );

  const handleScanSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      await procesarQuery(scanInput);
    },
    [scanInput, procesarQuery]
  );

  return {
    scanInput,
    setScanInput,
    lastScannedSocio,
    setLastScannedSocio,
    lastScanStatus,
    setLastScanStatus,
    lastScanMessage,
    setLastScanMessage,
    scanInputRef,
    handleScanSubmit,
    procesarQuery,
    procesarSocioDirecto,
    registrarIngreso,
    playTone,
    resetScanner,
  };
}
