import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { getLocalPeruDateString, calculateDaysRemaining, addDaysToLocalPeruDate, addMonthsToPeruDate } from '../../lib/dateUtils';
import { motion, AnimatePresence } from 'motion/react';
import {
  Receipt,
  CreditCard,
  Banknote,
  QrCode,
  CheckCircle2,
  Printer,
  Smartphone,
  AlertTriangle,
  Search,
  DollarSign,
  Users,
  Clock,
  Sun,
  Sunset,
  Moon,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  RefreshCw,
  Wifi,
  WifiOff,
  Barcode,
  ShieldAlert,
  User,
  UserPlus,
  UserCheck,
  CalendarClock,
  MessageCircle,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  X,
  Volume2,
  VolumeX,
  Camera,
  Copy,
  Mail,
  Eye,
} from 'lucide-react';
import PortalHeader from '../../components/portal/PortalHeader';
import ReceiptModal from '../../components/portal/ReceiptModal';
import TicketDetailModal, { TicketVentaModalData } from '../../components/portal/TicketDetailModal';
import OmniScanToast from '../../components/portal/OmniScanToast';
import CameraScannerModal from '../../components/portal/CameraScannerModal';
import { extraerDniPeru } from '../../lib/dniParser';
import {
  speakGymAnnouncement,
  playAccessAlert,
  broadcastLiveScan,
  subscribeToLiveScans,
  isVoiceAlertsEnabled,
  setVoiceAlertsEnabled,
} from '../../lib/audioVoiceAlerts';
import {
  GymMember,
  getStoredMembers,
  saveStoredMembers,
  generateNextMemberId,
  reloadFreshMembersFromExcel,
  getStoredCatalogPlans,
  CatalogPlanOption,
} from '../../data/gymStore';
import {
  SocioRecepcion,
  AsistenciaActiva,
  ProductoPOS,
  ItemVentaPOS,
  ResultadoVentaPOS,
  fetchSociosParaRecepcion,
  fetchSocioEstadoPorDni,
  cargarAsistenciasActivas90Min,
  registrarAsistencia,
  procesarColaAsistenciasOffline,
  procesarColaVentasOffline,
  obtenerProductosInventario,
  registrarVentaPOS,
  registerGymMember,
  renovarMembresiaSocio,
  payMemberBalance,
  updateMemberProfile,
  asignarDniYActivarCuenta,
  validarDocumentoSocio,
  normalizeDateToISO,
  subscribeToGymRealtime,
  getGymMembers,
  obtenerHistorialVentasLocal,
  AuditoriaVentaItem,
} from '../../lib/supabaseDb';
import { isSupabaseConfigured } from '../../lib/supabase';
import MemberProfileModal from '../../components/portal/MemberProfileModal';

const DEFAULT_PLANS_CATALOG = getStoredCatalogPlans();

const COACHES_BY_SHIFT = {
  manana: 'Coach Marcos Rivas (Mañana)',
  tarde: 'Coach Valeria Gómez (Tarde)',
  noche: 'Coach Daniel Quispe (Noche)',
};

// Generador de audio Web Audio API y vibración háptica móvil
function playTone(type: 'success' | 'warning' | 'error' | 'rebote') {
  playAccessAlert(type);
}

export type CajaTab = 'acceso' | 'inscripcion' | 'crm' | 'cobros' | 'pos';

export default function CajaDashboard() {
  // Pestaña activa ordenada por prioridad
  const [activeTab, setActiveTab] = useState<CajaTab>('acceso');

  // Estado general de socios
  const [members, setMembers] = useState<GymMember[]>(getStoredMembers());
  const [sociosMap, setSociosMap] = useState<Map<string, SocioRecepcion>>(new Map());
  const [listaSociosRecepcion, setListaSociosRecepcion] = useState<SocioRecepcion[]>([]);
  const [asistenciasActivas, setAsistenciasActivas] = useState<AsistenciaActiva[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [offlinePendingCount, setOfflinePendingCount] = useState<number>(0);
  const [isLoadingSocios, setIsLoadingSocios] = useState<boolean>(true);

  // Asignación de DNI a atletas sin DNI
  const [socioParaAsignarDni, setSocioParaAsignarDni] = useState<SocioRecepcion | null>(null);
  const [nuevoDniInput, setNuevoDniInput] = useState('');
  const [nuevoEmailInput, setNuevoEmailInput] = useState('');
  const [nuevoCelularInput, setNuevoCelularInput] = useState('');
  const [isSubmittingDni, setIsSubmittingDni] = useState(false);
  const [errorAsignarDni, setErrorAsignarDni] = useState<string | null>(null);

  const handleAbrirAsignarDni = (socio: SocioRecepcion, dniInicial: string = '') => {
    setSocioParaAsignarDni(socio);
    const initialDni = dniInicial || (/^\d{8}$/.test(scannedDniInput.trim()) ? scannedDniInput.trim() : '');
    setNuevoDniInput(initialDni);
    const memberRel = members.find((m) => m.id === socio.id);
    setNuevoEmailInput(socio.email || memberRel?.email || '');
    setNuevoCelularInput(socio.celular || memberRel?.phone || '');
    setErrorAsignarDni(null);
  };

  // Escáner manual e interactivo
  const [scannedDniInput, setScannedDniInput] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(isVoiceAlertsEnabled);
  const [lastScanResult, setLastScanResult] = useState<{
    status: 'al_dia' | 'por_vencer' | 'con_deuda' | 'vencido' | 'rebote' | 'no_encontrado' | 'no_inscrito' | null;
    socio: SocioRecepcion | null;
    dni: string;
    message: string;
    timestamp: number;
    reboteMinutos?: number;
  }>({
    status: null,
    socio: null,
    dni: '',
    message: '',
    timestamp: 0,
  });
  const [showOmniToast, setShowOmniToast] = useState(false);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);

  // CRM State
  const [crmSearch, setCrmSearch] = useState('');
  const [crmFilter, setCrmFilter] = useState<'todos' | 'por_vencer' | 'vencidos' | 'vigentes' | 'con_deuda'>('todos');
  const [crmShiftFilter, setCrmShiftFilter] = useState<'todos' | 'manana' | 'tarde' | 'noche'>('todos');
  const [crmPage, setCrmPage] = useState(1);
  const crmPageSize = 25;

  // Cobros & Deudas State
  const [cobrosSearch, setCobrosSearch] = useState('');

  // Contador de refresco local de 60 segundos (Cero polling Supabase)
  const [, setTimerTick] = useState(0);

  // Formulario de Nueva Inscripción con Catálogo Dinámico en Vivo
  const [plansCatalog, setPlansCatalog] = useState<CatalogPlanOption[]>(DEFAULT_PLANS_CATALOG);
  const [selectedPlan, setSelectedPlan] = useState<CatalogPlanOption>(
    () => DEFAULT_PLANS_CATALOG[1] || DEFAULT_PLANS_CATALOG[0] || { name: '1 Mes · Musculación Libre', price: 80, months: 1, category: 'general' }
  );

  useEffect(() => {
    const handleUpdate = () => {
      const fresh = getStoredCatalogPlans();
      setPlansCatalog(fresh);
      setSelectedPlan((prev) => fresh.find((p) => p.name === prev.name) || fresh[0]);
    };
    window.addEventListener('gym-plans-updated', handleUpdate);
    return () => window.removeEventListener('gym-plans-updated', handleUpdate);
  }, []);
  const [clientName, setClientName] = useState('');
  const [clientDni, setClientDni] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientShift, setClientShift] = useState<'manana' | 'tarde' | 'noche'>('manana');
  const [isAdvancePayment, setIsAdvancePayment] = useState(false);
  const [advanceAmount, setAdvanceAmount] = useState<number>(50);
  const [dueDateDays, setDueDateDays] = useState<number>(10);
  const [paymentMethod, setPaymentMethod] = useState<'yape' | 'plin' | 'efectivo' | 'tarjeta'>('yape');
  const [docVerifiedInPerson, setDocVerifiedInPerson] = useState(true);

  // Helper para resetear formulario de inscripción
  const handleResetForm = () => {
    setClientName('');
    setClientDni('');
    setClientEmail('');
    setClientPhone('');
    setScannedDniInput('');
    setIsAdvancePayment(false);
  };

  // Helper para pre-rellenar datos de socio en renovación o búsqueda DNI
  const handlePreFillMember = (member: GymMember) => {
    setClientDni(member.dni || '');
    setClientName(member.name || '');
    setClientEmail(member.email || '');
    setClientPhone(member.phone || '');
    if (member.shift) setClientShift(member.shift);
  };

  // Modales
  const [liquidatingMember, setLiquidatingMember] = useState<GymMember | null>(null);
  const [customAbonoAmount, setCustomAbonoAmount] = useState<number>(0);
  const [isSubmittingLiquidate, setIsSubmittingLiquidate] = useState(false);
  const [profileModalMember, setProfileModalMember] = useState<GymMember | null>(null);
  const [profileModalTab, setProfileModalTab] = useState<'personal' | 'membership' | 'shift' | 'documentos'>('personal');
  const [liquidateMethod, setLiquidateMethod] = useState<'yape' | 'plin' | 'efectivo' | 'tarjeta'>('yape');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Modal de Credenciales de Acceso y Asistencia de Bienvenida
  const [credencialesModal, setCredencialesModal] = useState<{
    nombre: string;
    dni: string;
    email?: string | null;
    phone?: string | null;
    plan: string;
    asistenciaMarcada: boolean;
    hora: string;
    member?: GymMember;
    amount?: number;
    paymentType?: string;
    paymentMethod?: string;
  } | null>(null);
  const [copiedCredenciales, setCopiedCredenciales] = useState(false);

  // Modal de Boleta Membresía
  const [receiptModal, setReceiptModal] = useState<{
    isOpen: boolean;
    member: GymMember | null;
    amount: number;
    type: string;
    method: string;
  }>({
    isOpen: false,
    member: null,
    amount: 0,
    type: '',
    method: '',
  });

  // Terminal POS State
  const [productos, setProductos] = useState<ProductoPOS[]>([]);
  const [categoriaSeleccionada, setCategoriaSeleccionada] = useState<string>('Todos');
  const [filtroProducto, setFiltroProducto] = useState<string>('');
  const [carrito, setCarrito] = useState<{ producto: ProductoPOS; cantidad: number }[]>([]);
  const [metodoPagoPOS, setMetodoPagoPOS] = useState<'yape' | 'plin' | 'efectivo' | 'tarjeta'>('yape');
  const [clienteNombrePOS, setClienteNombrePOS] = useState<string>('Cliente Mostrador');
  const [clienteDniPOS, setClienteDniPOS] = useState<string>('');
  const [ticketModal, setTicketModal] = useState<ResultadoVentaPOS | null>(null);
  const [mostrarHistorialTickets, setMostrarHistorialTickets] = useState(false);
  const [ticketsHistorial, setTicketsHistorial] = useState<AuditoriaVentaItem[]>([]);
  const [selectedTicketDetail, setSelectedTicketDetail] = useState<TicketVentaModalData | null>(null);
  const [isProcessingSale, setIsProcessingSale] = useState(false);

  // Buffer del Lector de Código de Barras 1D
  const scannerBufferRef = useRef<{
    chars: string[];
    timestamps: number[];
    startValue: string;
  }>({
    chars: [],
    timestamps: [],
    startValue: '',
  });

  // 1. CARGA INICIAL: ÍNDICE EN MEMORIA, ASISTENCIAS Y PRODUCTOS
  const sincronizarDatosIniciales = useCallback(async () => {
    setIsLoadingSocios(true);
    try {
      // Cargar socios ligeros
      const socios = await fetchSociosParaRecepcion();
      setListaSociosRecepcion(socios);
      const newMap = new Map<string, SocioRecepcion>();
      socios.forEach((s) => {
        if (s.dni) {
          newMap.set(s.dni, s);
        }
      });
      setSociosMap(newMap);

      // Cargar asistencias de los últimos 90 min
      const asistencias = await cargarAsistenciasActivas90Min();
      setAsistenciasActivas(asistencias);

      // Cargar productos del inventario
      const prods = await obtenerProductosInventario();
      setProductos(prods);

      // Revisar si hay cola offline
      const rawQueue = localStorage.getItem('trankilandia_asistencias_offline');
      if (rawQueue) {
        const queue = JSON.parse(rawQueue);
        setOfflinePendingCount(queue.length);
      }
    } catch {}
    setIsLoadingSocios(false);
  }, []);

  useEffect(() => {
    sincronizarDatosIniciales();
  }, [sincronizarDatosIniciales]);

  // Sincronización reactiva en tiempo real multi-dispositivo (Supabase Realtime, Storage y Eventos Locales)
  useEffect(() => {
    // 1. Manejador para recargar lista de socios sin congelar la UI
    const handleSociosChange = async () => {
      try {
        const freshMembers = await getGymMembers();
        setMembers(freshMembers);
        const freshSocios = await fetchSociosParaRecepcion();
        setListaSociosRecepcion(freshSocios);
        const newMap = new Map<string, SocioRecepcion>();
        freshSocios.forEach((s) => {
          if (s.dni) newMap.set(s.dni, s);
        });
        setSociosMap(newMap);
      } catch (err) {
        console.warn('Error sincronizando socios en tiempo real:', err);
      }
    };

    // 2. Manejador para nueva asistencia en tiempo real remoto
    const handleAsistenciasChange = (payload: any) => {
      const newAsistencia = payload?.new;
      if (!newAsistencia) return;

      const item: AsistenciaActiva = {
        id: newAsistencia.id,
        socio_id: newAsistencia.socio_id,
        dni: newAsistencia.dni,
        nombre: newAsistencia.nombre,
        turno: (newAsistencia.turno as 'manana' | 'tarde' | 'noche') || 'manana',
        fecha_ingreso: newAsistencia.fecha_ingreso || new Date().toISOString(),
      };

      setAsistenciasActivas((prev) => {
        const exists = prev.some(
          (a) =>
            String(a.id) === String(item.id) ||
            (a.dni === item.dni && Math.abs(new Date(a.fecha_ingreso).getTime() - new Date(item.fecha_ingreso).getTime()) < 5000)
        );
        if (exists) return prev;
        return [item, ...prev];
      });
    };

    // 3. Suscripción al canal Supabase Realtime
    const unsubscribeRealtime = subscribeToGymRealtime({
      onSociosChange: handleSociosChange,
      onAsistenciasChange: handleAsistenciasChange,
    });

    // 4. Escuchar eventos 'storage' entre pestañas/ventanas
    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === 'trankilandia_members_v1' ||
        e.key === 'trankilandia_members_v3' ||
        e.key === 'trankilandia_members' ||
        e.key.includes('members')
      ) {
        const fresh = getStoredMembers();
        setMembers(fresh);
        sincronizarDatosIniciales();
      }
      if (
        e.key === 'trankilandia_asistencias_sesion' ||
        e.key === 'trankilandia_asistencias_offline'
      ) {
        cargarAsistenciasActivas90Min().then((asist) => {
          setAsistenciasActivas(asist);
        });
      }
    };

    // 5. Escuchar evento de actualización local en la misma ventana/pestaña
    const handleMembersUpdated = () => {
      const fresh = getStoredMembers();
      setMembers(fresh);
      sincronizarDatosIniciales();
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('gym-members-updated', handleMembersUpdated);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('gym-members-updated', handleMembersUpdated);
      unsubscribeRealtime();
    };
  }, [sincronizarDatosIniciales]);

  // Manejo de conexión online / offline
  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      const [syncedAsistencias, syncedVentas] = await Promise.all([
        procesarColaAsistenciasOffline(),
        procesarColaVentasOffline(),
      ]);
      if (syncedAsistencias > 0 || syncedVentas > 0) {
        setOfflinePendingCount(0);
        setSuccessMessage(`Conexión restablecida. Sincronizadas ${syncedAsistencias} asistencias y ${syncedVentas} ventas POS pendientes.`);
        setTimeout(() => setSuccessMessage(null), 4000);
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Escuchar escaneos remotos en vivo (para cuando Marisol está limpiando con su móvil)
  useEffect(() => {
    const unsubscribe = subscribeToLiveScans((event) => {
      if (Date.now() - event.timestamp > 8000) return;

      setLastScanResult({
        status: event.status,
        socio: {
          id: event.id,
          dni: event.dni,
          nombre: event.athleteName,
          plan: event.plan,
          turno: event.shift,
          saldo_pendiente: event.balanceDue || 0,
          dias_restantes: event.daysRemaining,
        } as SocioRecepcion,
        dni: event.dni,
        message: event.alertTitle,
        timestamp: event.timestamp,
      });
      setShowOmniToast(true);
    });

    return unsubscribe;
  }, []);

  // Intervalo local de 60s para refrescar aforo y limpiar asistencias expiradas
  useEffect(() => {
    const interval = setInterval(() => {
      setTimerTick((t) => t + 1);
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // 2. CÁLCULO LOCAL DE AFORO EN VIVO (ÚLTIMOS 90 MINUTOS)
  const aforoEnVivo = useMemo(() => {
    const now = Date.now();
    const activas90 = asistenciasActivas.filter(
      (a) => now - new Date(a.fecha_ingreso).getTime() < 90 * 60 * 1000
    );

    const dnisUnicos = new Set(activas90.map((a) => a.dni));
    const manana = activas90.filter((a) => a.turno === 'manana').length;
    const tarde = activas90.filter((a) => a.turno === 'tarde').length;
    const noche = activas90.filter((a) => a.turno === 'noche').length;

    return {
      total: dnisUnicos.size,
      activas: activas90,
      manana,
      tarde,
      noche,
      capacidadMax: 80,
      porcentaje: Math.min(100, Math.round((dnisUnicos.size / 80) * 100)),
    };
  }, [asistenciasActivas]);

  // 3. PROCESAMIENTO RÁPIDO DE INGRESO CON DETECCIÓN INTELIGENTE (VENCIDA, POR VENCER, AL DÍA, DEUDA)
  const procesarIngresoPorDni = useCallback(
    async (dniInput: string) => {
      // Extraer y normalizar DNI (soporta DNI Azul 9 dígitos, asteriscos, MRZ, PDF417 y DNIe)
      const parsedDni = extraerDniPeru(
        dniInput,
        new Set([...listaSociosRecepcion.map((s) => s.dni), ...members.map((m) => m.dni || '')].filter(Boolean))
      );
      const cleanDni = (parsedDni || dniInput.replace(/\D/g, '').slice(0, 8) || dniInput).trim();
      if (!cleanDni) return;

      const now = Date.now();

      // A) Comprobar Anti-Rebote en memoria (última hora: 60 minutos)
      const ingresoReciente = asistenciasActivas.find(
        (a) =>
          (a.dni === cleanDni || a.socio_id === cleanDni) &&
          now - new Date(a.fecha_ingreso).getTime() < 60 * 60 * 1000
      );

      if (ingresoReciente) {
        const diffMin = Math.max(
          1,
          Math.round((now - new Date(ingresoReciente.fecha_ingreso).getTime()) / 60000)
        );
        playTone('rebote');
        const socioExistente =
          sociosMap.get(cleanDni) ||
          listaSociosRecepcion.find(
            (s) => (s.dni && s.dni === cleanDni) || s.id.toUpperCase() === cleanDni.toUpperCase()
          ) ||
          null;

        const spokenText = `${socioExistente?.nombre || 'Socio'}, ya registraste ingreso hace ${diffMin} minutos.`;
        speakGymAnnouncement(spokenText);

        setLastScanResult({
          status: 'rebote',
          socio: socioExistente,
          dni: cleanDni,
          message: `YA REGISTRÓ INGRESO HACE ${diffMin} MIN (ANTI-REBOTE ACTIVO)`,
          timestamp: now,
          reboteMinutos: diffMin,
        });
        setShowOmniToast(true);
        return;
      }

      // B) Buscar socio en el índice en memoria (< 2ms) o por ID (MEM-XXX)
      let socio = sociosMap.get(cleanDni);
      if (!socio) {
        socio = listaSociosRecepcion.find(
          (s) =>
            (s.dni && s.dni.trim() === cleanDni) ||
            (s.id && s.id.toUpperCase() === cleanDni.toUpperCase())
        );
      }

      // Fallback directo a base local de miembros (garantiza encontrar recién inscritos)
      if (!socio) {
        const localList = members.length > 0 ? members : getStoredMembers();
        const found = localList.find(
          (m) =>
            (m.dni && m.dni.trim() === cleanDni) ||
            (m.id && m.id.toUpperCase() === cleanDni.toUpperCase())
        );
        if (found) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          let diasRestantes = 0;
          if (found.expiresAt) {
            const expDate = new Date(found.expiresAt);
            if (!isNaN(expDate.getTime())) {
              expDate.setHours(0, 0, 0, 0);
              diasRestantes = Math.ceil((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            }
          }
          const socioCreado: SocioRecepcion = {
            id: found.id,
            dni: found.dni || cleanDni,
            nombre: found.name,
            plan: found.plan,
            precio_plan: found.planPrice,
            tipo_pago: found.paymentType,
            adelanto_pagado: found.advancePaid,
            saldo_pendiente: found.balanceDue,
            fecha_limite_pago: found.paymentDueDate || null,
            fecha_fin: found.expiresAt,
            turno: found.shift || 'manana',
            coach_asignado: found.coachName || 'Coach Marcos Rivas',
            dias_restantes: diasRestantes,
            estado_calculado:
              found.membershipStatus === 'inactive' || diasRestantes < 0
                ? 'vencido'
                : diasRestantes <= 5
                ? 'por_vencer'
                : 'activo',
            tiene_deuda_activa: (found.balanceDue || 0) > 0,
            numero_boleta: found.receiptNumber,
          };
          socio = socioCreado;
          setSociosMap((prev) => new Map(prev).set(socioCreado.dni, socioCreado));
          setListaSociosRecepcion((prev) => [socioCreado, ...prev.filter((p) => p.dni !== socioCreado.dni)]);
        }
      }

      if (!socio) {
        playTone('error'); // Dos beeps cortos graves
        const spokenText = `Alerta: DNI ${cleanDni} no registrado en el sistema.`;
        speakGymAnnouncement(spokenText);

        broadcastLiveScan({
          id: `unreg-${now}`,
          timestamp: now,
          status: 'no_inscrito',
          athleteName: `DNI ${cleanDni}`,
          dni: cleanDni,
          plan: 'No Registrado',
          spokenText,
          alertTitle: 'DNI No Registrado',
        });

        setLastScanResult({
          status: 'no_inscrito',
          socio: null,
          dni: cleanDni,
          message: `DNI ${cleanDni} NO REGISTRADO`,
          timestamp: now,
        });
        setShowOmniToast(true);
        return;
      }

      // Consultar estado fresco en Supabase si aparece vencido o con deuda antes de bloquear/avisar
      if (
        (socio.estado_calculado === 'vencido' || socio.dias_restantes < 0 || socio.saldo_pendiente > 0 || socio.precio_plan === 0) &&
        cleanDni.length === 8 &&
        isSupabaseConfigured()
      ) {
        const freshSocio = await fetchSocioEstadoPorDni(cleanDni);
        if (freshSocio) {
          socio = freshSocio;
          setSociosMap((prev) => new Map(prev).set(freshSocio.dni, freshSocio));
          setListaSociosRecepcion((prev) => {
            const idx = prev.findIndex((p) => p.id === freshSocio.id || p.dni === freshSocio.dni);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = freshSocio;
              return copy;
            }
            return [freshSocio, ...prev];
          });
        }
      }

      // Rellenar automáticamente datos en POS por comodidad
      setClienteNombrePOS(socio.nombre);
      setClienteDniPOS(socio.dni);

      // C) Membresía Congelada (Pausa médica o viaje)
      const isFrozen = socio.observaciones?.includes('[MEMBRESÍA CONGELADA]') || (socio as any).membership_status === 'congelado';
      if (isFrozen) {
        playTone('warning');
        const spokenText = `Atención: ${socio.nombre}, membresía congelada temporalmente.`;
        speakGymAnnouncement(spokenText);

        broadcastLiveScan({
          id: socio.id,
          timestamp: now,
          status: 'vencido',
          athleteName: socio.nombre,
          dni: cleanDni,
          plan: socio.plan,
          spokenText,
          alertTitle: 'Membresía Congelada',
        });

        setLastScanResult({
          status: 'vencido',
          socio,
          dni: cleanDni,
          message: `ACCESO PAUSADO · MEMBRESÍA CONGELADA (VIAJE O SALUD)`,
          timestamp: now,
        });
        setShowOmniToast(true);
        return;
      }

      // D) Membresía Vencida o Sin Membresía Activa
      const isSinPlan = socio.plan === 'Sin Membresía Activa' || socio.precio_plan === 0;
      const isExpired = socio.estado_calculado === 'vencido' || socio.dias_restantes < 0 || isSinPlan;

      if (isExpired) {
        playTone('warning'); // Tono grave 220Hz
        const message = isSinPlan
          ? `ACCESO DENEGADO · SOCIO SIN MEMBRESÍA ACTIVA`
          : `MEMBRESÍA VENCIDA HACE ${Math.abs(socio.dias_restantes)} DÍAS`;
        const spokenText = `Atención: ${socio.nombre}, membresía vencida.`;
        speakGymAnnouncement(spokenText);

        broadcastLiveScan({
          id: socio.id,
          timestamp: now,
          status: 'vencido',
          athleteName: socio.nombre,
          dni: cleanDni,
          plan: socio.plan,
          daysRemaining: socio.dias_restantes,
          balanceDue: socio.saldo_pendiente,
          shift: socio.turno,
          spokenText,
          alertTitle: 'Membresía Vencida',
        });

        setLastScanResult({
          status: 'vencido',
          socio,
          dni: cleanDni,
          message,
          timestamp: now,
        });
        setShowOmniToast(true);
        return;
      }

      // E) Membresía POR VENCER (Entre 0 y 5 días restantes)
      if (socio.dias_restantes >= 0 && socio.dias_restantes <= 5) {
        playTone('warning');
        const message = socio.dias_restantes === 0
          ? `¡MEMBRESÍA VENCE HOY! · PLAN ${socio.plan.toUpperCase()}`
          : `MEMBRESÍA POR VENCER (EN ${socio.dias_restantes} DÍA${socio.dias_restantes > 1 ? 'S' : ''}) · PLAN ${socio.plan.toUpperCase()}`;
        const spokenText = socio.dias_restantes === 0
          ? `Atención: ${socio.nombre}, tu membresía vence hoy.`
          : `Atención: ${socio.nombre}, tu membresía vence en ${socio.dias_restantes} días.`;
        speakGymAnnouncement(spokenText);

        const nuevaAsistencia: AsistenciaActiva = {
          id: `local-${now}`,
          socio_id: socio.id,
          dni: socio.dni || cleanDni,
          nombre: socio.nombre,
          turno: socio.turno,
          fecha_ingreso: new Date().toISOString(),
        };

        setAsistenciasActivas((prev) => [nuevaAsistencia, ...prev]);

        registrarAsistencia({
          socio_id: socio.id,
          dni: socio.dni || cleanDni,
          nombre: socio.nombre,
          turno: socio.turno,
        }).then((res) => {
          if (res.offlineQueued) {
            setOfflinePendingCount((c) => c + 1);
          }
        });

        broadcastLiveScan({
          id: socio.id,
          timestamp: now,
          status: 'por_vencer',
          athleteName: socio.nombre,
          dni: cleanDni,
          plan: socio.plan,
          daysRemaining: socio.dias_restantes,
          balanceDue: socio.saldo_pendiente,
          shift: socio.turno,
          spokenText,
          alertTitle: socio.dias_restantes === 0 ? 'Membresía Vence Hoy' : `Por Vencer (${socio.dias_restantes} días)`,
        });

        setLastScanResult({
          status: 'por_vencer',
          socio,
          dni: cleanDni,
          message,
          timestamp: now,
        });
        setShowOmniToast(true);
        return;
      }

      // F) Membresía Activa con Adelanto / Deuda Pendiente
      if (socio.saldo_pendiente > 0) {
        playTone('warning');
        const message = `INGRESO CON ADELANTO · DEUDA PENDIENTE: S/. ${socio.saldo_pendiente.toFixed(2)}`;
        const spokenText = `Atención: ${socio.nombre}, saldo pendiente de ${Math.round(socio.saldo_pendiente)} soles.`;
        speakGymAnnouncement(spokenText);

        const nuevaAsistencia: AsistenciaActiva = {
          id: `local-${now}`,
          socio_id: socio.id,
          dni: socio.dni || cleanDni,
          nombre: socio.nombre,
          turno: socio.turno,
          fecha_ingreso: new Date().toISOString(),
        };

        setAsistenciasActivas((prev) => [nuevaAsistencia, ...prev]);

        registrarAsistencia({
          socio_id: socio.id,
          dni: socio.dni || cleanDni,
          nombre: socio.nombre,
          turno: socio.turno,
        }).then((res) => {
          if (res.offlineQueued) {
            setOfflinePendingCount((c) => c + 1);
          }
        });

        broadcastLiveScan({
          id: socio.id,
          timestamp: now,
          status: 'con_deuda',
          athleteName: socio.nombre,
          dni: cleanDni,
          plan: socio.plan,
          daysRemaining: socio.dias_restantes,
          balanceDue: socio.saldo_pendiente,
          shift: socio.turno,
          spokenText,
          alertTitle: 'Saldo Pendiente',
        });

        setLastScanResult({
          status: 'con_deuda',
          socio,
          dni: cleanDni,
          message,
          timestamp: now,
        });
        setShowOmniToast(true);
        return;
      }

      // G) Membresía 100% Activa y al Día
      playTone('success'); // Beep agudo 880Hz
      const message = `ACCESO AUTORIZADO · PLAN ${socio.plan.toUpperCase()}`;
      const spokenText = `Bienvenido ${socio.nombre}, acceso autorizado.`;
      speakGymAnnouncement(spokenText);

      const nuevaAsistencia: AsistenciaActiva = {
        id: `local-${now}`,
        socio_id: socio.id,
        dni: socio.dni || cleanDni,
        nombre: socio.nombre,
        turno: socio.turno,
        fecha_ingreso: new Date().toISOString(),
      };

      setAsistenciasActivas((prev) => [nuevaAsistencia, ...prev]);

      registrarAsistencia({
        socio_id: socio.id,
        dni: socio.dni || cleanDni,
        nombre: socio.nombre,
        turno: socio.turno,
      }).then((res) => {
        if (res.offlineQueued) {
          setOfflinePendingCount((c) => c + 1);
        }
      });

      broadcastLiveScan({
        id: socio.id,
        timestamp: now,
        status: 'al_dia',
        athleteName: socio.nombre,
        dni: cleanDni,
        plan: socio.plan,
        daysRemaining: socio.dias_restantes,
        balanceDue: 0,
        shift: socio.turno,
        spokenText,
        alertTitle: 'Acceso Autorizado',
      });

      setLastScanResult({
        status: 'al_dia',
        socio,
        dni: cleanDni,
        message,
        timestamp: now,
      });
      setShowOmniToast(true);
    },
    [asistenciasActivas, sociosMap, listaSociosRecepcion, members]
  );

  // Búsqueda en vivo de atletas por Nombre, DNI o ID (flexible, sin distinción de tildes ni mayúsculas)
  const resultadosBusqueda = useMemo(() => {
    const rawQ = scannedDniInput.trim().toLowerCase();
    if (!rawQ || rawQ.length < 1) return [];

    const normalize = (str: string) =>
      str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const qNorm = normalize(rawQ);
    const qDigits = rawQ.replace(/\D/g, '');

    // Pool unificado: combina todo el padrón (members) y la data en tiempo real (listaSociosRecepcion)
    const mapById = new Map<string, SocioRecepcion>();

    // 1. Poblamos con members del padrón local (395 socios)
    members.forEach((m) => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      let diasRestantes = 0;
      if (m.expiresAt) {
        const expDate = new Date(normalizeDateToISO(m.expiresAt));
        if (!isNaN(expDate.getTime())) {
          expDate.setHours(0, 0, 0, 0);
          diasRestantes = Math.ceil((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        }
      }
      const isExpired = diasRestantes < 0 || m.membershipStatus === 'inactive';
      const item: SocioRecepcion = {
        id: m.id,
        dni: m.dni || '',
        nombre: m.name,
        plan: m.plan,
        precio_plan: m.planPrice,
        tipo_pago: m.paymentType,
        adelanto_pagado: m.advancePaid,
        saldo_pendiente: m.balanceDue,
        fecha_limite_pago: m.paymentDueDate || null,
        fecha_fin: m.expiresAt || '',
        turno: (m.shift as 'manana' | 'tarde' | 'noche') || 'manana',
        coach_asignado: m.coachName || 'Coach Marcos Rivas',
        dias_restantes: diasRestantes,
        estado_calculado: isExpired ? 'vencido' : diasRestantes <= 5 ? 'por_vencer' : 'activo',
        tiene_deuda_activa: m.balanceDue > 0,
        numero_boleta: m.receiptNumber || 'B001-000000',
        observaciones: m.observations || null,
        email: m.email || null,
        celular: m.phone || null,
      };
      mapById.set(m.id, item);
    });

    // 2. Sobrescribir con listaSociosRecepcion sincronizada
    listaSociosRecepcion.forEach((s) => {
      mapById.set(s.id, s);
    });

    const pool = Array.from(mapById.values());

    return pool
      .filter((s) => {
        const nameNorm = normalize(s.nombre || '');
        const matchName = nameNorm.includes(qNorm);
        const matchDni = (s.dni && s.dni.includes(rawQ)) || (qDigits.length >= 1 && s.dni && s.dni.includes(qDigits));
        const matchId = s.id && s.id.toLowerCase().includes(rawQ);
        return matchName || matchDni || matchId;
      })
      .slice(0, 12);
  }, [scannedDniInput, listaSociosRecepcion, members]);

  // Asignar DNI y Activar Cuenta de atleta
  const handleGuardarNuevoDni = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!socioParaAsignarDni) return;

    const cleanDni = nuevoDniInput.trim().replace(/\D/g, '');
    if (cleanDni.length !== 8) {
      setErrorAsignarDni('El DNI debe contener exactamente 8 dígitos.');
      return;
    }

    setIsSubmittingDni(true);
    setErrorAsignarDni(null);

    try {
      const emailVal = nuevoEmailInput.trim() || undefined;
      const celularVal = nuevoCelularInput.trim() || undefined;
      const res = await asignarDniYActivarCuenta(socioParaAsignarDni.id, cleanDni, emailVal, celularVal);
      setIsSubmittingDni(false);

      if (res.success && res.socioActualizado) {
        const updatedSocio = res.socioActualizado;

        // 1. Actualizar lista en memoria
        setListaSociosRecepcion((prev) =>
          prev.map((s) => (s.id === updatedSocio.id ? updatedSocio : s))
        );

        // 2. Actualizar mapa por DNI
        setSociosMap((prev) => {
          const next = new Map(prev);
          next.set(cleanDni, updatedSocio);
          return next;
        });

        // 3. Actualizar members general si existe
        setMembers((prev) =>
          prev.map((m) =>
            m.id === updatedSocio.id
              ? {
                  ...m,
                  dni: cleanDni,
                  ...(emailVal ? { email: emailVal } : {}),
                  ...(celularVal ? { phone: celularVal.replace(/\D/g, '').slice(0, 9) } : {}),
                }
              : m
          )
        );

        // 4. Cerrar modal y limpiar
        setSocioParaAsignarDni(null);
        setNuevoDniInput('');
        setNuevoEmailInput('');
        setNuevoCelularInput('');
        setScannedDniInput('');

        // 5. Alerta de éxito y procesar asistencia
        setSuccessMessage(
          `🎉 ¡DNI ${cleanDni} asignado a ${updatedSocio.nombre}! Cuenta activada con éxito.`
        );
        setTimeout(() => setSuccessMessage(null), 5000);

        procesarIngresoPorDni(cleanDni);

        // 6. Abrir modal de credenciales de bienvenida para WhatsApp o Copiar
        const horaActual = new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
        setCredencialesModal({
          nombre: updatedSocio.nombre,
          dni: cleanDni,
          plan: updatedSocio.plan,
          email: nuevoEmailInput.trim() || undefined,
          phone: nuevoCelularInput.trim() || undefined,
          asistenciaMarcada: true,
          hora: horaActual,
          member: res.member,
        });
      } else {
        setErrorAsignarDni(res.message);
      }
    } catch (err: unknown) {
      setIsSubmittingDni(false);
      setErrorAsignarDni(err instanceof Error ? err.message : 'Error al asignar DNI');
    }
  };

  // (El listener omnidireccional 1D/2D se encuentra activo globalmente abajo con integración al inventario POS)

  // 5. REGISTRAR NUEVA INSCRIPCIÓN / RENOVACIÓN CON TURNO
  const handleProcessRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim() || !clientDni.trim()) {
      alert('Por favor ingresa el nombre y DNI del socio.');
      return;
    }

    const price = selectedPlan.price;
    const paid = isAdvancePayment ? Math.min(advanceAmount, price) : price;
    const balance = isAdvancePayment ? Math.max(0, price - paid) : 0;

    const catalog = getStoredCatalogPlans();
    const matchedCatalogPlan = catalog.find((p) => p.name === selectedPlan.name);
    let planMonths = matchedCatalogPlan?.months ?? 1;
    if (matchedCatalogPlan?.months === undefined) {
      if (selectedPlan.name.includes('2 Mes')) planMonths = 2;
      else if (selectedPlan.name.includes('3 Mes') || selectedPlan.name.includes('Trimestral')) planMonths = 3;
      else if (selectedPlan.name.includes('4 Mes')) planMonths = 4;
      else if (selectedPlan.name.includes('6 Mes')) planMonths = 6;
      else if (selectedPlan.name.includes('8 Mes')) planMonths = 8;
      else if (selectedPlan.name.includes('1 Año') || selectedPlan.name.includes('Anual')) planMonths = 12;
      else if (selectedPlan.name.includes('Diario')) planMonths = 0;
    }

    const isEscolar = selectedPlan.name.toLowerCase().includes('escolar');
    const isUniv = selectedPlan.name.toLowerCase().includes('universit');
    const docStatus = (isEscolar || isUniv)
      ? (docVerifiedInPerson ? 'verificado' : 'pendiente')
      : undefined;

    const cleanDni = extraerDniPeru(clientDni) || clientDni.trim().replace(/\D/g, '').slice(0, 8);
    const existingMember =
      members.find((m) => m.dni && m.dni.trim() === cleanDni) ||
      getStoredMembers().find((m) => m.dni && m.dni.trim() === cleanDni);

    // Calcular fecha de inicio (continuidad si sigue vigente, hoy si venció) y vencimiento en meses
    const todayPeru = getLocalPeruDateString();
    const existingExp = existingMember?.expiresAt ? normalizeDateToISO(existingMember.expiresAt) : '';
    const fechaInicioPeru =
      existingMember && existingExp && existingExp >= todayPeru
        ? addDaysToLocalPeruDate(1, existingExp)
        : todayPeru;
    const expDateISO = addMonthsToPeruDate(fechaInicioPeru, planMonths);
    const durationDays = Math.max(1, calculateDaysRemaining(expDateISO, todayPeru));

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + dueDateDays);
    const dueDateFormatted = dueDate.toLocaleDateString('es-PE', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const nextNumber = members.length + 510;
    let memberToSave: GymMember;

    if (existingMember) {
      // MODO RENOVACIÓN DE SOCIO EXISTENTE (VÍA ÚNICA ATÓMICA: renovarMembresiaSocio)
      const receiptCode = `B001-000${nextNumber}`;
      await renovarMembresiaSocio({
        socioId: existingMember.id,
        plan: selectedPlan.name,
        precioPlan: price,
        tipoPago: isAdvancePayment ? 'advance' : 'full',
        adelantoPagado: paid,
        saldoPendiente: balance,
        fechaInicio: fechaInicioPeru,
        fechaFin: expDateISO,
        mesesDuracion: planMonths,
        fechaLimitePago: isAdvancePayment ? dueDateFormatted : undefined,
        metodoPago: paymentMethod,
        numeroBoleta: receiptCode,
        turno: clientShift,
        coachAsignado: COACHES_BY_SHIFT[clientShift],
        operador: 'Caja',
      });

      const refreshedList = getStoredMembers();
      setMembers(refreshedList);
      memberToSave = refreshedList.find((m) => m.id === existingMember.id) || {
        ...existingMember,
        plan: selectedPlan.name,
        planPrice: price,
        paymentType: isAdvancePayment ? 'advance' : 'full',
        advancePaid: paid,
        balanceDue: existingMember.balanceDue + balance,
        paymentMethod,
        receiptNumber: receiptCode,
        membershipStatus: 'active',
        expiresAt: expDateISO,
        registeredAt: fechaInicioPeru,
        coachName: COACHES_BY_SHIFT[clientShift],
        shift: clientShift,
      };
    } else {
      // MODO NUEVA INSCRIPCIÓN
      const assignedId =
        sociosMap.get(cleanDni)?.id ||
        generateNextMemberId(members);

      memberToSave = {
        id: assignedId,
        name: clientName.trim(),
        dni: cleanDni,
        email: clientEmail.trim() || `${cleanDni}@cliente.trankilandia.pe`,
        phone: clientPhone.trim(),
        plan: selectedPlan.name,
        planPrice: price,
        paymentType: isAdvancePayment ? 'advance' : 'full',
        advancePaid: paid,
        balanceDue: balance,
        paymentDueDate: isAdvancePayment ? dueDateFormatted : undefined,
        paymentMethod,
        receiptNumber: `B001-000${nextNumber}`,
        membershipStatus: 'active',
        expiresAt: expDateISO,
        coachName: COACHES_BY_SHIFT[clientShift],
        shift: clientShift,
        registeredAt: todayPeru,
        documentStatus: docStatus,
        documentType: isEscolar ? 'dni_escolar' : isUniv ? 'carnet_estudiante' : null,
        documentNotes: docVerifiedInPerson ? 'Verificado físicamente en mostrador de recepción' : undefined,
      };

      await registerGymMember(memberToSave);
      setMembers(getStoredMembers());
    }

    // Actualizar índice en memoria de recepción
    const nuevoSocioRecepcion: SocioRecepcion = {
      id: memberToSave.id,
      dni: memberToSave.dni || cleanDni,
      nombre: memberToSave.name,
      plan: memberToSave.plan,
      precio_plan: memberToSave.planPrice,
      tipo_pago: memberToSave.paymentType,
      adelanto_pagado: memberToSave.advancePaid,
      saldo_pendiente: memberToSave.balanceDue,
      fecha_limite_pago: memberToSave.paymentDueDate || null,
      fecha_fin: expDateISO,
      turno: clientShift,
      coach_asignado: memberToSave.coachName || COACHES_BY_SHIFT[clientShift],
      dias_restantes: durationDays,
      estado_calculado: 'activo',
      tiene_deuda_activa: balance > 0,
      numero_boleta: memberToSave.receiptNumber,
    };

    setSociosMap((prev) => {
      const next = new Map(prev);
      next.set(nuevoSocioRecepcion.dni, nuevoSocioRecepcion);
      return next;
    });

    setListaSociosRecepcion((prev) => {
      const filtered = prev.filter((s) => s.id !== nuevoSocioRecepcion.id && s.dni !== nuevoSocioRecepcion.dni);
      return [nuevoSocioRecepcion, ...filtered];
    });

    // Inmediatamente reflejar al socio como inscrito y al día (evita mensaje falso de "no inscrito")
    setLastScanResult({
      status: 'al_dia',
      socio: nuevoSocioRecepcion,
      dni: nuevoSocioRecepcion.dni,
      message: `¡INSCRIPCIÓN EXITOSA! ACCESO AUTORIZADO · PLAN ${nuevoSocioRecepcion.plan.toUpperCase()}`,
      timestamp: Date.now(),
    });
    setShowOmniToast(true);

    // Difundir en vivo a todos los dispositivos (móvil y mostrador)
    broadcastLiveScan({
      id: nuevoSocioRecepcion.id,
      timestamp: Date.now(),
      status: 'al_dia',
      athleteName: nuevoSocioRecepcion.nombre,
      dni: nuevoSocioRecepcion.dni,
      plan: nuevoSocioRecepcion.plan,
      daysRemaining: durationDays,
      balanceDue: balance,
      shift: clientShift,
      spokenText: `¡Bienvenido a Trankilandia Gym, ${nuevoSocioRecepcion.nombre}! Inscripción registrada con éxito.`,
      alertTitle: 'Inscripción Exitosa · Acceso Autorizado',
    });

    if (voiceEnabled) {
      playTone('success');
      speakGymAnnouncement(`¡Bienvenido a Trankilandia Gym, ${nuevoSocioRecepcion.nombre}!`);
    }

    // Auto-registro de asistencia de bienvenida si se inscribe hoy y está al día / con abono
    const nowTimestamp = Date.now();
    const horaActual = new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
    const todayStr = new Date().toDateString();

    const alreadyCheckedInToday = asistenciasActivas.some(
      (a) =>
        (a.dni === cleanDni || a.socio_id === memberToSave.id) &&
        new Date(a.fecha_ingreso).toDateString() === todayStr
    );

    let asistenciaMarcada = false;
    if (!alreadyCheckedInToday && (balance === 0 || paid > 0)) {
      const nuevaAsistencia: AsistenciaActiva = {
        id: `local-${nowTimestamp}`,
        socio_id: memberToSave.id,
        dni: cleanDni,
        nombre: memberToSave.name,
        turno: clientShift,
        fecha_ingreso: new Date().toISOString(),
      };

      setAsistenciasActivas((prev) => [nuevaAsistencia, ...prev]);

      registrarAsistencia({
        socio_id: memberToSave.id,
        dni: cleanDni,
        nombre: memberToSave.name,
        turno: clientShift,
      }).then((res) => {
        if (res?.offlineQueued) {
          setOfflinePendingCount((c) => c + 1);
        }
      });
      asistenciaMarcada = true;
    } else if (alreadyCheckedInToday) {
      asistenciaMarcada = true;
    }

    // Abrir modal de credenciales de acceso y bienvenida
    setCredencialesModal({
      nombre: memberToSave.name,
      dni: cleanDni,
      email: memberToSave.email,
      phone: memberToSave.phone,
      plan: memberToSave.plan,
      asistenciaMarcada,
      hora: horaActual,
      member: memberToSave,
      amount: paid,
      paymentType: isAdvancePayment ? 'Adelanto de Membresía' : 'Membresía Completa',
      paymentMethod,
    });

    setSuccessMessage(
      existingMember
        ? `¡Membresía de ${memberToSave.name} renovada con éxito! Vence el ${expDateISO}.`
        : isAdvancePayment
        ? `Inscripción registrada con éxito. Cobrado adelanto de S/. ${paid}.00 a ${memberToSave.name}. Saldo pendiente: S/. ${balance}.00.`
        : `Membresía cancelada al 100% (S/. ${price}.00) para ${memberToSave.name}. Turno: ${clientShift.toUpperCase()}.`
    );

    // Resetear formulario para evitar cruce de información
    handleResetForm();
  };

  // Helper para recordatorio de vencimiento por WhatsApp
  const handleSendWhatsAppReminder = (member: GymMember) => {
    const phone = (member.phone || '').replace(/\D/g, '');
    if (!phone || phone.length < 7) {
      alert(`El socio ${member.name} no cuenta con un número de celular válido registrado.`);
      return;
    }
    const cleanPhone = phone.length === 9 ? `51${phone}` : phone;
    const nowLima = getLocalPeruDateString();
    const exp = member.expiresAt || '';
    const diffDays = calculateDaysRemaining(exp, nowLima);
    const fechaFinFormateada = /^\d{4}-\d{2}-\d{2}$/.test(exp)
      ? `${exp.slice(8, 10)}/${exp.slice(5, 7)}/${exp.slice(0, 4)}`
      : exp;
    const esPlanSemanal = (member.plan || '').toLowerCase().includes('semana');

    let msg = '';
    if (diffDays < 0) {
      msg =
        `💪 ¡Hola, estimado(a) ${member.name}!\n\n` +
        `Te saludamos de TRANKILANDIA GYM. Te recordamos que tu membresía finalizó el ${fechaFinFormateada}.\n\n` +
        `🔥 ¡No dejes que tu progreso se detenga! Renueva tu membresía y sigue trabajando por esa mejor versión de ti.\n\n` +
        (esPlanSemanal
          ? `🎁 *Promo especial por ya ser cliente:* ¡Llévate *3 meses a S/. 180.00*!\n\n`
          : '') +
        `📲 Responde a este mensaje para coordinar tu renovación.\n\n` +
        `💳 Yape o Plin: 999 787 489.\n\n` +
        `❤️ ¡Te esperamos, Trankilover! Tu progreso es nuestra motivación.`;
    } else {
      const estadoMsg =
        diffDays === 0
          ? `tu membresía de ${member.plan} vence HOY ${fechaFinFormateada}`
          : `tu membresía de ${member.plan} vencerá el ${fechaFinFormateada} (en ${diffDays} días)`;
      msg = `¡Hola ${member.name}! 👋 Te saludamos de Trankilandia Gym 💪🏋️\n\nTe recordamos que ${estadoMsg}.\n\n💳 Puedes renovar fácilmente por Yape o Plin al número oficial: 999 787 489 (Trankilandia Gym) enviando tu comprobante por aquí, o en el mostrador del gimnasio.\n\n¡Te esperamos para seguir entrenando con tu coach ${member.coachName || 'oficial'}! 🔥`;
    }

    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  // Helper para recordatorio de deuda por WhatsApp
  const handleSendWhatsAppDebtReminder = (member: GymMember) => {
    const phone = (member.phone || '').replace(/\D/g, '');
    if (!phone || phone.length < 7) {
      alert(`El socio ${member.name} no cuenta con un número de celular válido registrado.`);
      return;
    }
    const cleanPhone = phone.length === 9 ? `51${phone}` : phone;
    const msg = `¡Hola ${member.name}! 👋 Te saludamos de Trankilandia Gym 💪\n\nTe recordamos que mantienes un saldo pendiente de S/. ${member.balanceDue}.00 de tu membresía "${member.plan}" (Adelantaste: S/. ${member.advancePaid}.00).\n\n📅 Plazo límite acordado: ${member.paymentDueDate || 'Esta semana'}.\n\n💳 Puedes yapear o plinear directamente al: 999 787 489 (Trankilandia Gym) y enviarnos tu captura por aquí, o cancelar en recepción en efectivo/tarjeta.\n\n¡Gracias por tu preferencia y a seguir entrenando con todo! 🔥`;

    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  // Helper para iniciar renovación
  const handleStartRenewal = (member: GymMember) => {
    handlePreFillMember(member);
    const matchedPlan = plansCatalog.find((p) => p.name.toLowerCase().includes((member.plan || '').toLowerCase())) || plansCatalog[0];
    setSelectedPlan(matchedPlan);
    setActiveTab('inscripcion');
  };

  // Helper para iniciar renovación directa desde escaneo (banner o toast)
  const handleRenovarDesdeEscaneo = (socioOrDni: SocioRecepcion | GymMember | string) => {
    const targetDni = typeof socioOrDni === 'string' ? socioOrDni : (socioOrDni.dni || '');
    const found = members.find((m) => m.dni === targetDni);
    if (found) {
      handleStartRenewal(found);
    } else {
      handleResetForm();
      setClientDni(targetDni);
      if (typeof socioOrDni !== 'string') {
        const anySocio = socioOrDni as any;
        setClientName(anySocio.nombre || anySocio.name || '');
        if (anySocio.email) setClientEmail(anySocio.email);
        if (anySocio.celular || anySocio.phone) {
          setClientPhone(anySocio.celular || anySocio.phone || '');
        }
        if (anySocio.turno || anySocio.shift) {
          setClientShift(anySocio.turno || anySocio.shift);
        }
        const matched = plansCatalog.find((p) => p.name.toLowerCase().includes((anySocio.plan || '').toLowerCase())) || plansCatalog[0];
        setSelectedPlan(matched);
      }
      setActiveTab('inscripcion');
    }
  };

  // Helper para inscribir directamente un DNI no registrado (banner o toast)
  const handleInscribirNuevoDni = (unregisteredDni: string) => {
    handleResetForm();
    setClientDni(unregisteredDni);
    setActiveTab('inscripcion');
  };

  // 6. COBRAR SALDO PENDIENTE (LIQUIDACIÓN O ABONO PARCIAL)
  const handleConfirmLiquidate = async () => {
    if (!liquidatingMember || isSubmittingLiquidate) return;

    const amountToCharge =
      customAbonoAmount > 0
        ? Math.min(liquidatingMember.balanceDue, customAbonoAmount)
        : liquidatingMember.balanceDue;

    if (amountToCharge <= 0) return;

    try {
      setIsSubmittingLiquidate(true);
      await payMemberBalance(liquidatingMember.id, liquidateMethod, amountToCharge);

      const newBalance = Math.max(0, liquidatingMember.balanceDue - amountToCharge);
      const newAdvance = liquidatingMember.advancePaid + amountToCharge;
      const isFull = newBalance === 0;

      const updated = members.map((m) => {
        if (m.id === liquidatingMember.id) {
          return {
            ...m,
            paymentType: isFull ? ('full' as const) : ('advance' as const),
            advancePaid: newAdvance,
            balanceDue: newBalance,
            paymentDueDate: isFull ? undefined : m.paymentDueDate,
            receiptNumber: `B001-000${members.length + 512} (${isFull ? 'Liquidación Total' : 'Abono Parcial'})`,
          };
        }
        return m;
      });

      setMembers(updated);
      saveStoredMembers(updated);

      // Actualizar socio en el mapa local
      const socioEnMapa = sociosMap.get(liquidatingMember.dni || '');
      if (socioEnMapa) {
        const socioActualizado: SocioRecepcion = {
          ...socioEnMapa,
          tipo_pago: isFull ? 'full' : 'advance',
          adelanto_pagado: newAdvance,
          saldo_pendiente: newBalance,
          fecha_limite_pago: isFull ? null : socioEnMapa.fecha_limite_pago,
          tiene_deuda_activa: !isFull,
        };
        setSociosMap((prev) => {
          const next = new Map(prev);
          next.set(socioActualizado.dni, socioActualizado);
          return next;
        });

        // Refrescar resultado del semáforo si coincide
        if (lastScanResult.dni === liquidatingMember.dni) {
          setLastScanResult({
            status: isFull ? 'al_dia' : 'con_deuda',
            socio: socioActualizado,
            dni: socioActualizado.dni,
            message: isFull
              ? `SALDO CANCELADO · MEMBRESÍA AL DÍA 100%`
              : `ABONO REGISTRADO · SALDO RESTANTE: S/. ${newBalance.toFixed(2)}`,
            timestamp: Date.now(),
          });
        }
      }

      const updatedMember = updated.find((m) => m.id === liquidatingMember.id);
      if (updatedMember) {
        setReceiptModal({
          isOpen: true,
          member: updatedMember,
          amount: amountToCharge,
          type: isFull ? 'Cancelación Total de Saldo' : 'Abono Parcial de Membresía',
          method: liquidateMethod,
        });
      }

      setSuccessMessage(
        `¡Abono de S/. ${amountToCharge.toFixed(2)} registrado con éxito a ${liquidatingMember.name}! Saldo restante: S/. ${newBalance.toFixed(2)}`
      );
      setLiquidatingMember(null);
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err: any) {
      console.error('[handleConfirmLiquidate] Error liquidando saldo:', err);
      alert(`No se pudo procesar el cobro: ${err?.message || 'Error de conexión'}`);
    } finally {
      setIsSubmittingLiquidate(false);
    }
  };

  // 7. FUNCIONES DEL TERMINAL PUNTO DE VENTA (POS)
  const agregarAlCarrito = (producto: ProductoPOS) => {
    if (producto.stock_actual <= 0) {
      alert(`El producto ${producto.nombre} está agotado.`);
      return;
    }

    setCarrito((prev) => {
      const existe = prev.find((item) => item.producto.id === producto.id);
      if (existe) {
        if (existe.cantidad >= producto.stock_actual) {
          alert(`No hay más stock disponible de ${producto.nombre} (Stock: ${producto.stock_actual}).`);
          return prev;
        }
        return prev.map((item) =>
          item.producto.id === producto.id ? { ...item, cantidad: item.cantidad + 1 } : item
        );
      }
      return [...prev, { producto, cantidad: 1 }];
    });
  };

  const modificarCantidadCarrito = (productoId: string, delta: number) => {
    setCarrito((prev) => {
      return prev
        .map((item) => {
          if (item.producto.id === productoId) {
            const nuevaCantidad = item.cantidad + delta;
            if (nuevaCantidad > item.producto.stock_actual) {
              alert(`Stock máximo disponible alcanzado (${item.producto.stock_actual}).`);
              return item;
            }
            return { ...item, cantidad: nuevaCantidad };
          }
          return item;
        })
        .filter((item) => item.cantidad > 0);
    });
  };

  const eliminarDelCarrito = (productoId: string) => {
    setCarrito((prev) => prev.filter((item) => item.producto.id !== productoId));
  };

  const totalCarrito = useMemo(() => {
    return carrito.reduce((sum, item) => sum + item.producto.precio_venta * item.cantidad, 0);
  }, [carrito]);

  const procesarVentaPOS = async () => {
    if (carrito.length === 0) {
      alert('Agrega al menos un producto al carrito para vender.');
      return;
    }

    setIsProcessingSale(true);
    try {
      const itemsPayload: ItemVentaPOS[] = carrito.map((c) => ({
        producto_id: c.producto.id,
        cantidad: c.cantidad,
      }));

      const res = await registrarVentaPOS(
        itemsPayload,
        metodoPagoPOS,
        clienteNombrePOS,
        clienteDniPOS
      );

      // Descontar inventario local
      setProductos((prev) =>
        prev.map((p) => {
          const enCarrito = carrito.find((c) => c.producto.id === p.id);
          if (enCarrito) {
            return { ...p, stock_actual: Math.max(0, p.stock_actual - enCarrito.cantidad) };
          }
          return p;
        })
      );

      playTone('success');
      setTicketModal(res);
      setCarrito([]);
      setClienteNombrePOS('Cliente Mostrador');
      setClienteDniPOS('');
    } catch (err: any) {
      playTone('error');
      alert(`Error al registrar venta: ${err.message || 'Compruebe conexión o stock.'}`);
    }
    setIsProcessingSale(false);
  };

  const productosFiltrados = useMemo(() => {
    return productos.filter((p) => {
      const coincideCat = categoriaSeleccionada === 'Todos' || p.categoria === categoriaSeleccionada;
      const coincideFiltro =
        p.nombre.toLowerCase().includes(filtroProducto.toLowerCase()) ||
        (p.codigo_barras && p.codigo_barras.includes(filtroProducto)) ||
        p.id.toLowerCase().includes(filtroProducto.toLowerCase());
      return coincideCat && coincideFiltro;
    });
  }, [productos, categoriaSeleccionada, filtroProducto]);

  // 8. MOTOR DEL LECTOR OMNIDIRECCIONAL 2D / 1D (SIEMPRE ACTIVO Y AUTO-CLASIFICADO)
  const procesarEntradaEscaner = useCallback(
    (scannedText: string) => {
      let code = scannedText.trim();
      if (!code) return;

      // A) Si estamos en la pestaña POS, o el código coincide con un producto del inventario
      const prod = productos.find(
        (p) => (p.codigo_barras && p.codigo_barras === code) || p.id.toUpperCase() === code.toUpperCase()
      );

      if (activeTab === 'pos' && prod) {
        agregarAlCarrito(prod);
        playTone('success');
        setSuccessMessage(`🛒 Producto agregado al carrito: ${prod.nombre} (S/. ${prod.precio_venta.toFixed(2)})`);
        setTimeout(() => setSuccessMessage(null), 3000);
        return;
      }

      // B) Si el lector 2D leyó un QR con estructura JSON (ej: {"dni":"73456789"} o {"id":"MEM-001"})
      if (code.startsWith('{') && code.endsWith('}')) {
        try {
          const parsed = JSON.parse(code);
          if (parsed.dni) code = String(parsed.dni).trim();
          else if (parsed.d) code = String(parsed.d).trim();
          else if (parsed.id) code = String(parsed.id).trim();
        } catch {}
      }

      // C) Si contiene una URL o parámetro DNI (ej: https://.../cliente?dni=73456789)
      const dniMatch = code.match(/[?&]dni=(\d{8})/);
      if (dniMatch) {
        code = dniMatch[1];
      }

      // D) Si es un código de producto escaneado fuera de POS, avisar al cajero
      if (prod && activeTab !== 'pos') {
        playTone('warning');
        setSuccessMessage(`ℹ️ Código de producto detectado (${prod.nombre}). Cambia a la pestaña POS para agregarlo.`);
        setTimeout(() => setSuccessMessage(null), 4000);
        return;
      }

      // E) Extraer y normalizar DNI (DNI Azul antiguo 9 dígitos, Code 39 asteriscos, MRZ, PDF417, DNIe)
      const parsedDni = extraerDniPeru(code);
      if (parsedDni) {
        code = parsedDni;
      }

      // F) Procesar el ingreso del atleta (con notificación flotante inmediata en cualquier pestaña)
      procesarIngresoPorDni(code);
    },
    [activeTab, productos, agregarAlCarrito, procesarIngresoPorDni]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const now = Date.now();
      const buf = scannerBufferRef.current;

      if (e.key === 'Enter') {
        if (buf.chars.length >= 4) {
          // Medir el delta promedio de tecleo (tolerante a pistolas 1D y DNIs azules antiguos)
          const totalDuration = now - buf.timestamps[0];
          const avgDelta = totalDuration / (buf.chars.length - 1);

          if (avgDelta < 110) {
            // Ráfaga comprobada de lector omnidireccional 2D o pistola láser 1D (< 110ms)
            e.preventDefault();
            e.stopPropagation();

            const scannedRaw = buf.chars.join('');

            // Restaurar input si el foco estaba en un campo de texto
            const activeEl = document.activeElement;
            if (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) {
              activeEl.value = buf.startValue;
            }

            // Limpiar buffer
            buf.chars = [];
            buf.timestamps = [];
            buf.startValue = '';

            // Procesar con el motor inteligente
            procesarEntradaEscaner(scannedRaw);
            return;
          }
        }
        // No fue ráfaga de escáner; resetear buffer
        buf.chars = [];
        buf.timestamps = [];
        buf.startValue = '';
        return;
      }

      // Capturar caracteres imprimibles (alfanuméricos y signos de JSON)
      if (e.key.length === 1) {
        if (buf.chars.length > 0) {
          const delta = now - buf.timestamps[buf.timestamps.length - 1];
          if (delta > 140) {
            // Tecleo manual humano lento (> 140ms): reiniciar captura
            const activeEl = document.activeElement;
            buf.chars = [e.key];
            buf.timestamps = [now];
            buf.startValue =
              activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement
                ? activeEl.value
                : '';
            return;
          }
        } else {
          // Primer caracter de una posible ráfaga del escáner
          const activeEl = document.activeElement;
          buf.startValue =
            activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement
              ? activeEl.value
              : '';
        }

        buf.chars.push(e.key);
        buf.timestamps.push(now);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [procesarEntradaEscaner]);

  // Socios con deuda
  const membersWithDebt = useMemo(() => members.filter((m) => m.balanceDue > 0), [members]);
  const totalDebts = useMemo(() => membersWithDebt.reduce((sum, m) => sum + m.balanceDue, 0), [membersWithDebt]);

  // Métricas consolidadas del CRM de Vencimientos
  const crmStats = useMemo(() => {
    let porVencer = 0;
    let vencidos = 0;
    let vigentes = 0;
    let conDeuda = 0;

    const nowLima = getLocalPeruDateString();

    members.forEach((m) => {
      const exp = m.expiresAt || '';
      const diffDays = calculateDaysRemaining(exp, nowLima);

      if (diffDays < 0) vencidos++;
      else if (diffDays <= 7) porVencer++;
      else vigentes++;

      if (m.balanceDue > 0) conDeuda++;
    });

    return {
      total: members.length,
      porVencer,
      vencidos,
      vigentes,
      conDeuda,
    };
  }, [members]);

  // Socios filtrados en el CRM (Búsqueda inteligente insensible a tildes)
  const filteredCrmMembers = useMemo(() => {
    const rawQuery = crmSearch.trim().toLowerCase();
    const normalize = (str: string) =>
      str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const query = normalize(rawQuery);
    const nowLima = getLocalPeruDateString();

    return members.filter((m) => {
      const matchesSearch =
        !query ||
        normalize(m.name || '').includes(query) ||
        (m.dni && m.dni.includes(rawQuery)) ||
        (m.phone && m.phone.includes(rawQuery)) ||
        normalize(m.plan || '').includes(query) ||
        (m.coachName && normalize(m.coachName).includes(query));

      if (!matchesSearch) return false;

      if (crmShiftFilter !== 'todos' && m.shift !== crmShiftFilter) {
        return false;
      }

      const exp = m.expiresAt || '';
      const diffDays = calculateDaysRemaining(exp, nowLima);

      if (crmFilter === 'por_vencer') return diffDays >= 0 && diffDays <= 7;
      if (crmFilter === 'vencidos') return diffDays < 0;
      if (crmFilter === 'vigentes') return diffDays > 7;
      if (crmFilter === 'con_deuda') return m.balanceDue > 0;

      return true;
    });
  }, [members, crmSearch, crmFilter, crmShiftFilter]);

  const paginatedCrmMembers = useMemo(() => {
    const start = (crmPage - 1) * crmPageSize;
    return filteredCrmMembers.slice(start, start + crmPageSize);
  }, [filteredCrmMembers, crmPage]);

  const totalCrmPages = Math.max(1, Math.ceil(filteredCrmMembers.length / crmPageSize));

  useEffect(() => {
    setCrmPage(1);
  }, [crmSearch, crmFilter, crmShiftFilter]);

  // Socios con deuda filtrados para Cobros
  const filteredDebtors = useMemo(() => {
    const rawQuery = cobrosSearch.trim().toLowerCase();
    const normalize = (str: string) =>
      str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const query = normalize(rawQuery);

    return membersWithDebt.filter((m) => {
      if (!query) return true;
      return (
        normalize(m.name || '').includes(query) ||
        (m.dni && m.dni.includes(rawQuery)) ||
        (m.phone && m.phone.includes(rawQuery)) ||
        normalize(m.plan || '').includes(query)
      );
    });
  }, [membersWithDebt, cobrosSearch]);

  return (
    <div className="min-h-screen bg-zinc-950 text-white font-sans pb-16 selection:bg-amber-400 selection:text-black">
      <PortalHeader
        currentRole="caja"
        title="Recepción, Acceso 1D & POS"
        subtitle="Control de Acceso Local-First · Aforo en Tiempo Real (90m) · Venta de Bebidas & Suplementos"
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* BARRA SUPERIOR DE ESTADO Y PESTAÑAS */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-zinc-900 border border-white/10 rounded-2xl p-3 sm:p-4">
          {/* Navegación por Pestañas */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0 max-w-full">
            {/* 1. Control Acceso */}
            <button
              type="button"
              onClick={() => setActiveTab('acceso')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap flex-shrink-0 ${
                activeTab === 'acceso'
                  ? 'bg-amber-400 text-black shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <QrCode className="w-4 h-4 flex-shrink-0" />
              <span>Acceso</span>
              {isLoadingSocios && <RefreshCw className="w-3 h-3 animate-spin text-zinc-400" />}
            </button>

            {/* 2. Nueva Inscripción */}
            <button
              type="button"
              onClick={() => setActiveTab('inscripcion')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap flex-shrink-0 ${
                activeTab === 'inscripcion'
                  ? 'bg-amber-400 text-black shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <UserPlus className="w-4 h-4 flex-shrink-0" />
              <span>Inscripción</span>
            </button>

            {/* 3. CRM Vencimientos */}
            <button
              type="button"
              onClick={() => setActiveTab('crm')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap flex-shrink-0 ${
                activeTab === 'crm'
                  ? 'bg-amber-400 text-black shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <CalendarClock className="w-4 h-4 flex-shrink-0" />
              <span>Vencimientos</span>
              {crmStats.porVencer > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                  {crmStats.porVencer}
                </span>
              )}
            </button>

            {/* 4. Cobros & Deudas */}
            <button
              type="button"
              onClick={() => setActiveTab('cobros')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap flex-shrink-0 ${
                activeTab === 'cobros'
                  ? 'bg-amber-400 text-black shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Receipt className="w-4 h-4 flex-shrink-0" />
              <span>Cobros</span>
              {membersWithDebt.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-red-500/20 text-red-300 text-[10px] font-bold">
                  {membersWithDebt.length}
                </span>
              )}
            </button>

            {/* 5. Punto de Venta (POS) */}
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap flex-shrink-0 ${
                activeTab === 'pos'
                  ? 'bg-amber-400 text-black shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <ShoppingCart className="w-4 h-4 flex-shrink-0" />
              <span>Venta POS</span>
              {carrito.length > 0 && (
                <span className="w-4 h-4 rounded-full bg-black text-amber-400 text-[10px] font-bold flex items-center justify-center">
                  {carrito.reduce((s, i) => s + i.cantidad, 0)}
                </span>
              )}
            </button>
          </div>

          {/* Medidor de Aforo, Lector Activo & Conexión */}
          <div className="flex items-center gap-3 flex-wrap">
            {/* Lector Omnidireccional Chip */}
            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-zinc-950 border border-white/5 text-xs text-zinc-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-[11px] font-medium">Lector 1D/2D Activo</span>
            </div>

            {/* Último Escaneo Rápido (si existe) */}
            {lastScanResult.status && (
              <button
                type="button"
                onClick={() => setShowOmniToast(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs transition-colors cursor-pointer"
                title="Ver último resultado del escáner"
              >
                <span className="text-zinc-400 text-[11px]">Último:</span>
                <span className="font-bold text-white text-[11px] max-w-[120px] truncate">
                  {lastScanResult.socio ? lastScanResult.socio.nombre.split(' ')[0] : `DNI ${lastScanResult.dni}`}
                </span>
                <span className={`text-[10px] font-bold ${
                  lastScanResult.status === 'al_dia'
                    ? 'text-emerald-400'
                    : lastScanResult.status === 'vencido' || lastScanResult.status === 'no_inscrito' || lastScanResult.status === 'no_encontrado'
                    ? 'text-red-400'
                    : 'text-amber-400'
                }`}>
                  {lastScanResult.status === 'al_dia'
                    ? '🟢'
                    : lastScanResult.status === 'vencido' || lastScanResult.status === 'no_inscrito' || lastScanResult.status === 'no_encontrado'
                    ? '🔴'
                    : '⚠️'}
                </span>
              </button>
            )}

            {/* Indicador de Aforo */}
            <div className="flex items-center gap-2 bg-zinc-950 border border-white/10 px-3 py-1.5 rounded-xl text-xs">
              <Users className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-zinc-400">Aforo:</span>
              <span className="text-white font-bold">{aforoEnVivo.total}</span>
              <span className="text-zinc-500">/ {aforoEnVivo.capacidadMax}</span>
            </div>

            {/* Estado Online / Conexión Supabase */}
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded-xl border ${
                !isSupabaseConfigured()
                  ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
                  : isOnline
                  ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
                  : 'text-red-400 bg-red-500/10 border-red-500/20'
              }`}
              title={
                !isSupabaseConfigured()
                  ? 'La aplicación no tiene configurada la VITE_SUPABASE_ANON_KEY. Los datos se guardan únicamente en este navegador.'
                  : isOnline
                  ? 'Conectado a la base de datos Supabase en tiempo real'
                  : 'Sin conexión a internet'
              }
            >
              {!isSupabaseConfigured() ? (
                <>
                  <WifiOff className="w-3 h-3 text-amber-400" />
                  <span className="hidden sm:inline">Modo Local (Falta API Key)</span>
                </>
              ) : isOnline ? (
                <>
                  <Wifi className="w-3 h-3 text-emerald-400" />
                  <span className="hidden sm:inline">Supabase En Vivo</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3 h-3 text-red-400" />
                  <span className="hidden sm:inline">Offline</span>
                </>
              )}
            </span>

            {/* Botón de Sincronización y Recarga de Padrón Excel */}
            <button
              type="button"
              onClick={async () => {
                if (window.confirm('¿Deseas recargar y sincronizar el padrón oficial con la data actual de Gym.xlsm?')) {
                  reloadFreshMembersFromExcel();
                  const fresh = getStoredMembers();
                  setMembers(fresh);
                  await sincronizarDatosIniciales();
                  setSuccessMessage(`¡Padrón de ${fresh.length} socios actualizado con éxito desde Gym.xlsm!`);
                  setTimeout(() => setSuccessMessage(null), 4000);
                }
              }}
              className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white border border-white/10 transition-colors cursor-pointer"
              title="Recargar y sincronizar padrón actualizado desde Gym.xlsm"
            >
              <RefreshCw className="w-3 h-3" />
              <span className="hidden sm:inline">Padrón ({members.length})</span>
            </button>

            {offlinePendingCount > 0 && (
              <button
                type="button"
                onClick={async () => {
                  const synced = await procesarColaAsistenciasOffline();
                  if (synced > 0) {
                    setOfflinePendingCount(0);
                    alert(`Sincronizadas ${synced} asistencias pendientes.`);
                  }
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-400 text-black px-2 py-1 rounded-xl cursor-pointer"
              >
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>{offlinePendingCount}</span>
              </button>
            )}
          </div>
        </div>

        {/* MENSAJES DE ALERTA O ÉXITO */}
        {successMessage && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-sm flex items-center gap-3 font-mono shadow-lg"
          >
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            <span>{successMessage}</span>
          </motion.div>
        )}

        {/* =========================================================================
            PESTAÑA 1: CONTROL DE ACCESO 1D & SEMÁFORO EN TIEMPO REAL
           ========================================================================= */}
        {activeTab === 'acceso' && (
          <div className="space-y-6">
            {/* HERO DEL ESCÁNER & SEMÁFORO VISUAL */}
            <section className="bg-zinc-900 border border-white/10 rounded-3xl p-5 sm:p-6 shadow-xl relative">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-white/10">
                <div className="flex items-center gap-3">
                  <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 text-amber-400 font-black">
                    <Barcode className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold uppercase text-white tracking-tight">
                      Control de Acceso
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Escanea el carnet del socio o escribe su DNI para registrar su ingreso.
                    </p>
                  </div>
                </div>

                {/* Controles: Botón de Anuncios por Voz */}
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !voiceEnabled;
                      setVoiceAlertsEnabled(next);
                      setVoiceEnabled(next);
                      if (next) {
                        speakGymAnnouncement('Alertas de voz activas en el gimnasio.');
                      }
                    }}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all border cursor-pointer ${
                      voiceEnabled
                        ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                        : 'bg-zinc-950 border-white/10 text-zinc-400 hover:text-white'
                    }`}
                    title="Anuncia por voz quién ingresa y el estado de su membresía"
                  >
                    {voiceEnabled ? <Volume2 className="w-4 h-4 text-amber-400" /> : <VolumeX className="w-4 h-4 text-zinc-500" />}
                    <span>{voiceEnabled ? 'Voz Activada' : 'Voz Silenciada'}</span>
                  </button>
                </div>
              </div>

              {/* Input Manual de DNI o Búsqueda por Nombre */}
              <div className="mt-6 relative">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = scannedDniInput.trim();
                    if (!trimmed) return;

                    // Extraer DNI inteligente (soporta DNI azul 9 dígitos, DNIe, etc.)
                    const cleanDni = extraerDniPeru(trimmed) || (trimmed.replace(/\D/g, '').length === 8 ? trimmed.replace(/\D/g, '') : null);
                    if (cleanDni) {
                      procesarIngresoPorDni(cleanDni);
                      setScannedDniInput('');
                      return;
                    }

                    if (resultadosBusqueda.length >= 1) {
                      const match = resultadosBusqueda[0];
                      if (match.dni) {
                        procesarIngresoPorDni(match.dni);
                        setScannedDniInput('');
                      } else {
                        handleAbrirAsignarDni(match, /^\d{8}$/.test(trimmed) ? trimmed : '');
                      }
                      return;
                    }

                    // Si no hubo coincidencia y se ingresó un código/DNI, procesarlo (alerta no registrado)
                    procesarIngresoPorDni(trimmed);
                    setScannedDniInput('');
                  }}
                  className="flex flex-col sm:flex-row gap-3"
                >
                  <div className="relative flex-1">
                    <Search className="w-5 h-5 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={scannedDniInput}
                      onChange={(e) => setScannedDniInput(e.target.value)}
                      placeholder="Escanear carnet o escribir DNI / nombre (soporta DNI azul y DNIe)..."
                      className="w-full pl-12 pr-10 py-3.5 bg-zinc-950 border border-white/10 rounded-2xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400 transition-colors shadow-inner"
                    />
                    {scannedDniInput && (
                      <button
                        type="button"
                        onClick={() => setScannedDniInput('')}
                        aria-label="Limpiar búsqueda"
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white p-1 rounded-lg transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* Botón Escáner Óptico con Cámara (DNI Azul & DNIe) */}
                  <button
                    type="button"
                    onClick={() => setIsCameraScannerOpen(true)}
                    className="flex items-center justify-center gap-2 px-4 py-3.5 bg-zinc-800 hover:bg-zinc-700 border border-white/10 rounded-2xl text-xs font-bold text-white transition-colors cursor-pointer"
                    title="Escanear DNI Azul o DNIe con la cámara del celular o computadora"
                  >
                    <Camera className="w-4 h-4 text-amber-400" />
                    <span>Cámara DNI</span>
                  </button>

                  <button
                    type="submit"
                    className="bg-amber-400 hover:bg-amber-300 text-black font-bold px-6 py-3.5 rounded-2xl text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 shadow-md shrink-0"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Marcar Ingreso</span>
                  </button>
                </form>

                {/* RESULTADOS EN VIVO DE BÚSQUEDA (Por Nombre, DNI o ID) */}
                {resultadosBusqueda.length > 0 && (
                  <div className="mt-4 bg-zinc-950 border-2 border-amber-400/50 rounded-2xl shadow-2xl p-3 sm:p-4 space-y-2 backdrop-blur-xl animate-in fade-in slide-in-from-top-2 duration-200">
                    <div className="px-2 py-1.5 text-xs font-mono text-zinc-400 font-bold uppercase tracking-wider flex items-center justify-between border-b border-white/10 pb-2.5">
                      <span className="text-white flex items-center gap-2">
                        <Users className="w-4 h-4 text-amber-400" />
                        <span>Atletas encontrados ({resultadosBusqueda.length}) para &quot;{scannedDniInput}&quot;:</span>
                      </span>
                      <span className="text-[11px] text-amber-400 font-mono bg-amber-400/10 px-2 py-0.5 rounded-lg border border-amber-400/20">
                        {resultadosBusqueda.length === 1 ? 'Presiona Enter o haz clic para marcar' : 'Selecciona el atleta'}
                      </span>
                    </div>

                    <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                      {resultadosBusqueda.map((s) => {
                        const isExpired = s.estado_calculado === 'vencido' || s.dias_restantes < 0;
                        const isPorVencer = s.estado_calculado === 'por_vencer';
                        return (
                          <div
                            key={s.id}
                            onClick={() => {
                              if (s.dni) {
                                if (isExpired) {
                                  handleRenovarDesdeEscaneo(s);
                                } else {
                                  procesarIngresoPorDni(s.dni);
                                  setScannedDniInput('');
                                }
                              } else {
                                handleAbrirAsignarDni(s, /^\d{8}$/.test(scannedDniInput.trim()) ? scannedDniInput.trim() : '');
                              }
                            }}
                            className="p-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800/90 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all hover:border-amber-400/50 cursor-pointer shadow-sm group"
                          >
                            <div className="flex items-center gap-3.5">
                              <div
                                className={`w-10 h-10 rounded-xl font-bold flex items-center justify-center text-sm font-mono shrink-0 border ${
                                  !s.dni
                                    ? 'bg-amber-400/10 border-amber-400/30 text-amber-400'
                                    : isExpired
                                    ? 'bg-red-500/10 border-red-500/30 text-red-400'
                                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                }`}
                              >
                                {(s.nombre[0] || 'A').toUpperCase()}
                              </div>
                              <div>
                                <div className="text-base font-bold text-white font-display flex items-center gap-2 flex-wrap">
                                  <span>{s.nombre}</span>
                                  {!s.dni ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                      ⚠️ Sin DNI
                                    </span>
                                  ) : (
                                    <span className="text-xs text-zinc-300 font-mono bg-white/5 px-2 py-0.5 rounded border border-white/10">
                                      DNI: {s.dni}
                                    </span>
                                  )}
                                  {isExpired ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-red-500/20 text-red-300 border border-red-500/30">
                                      Vencido ({Math.abs(s.dias_restantes)}d)
                                    </span>
                                  ) : isPorVencer ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                      Por Vencer ({s.dias_restantes}d)
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                      Al Día ({s.dias_restantes}d)
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-zinc-400 font-sans mt-1 flex items-center gap-2 flex-wrap">
                                  <span className="text-zinc-200 font-medium">{s.plan}</span>
                                  <span>·</span>
                                  <span className="uppercase text-[11px] font-mono text-zinc-300">Turno {s.turno}</span>
                                  <span>·</span>
                                  <span className="text-zinc-400 text-[11px] font-mono">{s.id}</span>
                                  {s.saldo_pendiente > 0 && (
                                    <>
                                      <span>·</span>
                                      <span className="text-red-400 font-bold font-mono bg-red-500/10 px-1.5 py-0.5 rounded">
                                        Debe S/. {s.saldo_pendiente.toFixed(2)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                              {s.dni ? (
                                isExpired ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRenovarDesdeEscaneo(s);
                                    }}
                                    className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-red-600 to-amber-500 hover:from-red-500 hover:to-amber-400 text-white font-black text-xs font-mono uppercase tracking-wider cursor-pointer shadow-md flex items-center gap-1.5 transition-all"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>Renovar Membresía</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      procesarIngresoPorDni(s.dni);
                                      setScannedDniInput('');
                                    }}
                                    className="px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black text-xs font-mono uppercase tracking-wider cursor-pointer shadow-lg shadow-emerald-400/20 flex items-center gap-1.5 transition-all"
                                  >
                                    <CheckCircle2 className="w-4 h-4" />
                                    <span>Marcar Ingreso</span>
                                  </button>
                                )
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleAbrirAsignarDni(s, /^\d{8}$/.test(scannedDniInput.trim()) ? scannedDniInput.trim() : '');
                                  }}
                                  className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-black text-xs font-mono uppercase tracking-wider cursor-pointer shadow-lg shadow-amber-400/20 flex items-center gap-1.5 transition-all"
                                >
                                  <UserCheck className="w-4 h-4" />
                                  <span>+ Asignar DNI &amp; Marcar</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* SEMÁFORO VISUAL INTERACTIVO */}
              <AnimatePresence mode="wait">
                {lastScanResult.status && (
                  <motion.div
                    key={lastScanResult.dni + lastScanResult.timestamp}
                    initial={{ opacity: 0, scale: 0.98, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98, y: -10 }}
                    className="mt-6"
                  >
                    {/* CASO 1: ANTI-REBOTE (INGRESÓ HACE MENOS DE 30 MIN) */}
                    {lastScanResult.status === 'rebote' && (
                      <div className="p-6 rounded-2xl bg-blue-500/10 border-2 border-blue-500/40 relative overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                          <div className="flex items-center gap-4">
                            <div className="p-3.5 rounded-2xl bg-blue-500 text-white flex-shrink-0 shadow-lg">
                              <Clock className="w-7 h-7" />
                            </div>
                            <div>
                              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-black uppercase bg-blue-500/20 text-blue-300 border border-blue-500/30">
                                <span>ℹ️ ANTI-REBOTE ACTIVO (30 MIN)</span>
                              </div>
                              <h3 className="text-xl font-black text-white font-display uppercase tracking-tight mt-1.5">
                                {lastScanResult.socio ? lastScanResult.socio.nombre : `DNI ${lastScanResult.dni}`}
                              </h3>
                              <p className="text-xs text-blue-200 font-mono mt-0.5">
                                Este socio ya registró su ingreso hace{' '}
                                <span className="font-bold text-white">{lastScanResult.reboteMinutos} minutos</span>. No se duplicó la asistencia en Supabase.
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CASO 2: SOCIO 100% AL DÍA (ACCESO PERMITIDO) */}
                    {lastScanResult.status === 'al_dia' && lastScanResult.socio && (
                      <div className="p-6 rounded-2xl bg-emerald-500/10 border-2 border-emerald-500/40 relative overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                          <div className="flex items-center gap-4">
                            <div className="p-3.5 rounded-2xl bg-emerald-500 text-black flex-shrink-0 shadow-lg">
                              <CheckCircle2 className="w-7 h-7" />
                            </div>
                            <div>
                              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                <span>🟢 ACCESO CONCEDIDO · MEMBRESÍA AL DÍA</span>
                              </div>
                              <h3 className="text-2xl font-black text-white font-display uppercase tracking-tight mt-1.5">
                                {lastScanResult.socio.nombre}
                              </h3>
                              <p className="text-xs text-zinc-300 font-mono mt-0.5">
                                DNI: <span className="font-bold text-white">{lastScanResult.socio.dni}</span> · Plan:{' '}
                                <span className="text-emerald-400 font-bold">{lastScanResult.socio.plan}</span> · Turno:{' '}
                                <span className="text-white font-bold uppercase">{lastScanResult.socio.turno}</span>
                              </p>
                              <div className="mt-3 flex items-center gap-3 text-[11px] font-mono text-zinc-400">
                                <span>Entrenador: <strong className="text-white">{lastScanResult.socio.coach_asignado}</strong></span>
                                <span>•</span>
                                <span>Vence en: <strong className="text-emerald-400">{lastScanResult.socio.dias_restantes} días</strong></span>
                              </div>

                              {/* Verificación de Documento para Planes con Descuento (Escolar / Universitario) */}
                              {(lastScanResult.socio.plan.toLowerCase().includes('escolar') || lastScanResult.socio.plan.toLowerCase().includes('universit')) && (() => {
                                const foundM = members.find((m) => m.dni === lastScanResult.socio?.dni);
                                const isDocOk = foundM?.documentStatus === 'verificado';
                                return (
                                  <div className="mt-3 pt-2.5 border-t border-emerald-500/20 flex items-center gap-3 flex-wrap text-xs font-mono">
                                    <span className="text-zinc-300 font-bold">Doc. Descuento:</span>
                                    {isDocOk ? (
                                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                        ✓ Verificado en Mostrador
                                      </span>
                                    ) : (
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse">
                                          🟡 Doc. Pendiente
                                        </span>
                                        {foundM && (
                                          <button
                                            type="button"
                                            onClick={async () => {
                                              await validarDocumentoSocio(foundM.id, 'verificado', 'Verificado en mostrador por recepción');
                                              const updated = getStoredMembers();
                                              setMembers(updated);
                                              setSuccessMessage(`¡Documento de ${foundM.name} validado físicamente en mostrador!`);
                                              setTimeout(() => setSuccessMessage(null), 3500);
                                            }}
                                            className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black font-black text-[11px] cursor-pointer shadow"
                                          >
                                            ✓ Validar en Mostrador
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const found = members.find((m) => m.dni === lastScanResult.socio?.dni);
                                if (found) {
                                  setReceiptModal({
                                    isOpen: true,
                                    member: found,
                                    amount: found.advancePaid,
                                    type: 'Membresía Completa',
                                    method: found.paymentMethod,
                                  });
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs font-mono text-zinc-300 hover:text-white transition-colors cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5 text-amber-400" />
                              <span>Boleta {lastScanResult.socio.numero_boleta}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const found = members.find((m) => m.dni === lastScanResult.socio?.dni);
                                if (found) setProfileModalMember(found);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs font-mono text-zinc-300 hover:text-white transition-colors cursor-pointer"
                            >
                              <User className="w-3.5 h-3.5 text-amber-400" />
                              <span>Gestionar Perfil</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CASO 3: SOCIO CON SALDO PENDIENTE (ADELANTO) */}
                    {lastScanResult.status === 'con_deuda' && lastScanResult.socio && (
                      <div className="p-6 rounded-2xl bg-amber-500/10 border-2 border-amber-500/50 relative overflow-hidden">
                        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                          <div className="flex items-start gap-4">
                            <div className="p-3.5 rounded-2xl bg-amber-500 text-black flex-shrink-0 shadow-lg">
                              <AlertTriangle className="w-7 h-7" />
                            </div>
                            <div>
                              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-mono font-black uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                                🟡 INGRESO CON ADELANTO · SALDO DEUDOR
                              </div>
                              <h3 className="text-2xl font-black text-white font-display uppercase tracking-tight mt-2">
                                {lastScanResult.socio.nombre}
                              </h3>
                              <p className="text-xs text-zinc-300 font-mono mt-0.5">
                                DNI: <span className="font-bold text-white">{lastScanResult.socio.dni}</span> · Plan:{' '}
                                <span className="text-amber-300 font-bold">{lastScanResult.socio.plan}</span>
                              </p>

                              <div className="mt-4 flex flex-wrap gap-3 text-xs font-mono">
                                <div className="p-2.5 rounded-xl bg-zinc-950/80 border border-white/10">
                                  <span className="text-zinc-400 block text-[10px] uppercase">Costo Total:</span>
                                  <span className="text-white font-bold text-sm">S/. {lastScanResult.socio.precio_plan.toFixed(2)}</span>
                                </div>
                                <div className="p-2.5 rounded-xl bg-zinc-950/80 border border-emerald-500/30">
                                  <span className="text-emerald-400 block text-[10px] uppercase">Abonado:</span>
                                  <span className="text-emerald-400 font-bold text-sm">S/. {lastScanResult.socio.adelanto_pagado.toFixed(2)}</span>
                                </div>
                                <div className="p-2.5 rounded-xl bg-zinc-950/80 border border-red-500/40">
                                  <span className="text-red-400 block text-[10px] uppercase font-black">SALDO DEUDOR:</span>
                                  <span className="text-red-400 font-black text-base">S/. {lastScanResult.socio.saldo_pendiente.toFixed(2)}</span>
                                </div>
                                <div className="p-2.5 rounded-xl bg-zinc-950/80 border border-white/10">
                                  <span className="text-zinc-400 block text-[10px] uppercase">Plazo Límite:</span>
                                  <span className="text-amber-400 font-bold text-sm">{lastScanResult.socio.fecha_limite_pago || 'En el transcurso'}</span>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="flex-shrink-0 flex flex-col gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const found = members.find((m) => m.dni === lastScanResult.socio?.dni);
                                if (found) {
                                  setLiquidatingMember(found);
                                  setCustomAbonoAmount(found.balanceDue);
                                }
                              }}
                              className="w-full lg:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-sm font-display uppercase tracking-wider transition-all shadow-xl shadow-emerald-500/20 cursor-pointer"
                            >
                              <DollarSign className="w-5 h-5" />
                              <span>COBRAR / ABONAR SALDO</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const found = members.find((m) => m.dni === lastScanResult.socio?.dni);
                                if (found) setProfileModalMember(found);
                              }}
                              className="w-full lg:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white text-xs font-mono border border-white/5 transition-colors cursor-pointer"
                            >
                              <User className="w-3.5 h-3.5 text-amber-400" />
                              <span>Gestionar Perfil</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CASO 4: SOCIO CON MEMBRESÍA VENCIDA O SIN MEMBRESÍA ACTIVA */}
                    {lastScanResult.status === 'vencido' && lastScanResult.socio && (
                      <div className="p-6 rounded-2xl bg-red-500/10 border-2 border-red-500/50 relative overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                          <div className="flex items-center gap-4">
                            <div className="p-3.5 rounded-2xl bg-red-500 text-white flex-shrink-0 shadow-lg">
                              <ShieldAlert className="w-7 h-7" />
                            </div>
                            <div>
                              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-black uppercase bg-red-500/20 text-red-300 border border-red-500/30">
                                <span>
                                  {lastScanResult.socio.plan === 'Sin Membresía Activa' || lastScanResult.socio.precio_plan === 0
                                    ? '🔴 ACCESO DENEGADO · SIN MEMBRESÍA'
                                    : '🔴 MEMBRESÍA VENCIDA'}
                                </span>
                              </div>
                              <h3 className="text-2xl font-black text-white font-display uppercase tracking-tight mt-1.5">
                                {lastScanResult.socio.nombre}
                              </h3>
                              <p className="text-xs text-red-200 font-mono mt-0.5">
                                {lastScanResult.socio.plan === 'Sin Membresía Activa' || lastScanResult.socio.precio_plan === 0
                                  ? 'Socio registrado con carnet pero sin plan activo. Requiere inscripción para ingresar.'
                                  : `Su plan venció hace ${Math.abs(lastScanResult.socio.dias_restantes)} días. Requiere renovación para ingresar a entrenar.`}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                handleRenovarDesdeEscaneo(lastScanResult.socio!);
                              }}
                              className="px-5 py-3 rounded-xl bg-gradient-to-r from-red-600 to-amber-500 hover:from-red-500 hover:to-amber-400 text-white font-black text-xs font-display uppercase tracking-wider transition-all cursor-pointer shadow-lg shadow-red-500/25 ring-2 ring-red-400/50"
                            >
                              🔄 Renovar Membresía Ahora
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const found = members.find((m) => m.dni === lastScanResult.socio?.dni);
                                if (found) setProfileModalMember(found);
                              }}
                              className="px-4 py-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-mono text-xs font-bold transition-colors cursor-pointer border border-white/10"
                            >
                              Ver Ficha
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CASO 5: NO ENCONTRADO / NO INSCRITO */}
                    {(lastScanResult.status === 'no_inscrito' || lastScanResult.status === 'no_encontrado') && (
                      <div className="p-6 rounded-2xl bg-red-500/10 border-2 border-red-500/40 relative overflow-hidden flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div className="flex items-center gap-4">
                          <div className="p-3.5 rounded-2xl bg-red-500 text-white flex-shrink-0 shadow-lg">
                            <ShieldAlert className="w-7 h-7" />
                          </div>
                          <div>
                            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-black uppercase bg-red-500/20 text-red-300 border border-red-500/30">
                              <span>🔴 DNI NO REGISTRADO</span>
                            </div>
                            <p className="text-base font-mono text-white mt-1">
                              No se encontró ningún socio registrado con el DNI <span className="font-bold text-amber-400">{lastScanResult.dni}</span>.
                            </p>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Acceso no autorizado. Inscribe al atleta para permitir su ingreso y registrar asistencia.
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            handleInscribirNuevoDni(lastScanResult.dni);
                          }}
                          className="px-5 py-3 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black font-black text-xs font-display uppercase tracking-wider cursor-pointer shadow-lg shadow-amber-400/25 shrink-0 ring-2 ring-amber-400/60"
                        >
                          📝 Inscribir Atleta con este DNI
                        </button>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </section>

            {/* HISTORIAL RECIENTE DE ASISTENCIAS EN SALA (ÚLTIMOS 90 MIN) */}
            <section className="bg-zinc-900/60 border border-white/10 rounded-2xl p-6 shadow-xl">
              <div className="flex items-center justify-between pb-4 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <Clock className="w-5 h-5 text-amber-400" />
                  <div>
                    <h3 className="text-base font-bold text-white font-display uppercase tracking-wide">
                      Atletas en Sala (Últimos 90 minutos)
                    </h3>
                    <p className="text-xs text-zinc-400 font-mono">
                      Aforo real en tiempo real: {aforoEnVivo.total} personas entrenando
                    </p>
                  </div>
                </div>

                <span className="text-xs font-mono text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/20">
                  {aforoEnVivo.porcentaje}% Ocupación
                </span>
              </div>

              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[360px] overflow-y-auto pr-1">
                {aforoEnVivo.activas.length === 0 ? (
                  <div className="col-span-full py-8 text-center text-zinc-500 font-mono text-xs">
                    No hay ingresos registrados en los últimos 90 minutos.
                  </div>
                ) : (
                  aforoEnVivo.activas.map((ast) => {
                    const minutesAgo = Math.round(
                      (Date.now() - new Date(ast.fecha_ingreso).getTime()) / 60000
                    );
                    return (
                      <div
                        key={ast.id}
                        className="p-3 rounded-xl bg-zinc-950 border border-white/10 flex items-center justify-between gap-3 text-xs font-mono"
                      >
                        <div className="truncate">
                          <div className="font-bold text-white truncate">{ast.nombre}</div>
                          <div className="text-[11px] text-zinc-400">
                            DNI: {ast.dni} · <span className="uppercase text-amber-400">{ast.turno}</span>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <span className="text-[10px] text-zinc-400 block">Hace</span>
                          <span className="text-emerald-400 font-bold">{minutesAgo} min</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        )}

        {/* =========================================================================
            PESTAÑA 2: TERMINAL PUNTO DE VENTA (POS) & INVENTARIO INTEGRADO
           ========================================================================= */}
        {activeTab === 'pos' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* CATÁLOGO DE PRODUCTOS (8 cols) */}
            <div className="lg:col-span-8 space-y-4">
              {/* Barra de Filtros y Búsqueda */}
              <div className="bg-zinc-900/80 border border-white/10 rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={filtroProducto}
                    onChange={(e) => setFiltroProducto(e.target.value)}
                    placeholder="Buscar producto por nombre, SKU o código de barras..."
                    className="w-full pl-10 pr-4 py-2 bg-zinc-950 border border-white/10 rounded-xl text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                {/* Filtro por Categoría y Botón Historial */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                  <button
                    type="button"
                    onClick={() => {
                      setTicketsHistorial(obtenerHistorialVentasLocal());
                      setMostrarHistorialTickets(true);
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-mono font-bold bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 border border-amber-400/30 flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors shadow-sm"
                    title="Ver tickets emitidos recientemente en este equipo"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Tickets Recientes</span>
                  </button>
                  {['Todos', 'Bebidas', 'Energizantes', 'Proteinas', 'Suplementos', 'Snacks'].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoriaSeleccionada(cat)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap ${
                        categoriaSeleccionada === cat
                          ? 'bg-emerald-400 text-black'
                          : 'bg-zinc-800 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Grid de Productos */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {productosFiltrados.length === 0 ? (
                  <div className="col-span-full py-12 text-center text-zinc-500 font-mono text-xs">
                    No se encontraron productos que coincidan con la búsqueda.
                  </div>
                ) : (
                  productosFiltrados.map((prod) => {
                    const isLowStock = prod.stock_actual <= prod.stock_minimo && prod.stock_actual > 0;
                    const isOutOfStock = prod.stock_actual <= 0;

                    return (
                      <div
                        key={prod.id}
                        className={`p-4 rounded-2xl border transition-all flex flex-col justify-between ${
                          isOutOfStock
                            ? 'bg-zinc-900/40 border-red-500/20 opacity-60'
                            : 'bg-zinc-900/80 border-white/10 hover:border-emerald-400/50'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between text-[10px] font-mono mb-1.5">
                            <span className="text-zinc-500">{prod.id}</span>
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold ${
                                isOutOfStock
                                  ? 'bg-red-500/20 text-red-400'
                                  : isLowStock
                                  ? 'bg-amber-400/20 text-amber-400'
                                  : 'bg-emerald-500/20 text-emerald-400'
                              }`}
                            >
                              Stock: {prod.stock_actual}
                            </span>
                          </div>

                          <h4 className="text-sm font-bold text-white font-sans line-clamp-2">
                            {prod.nombre}
                          </h4>
                          <span className="text-[11px] font-mono text-zinc-400 mt-1 block">
                            {prod.categoria}
                          </span>
                        </div>

                        <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between">
                          <span className="text-lg font-black font-display text-emerald-400">
                            S/. {prod.precio_venta.toFixed(2)}
                          </span>

                          <button
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => agregarAlCarrito(prod)}
                            className={`p-2 rounded-xl text-xs font-mono font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                              isOutOfStock
                                ? 'bg-zinc-800 text-zinc-600 cursor-not-allowed'
                                : 'bg-emerald-400 hover:bg-emerald-300 text-black shadow-md'
                            }`}
                          >
                            <Plus className="w-4 h-4" />
                            <span>AGREGAR</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* CARRITO Y COBRO EN CAJA (4 cols) - Adaptativo y Sticky */}
            <div className="lg:col-span-4 lg:sticky lg:top-6 self-start bg-zinc-900/90 border border-white/10 rounded-3xl p-5 shadow-2xl flex flex-col space-y-4">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <ShoppingCart className="w-5 h-5 text-emerald-400" />
                    <h3 className="text-base font-bold text-white font-display uppercase tracking-wide">
                      Carrito de Venta
                    </h3>
                  </div>
                  {carrito.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCarrito([])}
                      className="text-[11px] font-mono text-red-400 hover:underline cursor-pointer"
                    >
                      Vaciar
                    </button>
                  )}
                </div>

                {/* Lista de Items en Carrito */}
                <div className="mt-3 space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                  {carrito.length === 0 ? (
                    <div className="py-12 text-center text-zinc-500 font-mono text-xs">
                      El carrito está vacío. Haz clic en "Agregar" en cualquier producto.
                    </div>
                  ) : (
                    carrito.map((item) => (
                      <div
                        key={item.producto.id}
                        className="p-3 rounded-xl bg-zinc-950 border border-white/10 flex items-center justify-between gap-2 text-xs font-mono"
                      >
                        <div className="truncate flex-1">
                          <div className="font-bold text-white truncate">{item.producto.nombre}</div>
                          <div className="text-[11px] text-emerald-400">
                            S/. {item.producto.precio_venta.toFixed(2)} c/u
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => modificarCantidadCarrito(item.producto.id, -1)}
                            className="p-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-6 text-center font-bold text-white">{item.cantidad}</span>
                          <button
                            type="button"
                            onClick={() => modificarCantidadCarrito(item.producto.id, 1)}
                            className="p-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => eliminarDelCarrito(item.producto.id)}
                            className="p-1 ml-1 text-red-400 hover:text-red-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Datos del Cliente y Método de Pago */}
              <div className="pt-3 border-t border-white/10 space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                  <div>
                    <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">
                      Cliente
                    </label>
                    <input
                      type="text"
                      value={clienteNombrePOS}
                      onChange={(e) => setClienteNombrePOS(e.target.value)}
                      placeholder="Cliente Mostrador"
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1">
                      DNI (Opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={8}
                      value={clienteDniPOS}
                      onChange={(e) => setClienteDniPOS(e.target.value.replace(/\D/g, ''))}
                      placeholder="DNI"
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>

                {/* Métodos de Pago POS */}
                <div>
                  <label className="block text-zinc-400 text-[10px] uppercase font-bold mb-1.5 font-mono">
                    Método de Pago
                  </label>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    {[
                      { id: 'yape', label: 'Yape', icon: Smartphone },
                      { id: 'plin', label: 'Plin', icon: QrCode },
                      { id: 'efectivo', label: 'Efectivo', icon: Banknote },
                      { id: 'tarjeta', label: 'Tarjeta', icon: CreditCard },
                    ].map((m) => {
                      const Icon = m.icon;
                      const isSelected = metodoPagoPOS === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setMetodoPagoPOS(m.id as any)}
                          className={`flex items-center gap-1.5 p-2 rounded-xl border text-[11px] font-bold cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-emerald-400/20 border-emerald-400 text-emerald-400'
                              : 'bg-zinc-950 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Total y Botón de Venta */}
                <div className="p-3 rounded-2xl bg-zinc-950 border border-emerald-500/30 flex items-center justify-between">
                  <span className="text-xs font-mono uppercase text-zinc-400">Total a Pagar:</span>
                  <span className="text-2xl font-black font-display text-emerald-400">
                    S/. {totalCarrito.toFixed(2)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={carrito.length === 0 || isProcessingSale}
                  onClick={procesarVentaPOS}
                  className={`w-full py-3.5 rounded-xl font-black text-xs font-display uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xl ${
                    carrito.length === 0 || isProcessingSale
                      ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                      : 'bg-emerald-400 hover:bg-emerald-300 text-black shadow-emerald-400/20'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isProcessingSale ? 'PROCESANDO...' : `COBRAR VENTA (S/. ${totalCarrito.toFixed(2)})`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            PESTAÑA 2: NUEVA INSCRIPCIÓN O RENOVACIÓN (SEGUNDA EN PRIORIDAD)
           ========================================================================= */}
        {activeTab === 'inscripcion' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Formulario de Registro (7 cols) */}
            <div className="lg:col-span-7 bg-zinc-900/60 border border-white/10 rounded-3xl p-6 sm:p-7 shadow-xl">
              <div className="flex items-center gap-3 pb-4 border-b border-white/10">
                <div className="p-3 rounded-2xl bg-amber-400 text-black font-black shadow-lg shadow-amber-400/20">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white font-display uppercase tracking-wide">
                    Nueva Inscripción o Renovación
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Registro oficial de membresía con turno oficial asignado, coach y adelantos
                  </p>
                </div>
              </div>

              <form onSubmit={handleProcessRegistration} className="mt-6 space-y-4 text-xs font-mono">
                <div>
                  <label className="block text-zinc-400 font-bold mb-1.5 uppercase">
                    Plan o Membresía Oficial
                  </label>
                  <select
                    value={selectedPlan.name}
                    onChange={(e) => {
                      const plan = plansCatalog.find((p) => p.name === e.target.value);
                      if (plan) setSelectedPlan(plan);
                    }}
                    className="w-full bg-zinc-950 border border-white/10 rounded-xl px-3.5 py-3 text-zinc-200 focus:outline-none focus:border-amber-400 cursor-pointer font-bold text-sm"
                  >
                    {plansCatalog.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name} — S/. {p.price}.00
                      </option>
                    ))}
                  </select>
                </div>

                {/* Verificación de Documento para Planes con Descuento (Escolar / Universitario) */}
                {(selectedPlan.name.toLowerCase().includes('escolar') || selectedPlan.name.toLowerCase().includes('universit')) && (
                  <div className="p-3.5 rounded-xl bg-amber-400/10 border border-amber-400/30 space-y-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-bold text-amber-300 uppercase">
                        {selectedPlan.name.toLowerCase().includes('escolar')
                          ? 'Requisito: DNI Escolar (14 a 17 años)'
                          : 'Requisito: Carnet Universitario / Instituto Vigente'}
                      </span>
                    </div>
                    <label className="flex items-center gap-2.5 text-xs text-white cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={docVerifiedInPerson}
                        onChange={(e) => setDocVerifiedInPerson(e.target.checked)}
                        className="w-4 h-4 rounded text-amber-400 focus:ring-amber-400 border-white/20 bg-zinc-900 cursor-pointer"
                      />
                      <span className="font-semibold text-zinc-200">
                        [✓] Documento verificado físicamente en mostrador
                      </span>
                    </label>
                    <p className="text-[11px] text-zinc-400">
                      {docVerifiedInPerson
                        ? '🟢 El carnet se registrará con estado "Verificado".'
                        : '🟡 Se registrará como "Pendiente" hasta validar el documento físico o digital.'}
                    </p>
                  </div>
                )}

                {/* Selector de Turno */}
                <div>
                  <label className="block text-zinc-400 font-bold mb-1.5 uppercase">
                    Turno de Entrenamiento & Coach Asignado
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {[
                      { id: 'manana', label: 'Mañana (6am-2pm)', icon: Sun },
                      { id: 'tarde', label: 'Tarde (2pm-6pm)', icon: Sunset },
                      { id: 'noche', label: 'Noche (6pm-10pm)', icon: Moon },
                    ].map((t) => {
                      const Icon = t.icon;
                      const isSelected = clientShift === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setClientShift(t.id as any)}
                          className={`p-3 rounded-xl border text-[11px] font-bold text-center flex flex-col items-center gap-1.5 cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-amber-400/20 border-amber-400 text-amber-400 shadow-md'
                              : 'bg-zinc-950 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1.5 flex items-center gap-1.5">
                    <span>Coach oficial asignado:</span>
                    <strong className="text-amber-400">{COACHES_BY_SHIFT[clientShift]}</strong>
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-400 font-bold mb-1.5 uppercase">
                      Número de DNI (8 Dígitos)
                    </label>
                    <input
                      type="text"
                      maxLength={8}
                      required
                      value={clientDni}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '').slice(0, 8);
                        setClientDni(val);
                        if (val.length === 8) {
                          const existing = members.find((m) => m.dni && m.dni.trim() === val);
                          if (existing) {
                            handlePreFillMember(existing);
                          }
                        }
                      }}
                      placeholder="87654321"
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-zinc-200 focus:outline-none focus:border-amber-400 font-mono tracking-widest text-sm"
                    />
                    {clientDni.length === 8 && (() => {
                      const existing = members.find((m) => m.dni && m.dni.trim() === clientDni);
                      if (existing) {
                        return (
                          <div className="mt-1.5 text-[11px] text-emerald-400 font-bold flex items-center gap-1.5 flex-wrap">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                            <span>Socio existente:</span>
                            <strong className="text-white">{existing.name}</strong>
                            <span className="text-zinc-400 font-normal">({existing.plan}) · Modo Renovación</span>
                          </div>
                        );
                      }
                      return null;
                    })()}
                  </div>
                  <div>
                    <label className="block text-zinc-400 font-bold mb-1.5 uppercase">
                      Precio Oficial del Plan
                    </label>
                    <div className="w-full bg-zinc-950 border border-white/10 text-amber-400 font-bold text-base rounded-xl px-3.5 py-2 flex items-center justify-between">
                      <span className="text-zinc-500 text-xs">PEN</span>
                      <span>S/. {selectedPlan.price}.00</span>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-zinc-400 font-bold mb-1.5 uppercase text-xs">
                    Nombre Completo del Atleta
                  </label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Ej: Daniel Quispe Huamán"
                    className="w-full bg-zinc-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-zinc-200 focus:outline-none focus:border-amber-400 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-400 font-bold mb-1.5 uppercase text-xs">
                      Correo Electrónico (Acceso Google)
                    </label>
                    <input
                      type="email"
                      value={clientEmail}
                      onChange={(e) => setClientEmail(e.target.value)}
                      placeholder="atleta@gmail.com (Para acceso web con Google)"
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-zinc-200 focus:outline-none focus:border-amber-400 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 font-bold mb-1.5 uppercase text-xs">
                      Celular / WhatsApp
                    </label>
                    <input
                      type="tel"
                      value={clientPhone}
                      onChange={(e) => setClientPhone(e.target.value)}
                      placeholder="987654321 (Para credenciales WhatsApp)"
                      className="w-full bg-zinc-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-zinc-200 focus:outline-none focus:border-amber-400 text-sm"
                    />
                  </div>
                </div>

                {/* Opción de Adelanto vs Pago Completo */}
                <div className="p-4 rounded-2xl bg-zinc-950 border border-amber-400/20 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-zinc-200 font-bold text-xs uppercase">Modalidad de Pago</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsAdvancePayment(false)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          !isAdvancePayment
                            ? 'bg-emerald-500 text-black font-black'
                            : 'bg-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        PAGO COMPLETO
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAdvancePayment(true)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          isAdvancePayment
                            ? 'bg-amber-400 text-black font-black'
                            : 'bg-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        DEJAR ADELANTO
                      </button>
                    </div>
                  </div>

                  {isAdvancePayment && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      className="pt-3 border-t border-white/10 space-y-3"
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-amber-400 font-bold mb-1">
                            Adelanto que paga hoy (S/.)
                          </label>
                          <input
                            type="number"
                            min={10}
                            max={selectedPlan.price - 5}
                            value={advanceAmount}
                            onChange={(e) => setAdvanceAmount(Number(e.target.value))}
                            className="w-full bg-zinc-900 border border-amber-400/50 rounded-xl px-3 py-2 text-amber-400 font-black text-sm focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-red-400 font-bold mb-1">
                            Saldo que queda a deber
                          </label>
                          <div className="w-full bg-zinc-900 border border-red-500/30 rounded-xl px-3 py-2 text-red-400 font-black text-sm">
                            S/. {Math.max(0, selectedPlan.price - advanceAmount)}.00
                          </div>
                        </div>
                      </div>

                      <div>
                        <label className="block text-zinc-400 font-bold mb-1">
                          Plazo acordado para completar saldo:
                        </label>
                        <select
                          value={dueDateDays}
                          onChange={(e) => setDueDateDays(Number(e.target.value))}
                          className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-zinc-200"
                        >
                          <option value={7}>7 Días (1 Semana)</option>
                          <option value={10}>10 Días</option>
                          <option value={15}>15 Días (Medio mes)</option>
                          <option value={20}>20 Días</option>
                        </select>
                      </div>
                    </motion.div>
                  )}
                </div>

                {/* Selector de Método de Pago */}
                <div>
                  <label className="block text-zinc-400 font-bold mb-2 uppercase">
                    Método de Cobro
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { id: 'yape', label: 'YAPE (QR)', icon: Smartphone },
                      { id: 'plin', label: 'PLIN', icon: QrCode },
                      { id: 'efectivo', label: 'EFECTIVO', icon: Banknote },
                      { id: 'tarjeta', label: 'TARJETA POS', icon: CreditCard },
                    ].map((m) => {
                      const Icon = m.icon;
                      const isSelected = paymentMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setPaymentMethod(m.id as any)}
                          className={`flex items-center justify-center gap-1.5 p-2.5 rounded-xl border text-[11px] font-bold transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-amber-400/15 border-amber-400 text-amber-400'
                              : 'bg-zinc-950 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full mt-4 bg-amber-400 hover:bg-amber-300 text-black font-black py-4 rounded-xl text-xs font-display uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-amber-400/20"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  <span>
                    {isAdvancePayment
                      ? `REGISTRAR INSCRIPCIÓN CON ADELANTO (S/. ${advanceAmount}.00)`
                      : `REGISTRAR INSCRIPCIÓN COMPLETA (S/. ${selectedPlan.price}.00)`}
                  </span>
                </button>
              </form>
            </div>

            {/* Ficha Resumen & Preview de Comprobante (5 cols) */}
            <div className="lg:col-span-5 space-y-5">
              <div className="bg-gradient-to-br from-zinc-900 to-black border border-amber-400/30 rounded-3xl p-6 shadow-xl space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-white/10">
                  <span className="text-xs font-mono font-bold text-amber-400 uppercase tracking-widest">
                    Pre-Visualización de Ficha
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-mono font-black uppercase">
                    Acreditación Oficial
                  </span>
                </div>

                <div className="space-y-3 font-mono text-xs">
                  <div>
                    <span className="text-zinc-500 block text-[10px] uppercase">Atleta:</span>
                    <span className="text-white font-display text-base font-black">
                      {clientName.trim() || 'Nombre del Atleta'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-zinc-500 block text-[10px] uppercase">DNI:</span>
                      <span className="text-zinc-200 font-bold">{clientDni.trim() || '87654321'}</span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px] uppercase">Turno:</span>
                      <span className="text-amber-400 font-bold uppercase">{clientShift}</span>
                    </div>
                  </div>

                  {(clientPhone || clientEmail) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1 border-t border-white/5">
                      {clientPhone && (
                        <div>
                          <span className="text-zinc-500 block text-[10px] uppercase">WhatsApp:</span>
                          <span className="text-zinc-300 font-mono">{clientPhone}</span>
                        </div>
                      )}
                      {clientEmail && (
                        <div className="truncate">
                          <span className="text-zinc-500 block text-[10px] uppercase">Correo:</span>
                          <span className="text-zinc-300 font-mono truncate">{clientEmail}</span>
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <span className="text-zinc-500 block text-[10px] uppercase">Membresía Seleccionada:</span>
                    <span className="text-emerald-400 font-bold">{selectedPlan.name}</span>
                  </div>

                  <div>
                    <span className="text-zinc-500 block text-[10px] uppercase">Coach Oficial:</span>
                    <span className="text-zinc-300">{COACHES_BY_SHIFT[clientShift]}</span>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-zinc-950 border border-white/10 space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-zinc-400">Costo Membresía:</span>
                      <span className="text-white font-bold">S/. {selectedPlan.price}.00</span>
                    </div>
                    <div className="flex justify-between items-center text-emerald-400">
                      <span>Monto a Cobrar Hoy:</span>
                      <span className="font-bold text-sm">
                        S/. {isAdvancePayment ? Math.min(advanceAmount, selectedPlan.price) : selectedPlan.price}.00
                      </span>
                    </div>
                    {isAdvancePayment && (
                      <div className="flex justify-between items-center text-red-400 border-t border-white/10 pt-1.5">
                        <span className="font-bold">Saldo Deudor:</span>
                        <span className="font-black text-sm">
                          S/. {Math.max(0, selectedPlan.price - advanceAmount)}.00
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-2 text-[10px] font-mono text-zinc-500 space-y-1">
                  <div className="flex items-center gap-1.5 text-zinc-400">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                    <span>Emite comprobante y carnet digital con código 1D</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-zinc-400">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                    <span>Acceso al sistema de aforo y semáforo biométrico</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            PESTAÑA 3: CRM DE CLIENTES & VENCIMIENTOS
           ========================================================================= */}
        {activeTab === 'crm' && (
          <div className="space-y-6">
            {/* Cabecera & Stat Cards del CRM */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-zinc-900/70 border border-white/10">
                <div className="flex items-center justify-between text-zinc-400">
                  <span className="text-xs font-mono uppercase font-bold text-zinc-300">Padrón de Clientes</span>
                  <Users className="w-4 h-4 text-purple-400" />
                </div>
                <div className="mt-2 text-3xl font-black font-display text-white">{crmStats.total}</div>
                <span className="text-[11px] font-mono text-zinc-500">Total de socios registrados</span>
              </div>

              <div className="p-5 rounded-2xl bg-zinc-900/70 border border-amber-500/30">
                <div className="flex items-center justify-between text-zinc-400">
                  <span className="text-xs font-mono uppercase font-bold text-amber-400">Por Vencer (1-7 Días)</span>
                  <Clock className="w-4 h-4 text-amber-400" />
                </div>
                <div className="mt-2 text-3xl font-black font-display text-amber-400">{crmStats.porVencer}</div>
                <span className="text-[11px] font-mono text-amber-400/80">Listos para gestión de renovación</span>
              </div>

              <div className="p-5 rounded-2xl bg-zinc-900/70 border border-red-500/30">
                <div className="flex items-center justify-between text-zinc-400">
                  <span className="text-xs font-mono uppercase font-bold text-red-400">Membresías Vencidas</span>
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                </div>
                <div className="mt-2 text-3xl font-black font-display text-red-400">{crmStats.vencidos}</div>
                <span className="text-[11px] font-mono text-red-400/80">Requieren renovación para ingresar</span>
              </div>

              <div className="p-5 rounded-2xl bg-zinc-900/70 border border-emerald-500/30">
                <div className="flex items-center justify-between text-zinc-400">
                  <span className="text-xs font-mono uppercase font-bold text-emerald-400">Membresías Vigentes</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="mt-2 text-3xl font-black font-display text-emerald-400">{crmStats.vigentes}</div>
                <span className="text-[11px] font-mono text-emerald-400/80">&gt; 7 días restantes</span>
              </div>
            </div>

            {/* Barra de Filtros & Búsqueda */}
            <div className="bg-zinc-900/80 border border-white/10 rounded-2xl p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={crmSearch}
                  onChange={(e) => setCrmSearch(e.target.value)}
                  placeholder="Buscar por DNI, Nombre, Coach, Plan..."
                  className="w-full bg-zinc-950 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400 font-mono"
                />
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
                {[
                  { id: 'todos', label: `Todos (${crmStats.total})` },
                  { id: 'por_vencer', label: `⚠️ Por Vencer (${crmStats.porVencer})` },
                  { id: 'vencidos', label: `🔴 Vencidos (${crmStats.vencidos})` },
                  { id: 'vigentes', label: `🟢 Vigentes (${crmStats.vigentes})` },
                  { id: 'con_deuda', label: `🟡 Con Deuda (${crmStats.conDeuda})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCrmFilter(f.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                      crmFilter === f.id
                        ? 'bg-amber-400 text-black shadow-md'
                        : 'bg-zinc-950 border border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}

                <select
                  value={crmShiftFilter}
                  onChange={(e) => setCrmShiftFilter(e.target.value as any)}
                  className="bg-zinc-950 border border-white/10 text-zinc-300 text-xs rounded-xl px-2.5 py-1.5 font-mono cursor-pointer"
                >
                  <option value="todos">Todos los Turnos</option>
                  <option value="manana">Mañana</option>
                  <option value="tarde">Tarde</option>
                  <option value="noche">Noche</option>
                </select>
              </div>
            </div>

            {/* Tabla del CRM de Vencimientos */}
            <div className="bg-zinc-900/60 border border-white/10 rounded-3xl overflow-hidden shadow-xl">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-zinc-950/80 border-b border-white/10 text-zinc-400 uppercase text-[11px]">
                    <tr>
                      <th className="py-3.5 px-4 font-bold">Atleta / Socio</th>
                      <th className="py-3.5 px-4 font-bold">Plan & Turno</th>
                      <th className="py-3.5 px-4 font-bold">Coach Oficial</th>
                      <th className="py-3.5 px-4 font-bold">Vencimiento</th>
                      <th className="py-3.5 px-4 font-bold">Días Restantes</th>
                      <th className="py-3.5 px-4 font-bold">Saldo</th>
                      <th className="py-3.5 px-4 font-bold text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-zinc-300">
                    {paginatedCrmMembers.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-zinc-500 font-mono">
                          No se encontraron socios que coincidan con los filtros del CRM.
                        </td>
                      </tr>
                    ) : (
                      paginatedCrmMembers.map((m) => {
                        const nowLima = getLocalPeruDateString();
                        const exp = m.expiresAt || '';
                        const diffDays = calculateDaysRemaining(exp, nowLima);
                        const hasDebt = m.balanceDue > 0;

                        return (
                          <tr key={m.id} className="hover:bg-zinc-800/40 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="font-bold text-white font-sans text-sm">{m.name}</div>
                              <div className="text-[11px] text-zinc-400 mt-0.5">
                                DNI: <span className="font-mono text-zinc-300">{m.dni || 'Sin DNI'}</span>
                                {m.phone && (
                                  <span className="ml-2 text-zinc-500">· Tel: {m.phone}</span>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 px-4">
                              <span className="text-zinc-200 font-semibold">{m.plan}</span>
                              <div className="text-[10px] text-zinc-400 uppercase flex items-center gap-1 mt-0.5">
                                {m.shift === 'manana' && <Sun className="w-3 h-3 text-amber-400" />}
                                {m.shift === 'tarde' && <Sunset className="w-3 h-3 text-orange-400" />}
                                {m.shift === 'noche' && <Moon className="w-3 h-3 text-blue-400" />}
                                <span>Turno {m.shift || 'Mañana'}</span>
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-zinc-300">
                              {m.coachName || 'Coach Marcos Rivas'}
                            </td>

                            <td className="py-3.5 px-4 font-mono text-zinc-300">
                              {m.expiresAt || '2026-11-30'}
                            </td>

                            <td className="py-3.5 px-4">
                              {diffDays < 0 ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-red-500/20 text-red-300 border border-red-500/40">
                                  <span>Vencido hace {Math.abs(diffDays)}d</span>
                                </span>
                              ) : diffDays === 0 ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-red-500/20 text-red-300 border border-red-500/40 animate-pulse">
                                  <span>Vence HOY</span>
                                </span>
                              ) : diffDays <= 7 ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                  <span>Vence en {diffDays} días</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                  <span>{diffDays} días restantes</span>
                                </span>
                              )}
                            </td>

                            <td className="py-3.5 px-4">
                              {hasDebt ? (
                                <span className="text-red-400 font-bold">
                                  Debe S/. {m.balanceDue}.00
                                </span>
                              ) : (
                                <span className="text-emerald-400 font-bold">Al día</span>
                              )}
                            </td>

                            <td className="py-3.5 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleStartRenewal(m)}
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[11px] font-black transition-colors cursor-pointer"
                                  title="Renovar membresía"
                                >
                                  Renovar
                                </button>

                                {m.phone && (
                                  <button
                                    type="button"
                                    onClick={() => handleSendWhatsAppReminder(m)}
                                    className="p-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border border-emerald-500/30 transition-colors cursor-pointer"
                                    title="Enviar recordatorio WhatsApp"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                  </button>
                                )}

                                {hasDebt && (
                                  <button
                                    type="button"
                                    onClick={() => setLiquidatingMember(m)}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-[11px] font-black transition-colors cursor-pointer shadow-md"
                                    title="Cobrar saldo pendiente"
                                  >
                                    Cobrar S/. {m.balanceDue}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => setProfileModalMember(m)}
                                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors cursor-pointer"
                                  title="Gestionar perfil"
                                >
                                  <User className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Paginación */}
              {totalCrmPages > 1 && (
                <div className="p-4 bg-zinc-950/80 border-t border-white/10 flex items-center justify-between text-xs font-mono">
                  <span className="text-zinc-400">
                    Mostrando página <strong className="text-white">{crmPage}</strong> de{' '}
                    <strong className="text-white">{totalCrmPages}</strong> ({filteredCrmMembers.length} socios filtrados)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={crmPage <= 1}
                      onClick={() => setCrmPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Anterior</span>
                    </button>
                    <button
                      type="button"
                      disabled={crmPage >= totalCrmPages}
                      onClick={() => setCrmPage((p) => Math.min(totalCrmPages, p + 1))}
                      className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                    >
                      <span>Siguiente</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            PESTAÑA 4: COBROS & GESTIÓN DE DEUDAS
           ========================================================================= */}
        {activeTab === 'cobros' && (
          <div className="space-y-6">
            {/* Header con resumen de deudas */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-5 rounded-2xl bg-zinc-900/80 border border-amber-500/40 flex items-center justify-between">
                <div>
                  <span className="text-xs font-mono uppercase font-bold text-amber-400">
                    Total Saldos por Cobrar
                  </span>
                  <div className="mt-1 text-3xl font-black font-display text-amber-400">
                    S/. {totalDebts.toLocaleString('es-PE', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-[11px] font-mono text-zinc-400">Cuentas por cobrar en membresías</span>
                </div>
                <div className="p-3 rounded-2xl bg-amber-400/10 text-amber-400">
                  <Receipt className="w-7 h-7" />
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-zinc-900/80 border border-red-500/30 flex items-center justify-between">
                <div>
                  <span className="text-xs font-mono uppercase font-bold text-red-400">
                    Socios con Deuda Activa
                  </span>
                  <div className="mt-1 text-3xl font-black font-display text-red-400">
                    {membersWithDebt.length}
                  </div>
                  <span className="text-[11px] font-mono text-zinc-400">Atletas con adelanto pendiente</span>
                </div>
                <div className="p-3 rounded-2xl bg-red-500/10 text-red-400">
                  <AlertTriangle className="w-7 h-7" />
                </div>
              </div>
            </div>

            {/* Buscador de Deudores */}
            <div className="bg-zinc-900/80 border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-4">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={cobrosSearch}
                  onChange={(e) => setCobrosSearch(e.target.value)}
                  placeholder="Buscar deudor por DNI, Nombre o Plan..."
                  className="w-full bg-zinc-950 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400 font-mono"
                />
              </div>
            </div>

            {/* Lista / Tabla de Deudores */}
            <div className="bg-zinc-900/60 border border-white/10 rounded-3xl overflow-hidden shadow-xl">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-zinc-950/80 border-b border-white/10 text-zinc-400 uppercase text-[11px]">
                    <tr>
                      <th className="py-3.5 px-4 font-bold">Atleta / Socio</th>
                      <th className="py-3.5 px-4 font-bold">Plan Contratado</th>
                      <th className="py-3.5 px-4 font-bold">Costo Plan</th>
                      <th className="py-3.5 px-4 font-bold">Abonado</th>
                      <th className="py-3.5 px-4 font-bold">Saldo Deudor</th>
                      <th className="py-3.5 px-4 font-bold">Plazo Límite</th>
                      <th className="py-3.5 px-4 font-bold text-right">Acción de Cobro</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-zinc-300">
                    {filteredDebtors.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-12 text-center text-zinc-500 font-mono">
                          No hay socios con saldo pendiente que coincidan con la búsqueda.
                        </td>
                      </tr>
                    ) : (
                      filteredDebtors.map((m) => (
                        <tr key={m.id} className="hover:bg-zinc-800/40 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-white font-sans text-sm">{m.name}</div>
                            <div className="text-[11px] text-zinc-400 mt-0.5">
                              DNI: <span className="font-mono text-zinc-300">{m.dni || 'Sin DNI'}</span>
                              {m.phone && <span className="ml-2 text-zinc-500">· Tel: {m.phone}</span>}
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <span className="text-zinc-200 font-semibold">{m.plan}</span>
                            <div className="text-[10px] text-zinc-400 uppercase mt-0.5">
                              Turno {m.shift || 'Mañana'}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 font-bold text-zinc-200">
                            S/. {m.planPrice}.00
                          </td>

                          <td className="py-3.5 px-4 text-emerald-400 font-bold">
                            S/. {m.advancePaid}.00
                          </td>

                          <td className="py-3.5 px-4 font-black text-red-400 text-sm">
                            S/. {m.balanceDue}.00
                          </td>

                          <td className="py-3.5 px-4 text-amber-400 font-mono">
                            {m.paymentDueDate || 'Pendiente'}
                          </td>

                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {m.phone && (
                                <button
                                  type="button"
                                  onClick={() => handleSendWhatsAppDebtReminder(m)}
                                  className="p-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border border-emerald-500/30 transition-colors cursor-pointer"
                                  title="Enviar recordatorio de cobro por WhatsApp"
                                >
                                  <MessageCircle className="w-4 h-4" />
                                </button>
                              )}

                              {m.dni ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab('acceso');
                                    procesarIngresoPorDni(m.dni!);
                                  }}
                                  className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-mono transition-colors cursor-pointer"
                                >
                                  Escanear 1D
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const socioEncontrado = listaSociosRecepcion.find((s) => s.id === m.id) || {
                                      id: m.id,
                                      dni: '',
                                      nombre: m.name,
                                      plan: m.plan,
                                      precio_plan: m.planPrice || 80,
                                      tipo_pago: m.paymentType || 'full',
                                      adelanto_pagado: m.advancePaid || 0,
                                      saldo_pendiente: m.balanceDue || 0,
                                      fecha_limite_pago: m.paymentDueDate || null,
                                      fecha_fin: m.expiresAt || '',
                                      turno: m.shift || 'manana',
                                      coach_asignado: m.coachName || 'Coach Marcos Rivas',
                                      dias_restantes: 0,
                                      estado_calculado: 'activo' as const,
                                      tiene_deuda_activa: true,
                                      numero_boleta: m.receiptNumber || 'B001-000000',
                                      email: m.email || null,
                                      celular: m.phone || null,
                                    };
                                    handleAbrirAsignarDni(socioEncontrado);
                                  }}
                                  className="px-3 py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 text-amber-300 border border-amber-400/40 text-xs font-mono transition-colors cursor-pointer flex items-center gap-1 font-bold"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>+ Asignar DNI</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setLiquidatingMember(m)}
                                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs font-display uppercase tracking-wider transition-all cursor-pointer shadow-lg shadow-emerald-500/20 flex items-center gap-1.5"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                <span>Cobrar S/. {m.balanceDue}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* MODAL PARA COBRAR SALDO PENDIENTE (LIQUIDACIÓN O ABONO PARCIAL) */}
      {liquidatingMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-zinc-900 border border-emerald-500/40 rounded-3xl p-6 shadow-2xl space-y-4 font-mono text-xs"
          >
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              <div className="p-2.5 rounded-xl bg-emerald-500 text-black font-black">
                <DollarSign className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-lg font-black text-white font-display uppercase tracking-tight">
                  Cobro / Abono de Membresía
                </h4>
                <p className="text-zinc-400">Permite abono parcial o liquidación total</p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-950 border border-white/10 space-y-2">
              <div className="flex justify-between">
                <span className="text-zinc-400">Socio:</span>
                <span className="text-white font-bold">{liquidatingMember.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">DNI:</span>
                <span className="text-zinc-200">{liquidatingMember.dni || 'Sin DNI'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Plan:</span>
                <span className="text-zinc-200">{liquidatingMember.plan}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Costo Total Plan:</span>
                <span className="text-zinc-200 font-bold">S/. {liquidatingMember.planPrice}.00</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Adelanto ya abonado:</span>
                <span className="text-emerald-400 font-bold">S/. {liquidatingMember.advancePaid}.00</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Saldo Deudor Actual:</span>
                <span className="text-amber-400 font-bold">S/. {liquidatingMember.balanceDue}.00</span>
              </div>
            </div>

            {/* INPUT EDITABLE DE ABONO PARCIAL O TOTAL */}
            <div className="space-y-2">
              <label className="block text-zinc-300 font-bold uppercase">
                Monto a Cobrar / Abonar (S/.):
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-emerald-400 font-black text-lg">
                  S/.
                </span>
                <input
                  type="number"
                  min={1}
                  max={liquidatingMember.balanceDue}
                  value={customAbonoAmount || ''}
                  onChange={(e) =>
                    setCustomAbonoAmount(
                      Math.max(0, Math.min(liquidatingMember.balanceDue, Number(e.target.value)))
                    )
                  }
                  className="w-full pl-12 pr-4 py-3 bg-zinc-950 border border-emerald-500/50 rounded-xl text-emerald-300 font-black text-xl focus:outline-none focus:border-emerald-400"
                />
              </div>

              {/* Botones de sugerencia rápida */}
              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                {[20, 50, 100]
                  .filter((amt) => amt < liquidatingMember.balanceDue)
                  .map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setCustomAbonoAmount(amt)}
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] font-bold border border-white/5 cursor-pointer"
                    >
                      + S/. {amt}
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => setCustomAbonoAmount(liquidatingMember.balanceDue)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[11px] font-bold border border-emerald-500/40 cursor-pointer ml-auto"
                >
                  Total (S/. {liquidatingMember.balanceDue})
                </button>
              </div>

              {/* Resumen del impacto del cobro */}
              <div className="p-2.5 rounded-xl bg-zinc-950/60 border border-white/5 text-[11px]">
                {customAbonoAmount >= liquidatingMember.balanceDue ? (
                  <span className="text-emerald-400 font-bold flex items-center gap-1.5">
                    <span>✅</span> El socio quedará 100% AL DÍA (Saldo restante: S/. 0.00)
                  </span>
                ) : (
                  <span className="text-amber-400 flex items-center gap-1.5">
                    <span>⚠️</span> Quedará un saldo pendiente de:{' '}
                    <strong className="text-white">
                      S/. {(liquidatingMember.balanceDue - (customAbonoAmount || 0)).toFixed(2)}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            {/* METODO DE COBRO */}
            <div>
              <label className="block text-zinc-400 font-bold mb-2 uppercase">
                Método de Cobro
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'yape', label: 'Yape' },
                  { id: 'plin', label: 'Plin' },
                  { id: 'efectivo', label: 'Efectivo' },
                  { id: 'tarjeta', label: 'Tarjeta' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setLiquidateMethod(m.id as any)}
                    className={`py-2 px-3 rounded-xl border text-center font-bold cursor-pointer transition-all ${
                      liquidateMethod === m.id
                        ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500'
                        : 'bg-zinc-950 border-white/10 text-zinc-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={() => setLiquidatingMember(null)}
                className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 py-3 rounded-xl font-bold cursor-pointer transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!customAbonoAmount || customAbonoAmount <= 0 || isSubmittingLiquidate}
                onClick={handleConfirmLiquidate}
                className="flex-1 bg-emerald-500 hover:bg-emerald-400 text-black py-3 rounded-xl font-black cursor-pointer transition-colors shadow-lg shadow-emerald-500/20 disabled:opacity-40"
              >
                {isSubmittingLiquidate ? 'PROCESANDO...' : 'CONFIRMAR COBRO'}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* MODAL DE GESTIÓN INTEGRAL DE PERFIL DE SOCIO */}
      {profileModalMember && (
        <MemberProfileModal
          isOpen={!!profileModalMember}
          onClose={() => setProfileModalMember(null)}
          member={profileModalMember}
          initialTab={profileModalTab}
          onSave={async (updated) => {
            const next = await updateMemberProfile(updated.id, updated);
            const saved = next.find((m) => m.id === updated.id) || updated;
            setMembers(next);

            // Calcular días restantes y estado calculados reales
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            let diasRestantes = 0;
            const fechaFin = saved.expiresAt ? normalizeDateToISO(saved.expiresAt) : '';
            if (fechaFin) {
              const expDate = new Date(fechaFin);
              if (!isNaN(expDate.getTime())) {
                expDate.setHours(0, 0, 0, 0);
                diasRestantes = Math.ceil((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
              }
            }

            const isSinPlan = !saved.plan || saved.plan === 'Sin Membresía Activa' || saved.planPrice === 0;
            const isInactive = saved.membershipStatus === 'inactive' || isSinPlan;
            const estadoCalculado: 'activo' | 'por_vencer' | 'vencido' =
              isInactive || diasRestantes < 0
                ? 'vencido'
                : diasRestantes <= 5
                ? 'por_vencer'
                : 'activo';

            const updatedSocioRecepcion: SocioRecepcion = {
              id: saved.id,
              dni: saved.dni || '',
              nombre: saved.name,
              plan: saved.plan,
              precio_plan: saved.planPrice,
              tipo_pago: saved.paymentType,
              adelanto_pagado: saved.advancePaid,
              saldo_pendiente: saved.balanceDue,
              fecha_limite_pago: saved.paymentDueDate || null,
              fecha_fin: fechaFin,
              turno: saved.shift || 'manana',
              coach_asignado: saved.coachName || 'Coach Marcos Rivas',
              dias_restantes: diasRestantes,
              estado_calculado: estadoCalculado,
              tiene_deuda_activa: saved.balanceDue > 0,
              numero_boleta: saved.receiptNumber || 'B001-000000',
              observaciones: saved.observations || null,
            };

            // 1. Actualizar mapa en memoria de recepción
            setSociosMap((prev) => {
              const m = new Map(prev);
              if (updated.dni) {
                m.set(updated.dni, updatedSocioRecepcion);
              }
              return m;
            });

            // 2. Actualizar lista de recepción
            setListaSociosRecepcion((prev) => {
              const idx = prev.findIndex((s) => s.id === updated.id || (updated.dni && s.dni === updated.dni));
              if (idx >= 0) {
                const nextList = [...prev];
                nextList[idx] = updatedSocioRecepcion;
                return nextList;
              }
              return [updatedSocioRecepcion, ...prev];
            });

            // 3. Si el Toast omnidireccional está abierto con este socio, actualizarlo al instante
            setLastScanResult((prev) => {
              if (prev && prev.socio && (prev.socio.id === updated.id || prev.dni === updated.dni)) {
                return {
                  ...prev,
                  status: estadoCalculado === 'activo' ? 'al_dia' : estadoCalculado,
                  socio: updatedSocioRecepcion,
                  message: estadoCalculado === 'activo' ? 'MEMBRESÍA RENOVADA Y AL DÍA' : prev.message,
                };
              }
              return prev;
            });

            setProfileModalMember(null);
            setSuccessMessage(`🎉 ¡Membresía y perfil de ${updated.name} actualizados con éxito!`);
            setTimeout(() => setSuccessMessage(null), 4000);
          }}
          onOpenPaymentModal={(m) => {
            setProfileModalMember(null);
            setLiquidatingMember(m);
            setCustomAbonoAmount(m.balanceDue);
          }}
          onOpenRenewalModal={(m) => {
            setProfileModalMember(null);
            setClientDni(m.dni || '');
            setClientName(m.name || '');
            setClientPhone(m.phone || '');
            setActiveTab('inscripcion');
          }}
        />
      )}

      {/* MODAL DE COMPROBANTE TICKET DIGITAL POS */}
      <TicketDetailModal
        isOpen={!!ticketModal || !!selectedTicketDetail}
        onClose={() => {
          setTicketModal(null);
          setSelectedTicketDetail(null);
        }}
        ticket={
          selectedTicketDetail
            ? selectedTicketDetail
            : ticketModal
            ? {
                numeroTicket: ticketModal.numero_ticket,
                fecha: ticketModal.ticket?.fecha || new Date().toLocaleDateString('es-PE'),
                hora: ticketModal.ticket?.hora || ticketModal.fecha || new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
                clienteNombre: ticketModal.cliente_nombre || 'Cliente Mostrador',
                clienteDni: ticketModal.cliente_dni,
                metodoPago: ticketModal.metodo_pago,
                total: ticketModal.total,
                subtotal: ticketModal.subtotal,
                descuento: ticketModal.descuento ? { monto: ticketModal.descuento, motivo: 'Descuento' } : undefined,
                items: ticketModal.ticket?.items,
                esOffline: !ticketModal.venta_id,
              }
            : null
        }
      />

      {/* MODAL HISTORIAL DE TICKETS RECIENTES (ONLINE & OFFLINE) */}
      {mostrarHistorialTickets && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="w-full max-w-2xl bg-zinc-900 border border-white/10 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col font-sans">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-400/10 text-amber-400 border border-amber-400/20">
                  <Receipt className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white font-display uppercase">
                    Historial de Ventas / Tickets Recientes
                  </h3>
                  <p className="text-xs text-zinc-400 font-mono">
                    Tickets emitidos en este equipo (En línea y Offline)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMostrarHistorialTickets(false)}
                className="text-zinc-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1 divide-y divide-white/5">
              {ticketsHistorial.length === 0 ? (
                <div className="py-12 text-center text-zinc-500 font-mono text-xs">
                  No hay ventas registradas en el historial local recientemente.
                </div>
              ) : (
                ticketsHistorial.map((t) => (
                  <div
                    key={t.id || t.numeroTicket}
                    className="pt-2.5 pb-2 flex items-center justify-between gap-3 text-xs font-mono hover:bg-white/[0.02] px-2 rounded-xl transition-colors"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-amber-300">{t.numeroTicket}</span>
                        {t.esOffline ? (
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase font-bold">
                            Offline
                          </span>
                        ) : (
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 uppercase font-bold">
                            Nube
                          </span>
                        )}
                        <span className="text-zinc-500 text-[11px]">{t.fecha} {t.hora}</span>
                      </div>
                      <div className="text-zinc-300 text-[11px] mt-0.5 font-sans">
                        {t.clienteNombre || 'Cliente Mostrador'}
                        {t.items && t.items.length > 0 && (
                          <span className="text-zinc-500 ml-2 font-mono">
                            ({t.items.reduce((s, it) => s + it.cantidad, 0)} items: {t.items.map((it) => `${it.cantidad}x ${it.nombreProducto}`).join(', ')})
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-bold text-white text-sm">
                        S/. {t.total.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTicketDetail({
                            numeroTicket: t.numeroTicket,
                            fecha: t.fecha,
                            hora: t.hora,
                            clienteNombre: t.clienteNombre,
                            clienteDni: t.clienteDni,
                            metodoPago: t.metodoPago,
                            operador: t.operador || 'Caja / POS',
                            total: t.total,
                            subtotal: t.subtotal,
                            descuento: t.descuento,
                            items: t.items,
                            esOffline: t.esOffline,
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Ver Ticket</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-white/10 flex justify-end">
              <button
                type="button"
                onClick={() => setMostrarHistorialTickets(false)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PARA ASIGNAR DNI Y ACTIVAR CUENTA */}
      {socioParaAsignarDni && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            className="w-full max-w-md bg-zinc-900 border-2 border-amber-400/40 rounded-3xl p-6 sm:p-7 shadow-2xl relative overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-amber-400 text-black">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black uppercase text-white font-display">
                    Asignar DNI &amp; Activar Cuenta
                  </h3>
                  <p className="text-xs text-zinc-400 font-mono">
                    Habilitar acceso y credenciales de socio
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSocioParaAsignarDni(null);
                  setNuevoDniInput('');
                  setNuevoEmailInput('');
                  setNuevoCelularInput('');
                  setErrorAsignarDni(null);
                }}
                className="p-1.5 rounded-xl bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Atleta Info */}
            <div className="mt-4 p-3.5 rounded-2xl bg-zinc-950 border border-white/5 space-y-1.5">
              <div className="text-xs font-mono text-zinc-400 uppercase">Atleta Titular:</div>
              <div className="text-base font-black text-amber-400 font-display">
                {socioParaAsignarDni.nombre}
              </div>
              <div className="flex items-center gap-2 text-xs text-zinc-400 font-sans pt-1">
                <span>Plan: <strong className="text-white">{socioParaAsignarDni.plan}</strong></span>
                <span>·</span>
                <span className="uppercase font-mono">Turno {socioParaAsignarDni.turno}</span>
              </div>
            </div>

            <p className="text-xs text-zinc-300 font-sans mt-3 leading-relaxed">
              Ingresa el DNI de 8 dígitos del atleta. Este número se guardará en su ficha, activará su cuenta en Supabase para que pueda iniciar sesión desde su teléfono con su DNI como usuario y contraseña, y registrará su asistencia de hoy.
            </p>

            {errorAsignarDni && (
              <div className="mt-3 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-mono">
                {errorAsignarDni}
              </div>
            )}

            <form onSubmit={handleGuardarNuevoDni} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-mono uppercase text-zinc-300 font-bold mb-1.5 flex items-center justify-between">
                  <span>Número de DNI (8 dígitos)</span>
                  <span className="text-[10px] text-amber-400 font-normal lowercase font-sans">Obligatorio</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  inputMode="numeric"
                  maxLength={8}
                  value={nuevoDniInput}
                  onChange={(e) => {
                    setNuevoDniInput(e.target.value.replace(/\D/g, '').slice(0, 8));
                    if (errorAsignarDni) setErrorAsignarDni(null);
                  }}
                  placeholder="Ej: 87654321"
                  required
                  className="w-full bg-zinc-950 border border-white/20 focus:border-amber-400 rounded-xl px-4 py-3 text-lg font-mono text-white tracking-widest outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-mono uppercase text-zinc-300 font-bold mb-1.5 flex items-center justify-between">
                  <span>Correo Electrónico</span>
                  <span className="text-[10px] text-zinc-500 font-normal lowercase font-sans">Para acceso Google</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={nuevoEmailInput}
                    onChange={(e) => setNuevoEmailInput(e.target.value)}
                    placeholder="ejemplo@gmail.com (Para acceso Google)"
                    className="w-full bg-zinc-950 border border-white/20 focus:border-amber-400 rounded-xl pl-10 pr-4 py-2.5 text-sm font-sans text-white placeholder-zinc-500 outline-none transition-colors"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono uppercase text-zinc-300 font-bold mb-1.5 flex items-center justify-between">
                  <span>Celular / WhatsApp</span>
                  <span className="text-[10px] text-zinc-500 font-normal lowercase font-sans">Para enviar credenciales</span>
                </label>
                <div className="relative">
                  <Smartphone className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={9}
                    value={nuevoCelularInput}
                    onChange={(e) => setNuevoCelularInput(e.target.value.replace(/\D/g, '').slice(0, 9))}
                    placeholder="987654321 (Para enviar credenciales)"
                    className="w-full bg-zinc-950 border border-white/20 focus:border-amber-400 rounded-xl pl-10 pr-4 py-2.5 text-sm font-sans text-white placeholder-zinc-500 outline-none transition-colors font-mono"
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSocioParaAsignarDni(null);
                    setNuevoDniInput('');
                    setNuevoEmailInput('');
                    setNuevoCelularInput('');
                    setErrorAsignarDni(null);
                  }}
                  className="flex-1 px-4 py-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-mono uppercase font-bold transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingDni || nuevoDniInput.length !== 8}
                  className="flex-1 px-4 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-black font-black text-xs font-mono uppercase tracking-wider transition-all cursor-pointer shadow-lg shadow-amber-400/20 flex items-center justify-center gap-1.5"
                >
                  {isSubmittingDni ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Guardando...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Guardar &amp; Activar</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* MODAL DE ENTREGA DE CREDENCIALES Y ASISTENCIA DE BIENVENIDA */}
      {credencialesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-md bg-zinc-900 border border-amber-400/30 rounded-3xl p-6 shadow-2xl relative overflow-hidden"
          >
            {/* Header decorativo */}
            <div className="flex items-start justify-between pb-4 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-400/10 border border-amber-400/30 flex items-center justify-center text-amber-400">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-display font-black text-lg text-white uppercase tracking-tight">
                    Credenciales Activadas
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Acceso web y registro de bienvenida
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCredencialesModal(null)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Contenido / Tarjeta de Credenciales */}
            <div className="mt-5 space-y-4">
              {/* Badge verde de asistencia */}
              {credencialesModal.asistenciaMarcada && (
                <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2.5 text-emerald-400">
                  <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-400" />
                  <span className="text-xs font-bold leading-tight">
                    ✅ Asistencia de hoy registrada automáticamente a las {credencialesModal.hora}
                  </span>
                </div>
              )}

              {/* Tarjeta de Credenciales */}
              <div className="p-4 rounded-2xl bg-zinc-950 border border-white/10 space-y-3 font-mono text-xs">
                <div className="flex justify-between items-start pb-2 border-b border-white/5">
                  <span className="text-zinc-500 uppercase text-[10px]">Socio</span>
                  <span className="text-white font-bold text-right text-sm">
                    {credencialesModal.nombre}
                  </span>
                </div>

                <div className="flex justify-between items-center pb-2 border-b border-white/5">
                  <span className="text-zinc-500 uppercase text-[10px]">Plan Activo</span>
                  <span className="text-amber-400 font-bold">{credencialesModal.plan}</span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="p-2.5 rounded-xl bg-zinc-900 border border-amber-400/20">
                    <span className="text-zinc-500 block text-[10px] uppercase">Usuario</span>
                    <span className="text-white font-black text-sm tracking-widest">{credencialesModal.dni}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-zinc-900 border border-amber-400/20">
                    <span className="text-zinc-500 block text-[10px] uppercase">Contraseña</span>
                    <span className="text-amber-400 font-black text-sm tracking-widest">{credencialesModal.dni}</span>
                  </div>
                </div>

                <div className="p-2 rounded-xl bg-zinc-900/60 border border-white/5 text-[11px] text-zinc-400 text-center">
                  🌐 Página Web: <span className="text-amber-400 font-bold">trankilandiagym.qatuweb.com</span>
                </div>

                {credencialesModal.email && (
                  <div className="flex justify-between items-center text-[11px] pt-1">
                    <span className="text-zinc-500">Email:</span>
                    <span className="text-zinc-300 truncate max-w-[210px]">{credencialesModal.email}</span>
                  </div>
                )}
                {credencialesModal.phone && (
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-zinc-500">Celular:</span>
                    <span className="text-zinc-300">{credencialesModal.phone}</span>
                  </div>
                )}
              </div>

              {/* Botones de acción */}
              <div className="space-y-2 pt-2">
                {/* Botón WhatsApp */}
                <button
                  type="button"
                  onClick={() => {
                    const phoneClean = (credencialesModal.phone || '').replace(/\D/g, '');
                    if (!phoneClean) {
                      alert('El socio no tiene un número de celular registrado.');
                      return;
                    }
                    const waNumber = phoneClean.length === 9 ? `51${phoneClean}` : phoneClean;
                    const waText =
                      `¡Hola ${credencialesModal.nombre}! 👋 Bienvenido a Trankilandia Gym 🏋️‍♂️💪\n\n` +
                      `Tu membresía *${credencialesModal.plan}* ya se encuentra activa.\n\n` +
                      `🔑 *Tus Credenciales de Acceso al Portal:*\n` +
                      `• Página Web: https://trankilandiagym.qatuweb.com\n` +
                      `• Usuario: ${credencialesModal.dni}\n` +
                      `• Contraseña: ${credencialesModal.dni}\n\n` +
                      `Tu usuario y contraseña es tu número de DNI.\n\n` +
                      (credencialesModal.asistenciaMarcada
                        ? `✅ *Asistencia de hoy registrada automáticamente a las ${credencialesModal.hora}*\n\n`
                        : '') +
                      `¡A entrenar con todo! 🔥`;

                    window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(waText)}`, '_blank');
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs font-display uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>📲 Enviar Credenciales por WhatsApp</span>
                </button>

                {/* Botón Copiar */}
                <button
                  type="button"
                  onClick={() => {
                    const textToCopy =
                      `TRANKILANDIA GYM · CREDENCIALES DE ACCESO\n` +
                      `Socio: ${credencialesModal.nombre}\n` +
                      `Plan: ${credencialesModal.plan}\n` +
                      `Página Web: https://trankilandiagym.qatuweb.com\n` +
                      `Usuario: ${credencialesModal.dni}\n` +
                      `Contraseña: ${credencialesModal.dni}\n` +
                      `Tu usuario y contraseña es tu número de DNI.\n` +
                      (credencialesModal.asistenciaMarcada
                        ? `✅ Asistencia de hoy registrada a las ${credencialesModal.hora}\n`
                        : '');
                    navigator.clipboard.writeText(textToCopy);
                    setCopiedCredenciales(true);
                    setTimeout(() => setCopiedCredenciales(false), 2500);
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold text-xs font-mono uppercase transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  {copiedCredenciales ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span className="text-emerald-400">¡Credenciales Copiadas!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 text-amber-400" />
                      <span>📋 Copiar Credenciales</span>
                    </>
                  )}
                </button>

                {/* Botón Ver Boleta si aplica */}
                {credencialesModal.member && (
                  <button
                    type="button"
                    onClick={() => {
                      const member = credencialesModal.member!;
                      const amount = credencialesModal.amount || 0;
                      const type = credencialesModal.paymentType || 'Membresía Completa';
                      const method = credencialesModal.paymentMethod || 'yape';
                      setCredencialesModal(null);
                      setReceiptModal({
                        isOpen: true,
                        member,
                        amount,
                        type,
                        method,
                      });
                    }}
                    className="w-full py-2 px-4 rounded-xl border border-white/10 hover:border-amber-400/40 text-zinc-400 hover:text-white font-mono text-xs transition-colors cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Ver / Imprimir Boleta de Pago</span>
                  </button>
                )}

                {/* Botón Listo */}
                <button
                  type="button"
                  onClick={() => setCredencialesModal(null)}
                  className="w-full py-2.5 px-4 rounded-xl bg-zinc-800/80 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 font-bold text-xs uppercase transition-colors cursor-pointer"
                >
                  Listo
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* MODAL DE COMPROBANTE OFICIAL DE MEMBRESÍA */}
      <ReceiptModal
        isOpen={receiptModal.isOpen}
        onClose={() => setReceiptModal({ ...receiptModal, isOpen: false })}
        member={receiptModal.member}
        paymentAmount={receiptModal.amount}
        paymentTypeTitle={receiptModal.type}
        paymentMethod={receiptModal.method}
      />

      {/* NOTIFICACIÓN FLOTANTE GLOBAL DEL LECTOR OMNIDIRECCIONAL 2D (ACTIVA EN TODAS LAS PESTAÑAS) */}
      {showOmniToast && lastScanResult.status && (
        <OmniScanToast
          scanResult={lastScanResult}
          onClose={() => setShowOmniToast(false)}
          onCobrarDeuda={(targetDni) => {
            setActiveTab('cobros');
            const found = members.find((m) => m.dni === targetDni);
            if (found) {
              setLiquidatingMember(found);
              setCustomAbonoAmount(found.balanceDue);
            }
          }}
          onRenovar={(socio) => {
            handleRenovarDesdeEscaneo(socio);
          }}
          onRenovarPlan={(targetDni) => {
            handleRenovarDesdeEscaneo(targetDni);
          }}
          onInscribir={(unregisteredDni) => {
            handleInscribirNuevoDni(unregisteredDni);
          }}
          onInscribirDni={(unregisteredDni) => {
            handleInscribirNuevoDni(unregisteredDni);
          }}
          onVerPerfil={(targetDni) => {
            const found =
              members.find((m) => m.dni === targetDni) ||
              (targetDni && sociosMap.get(targetDni) ? (sociosMap.get(targetDni) as any) : null);
            if (found) {
              setProfileModalMember(found);
              setProfileModalTab('personal');
            }
          }}
        />
      )}

      {/* MODAL DE ESCÁNER ÓPTICO CON CÁMARA (DNI AZUL & DNIe) */}
      <CameraScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onScanDni={(dni) => {
          setIsCameraScannerOpen(false);
          procesarIngresoPorDni(dni);
        }}
      />
    </div>
  );
}
