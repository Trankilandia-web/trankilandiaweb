-- ==============================================================================
-- TRANKILANDIA GYM · VERIFICACIÓN DE BASE DE DATOS Y REALTIME (SOLO LECTURA + REALTIME)
-- ==============================================================================
-- Ejecutar en el SQL Editor de Supabase (sin modificar RLS ni roles).
-- Referencia: docs/analisis/ANALISIS_Y_PLAN_PROCESOS.md (Sección 4 y Fase 6).
-- ==============================================================================

-- 1. Verificar funciones oficiales y trigger de protección de saldo
SELECT proname
FROM pg_proc
WHERE proname IN (
  'liquidar_saldo_socio',
  'renovar_membresia_socio',
  'registrar_venta_pos',
  'proteger_reduccion_saldo_socios'
);

-- 2. Verificar triggers activos en public.socios
SELECT tgname
FROM pg_trigger
WHERE tgrelid = 'public.socios'::regclass
  AND NOT tgisinternal;

-- 3. Verificar si la tabla socios emite eventos en tiempo real
SELECT tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime';

-- 4. Si 'socios' no aparece en supabase_realtime, ejecutar (idempotente):
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'socios'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.socios;
  END IF;
END
$$;

-- 5. Auditoría: Socios con deuda que ya tenían una liquidación total registrada
SELECT s.id, s.nombre, s.saldo_pendiente, MAX(i.created_at) AS ultima_liquidacion
FROM public.socios s
JOIN public.ingresos i ON i.key_socio = s.id
WHERE i.tipo = 'Liquidación Total de Saldo'
  AND s.saldo_pendiente > 0
GROUP BY s.id, s.nombre, s.saldo_pendiente
ORDER BY ultima_liquidacion DESC;

-- 6. Auditoría: Renovaciones de los últimos 30 días cuya fecha_fin quedó demasiado corta
SELECT s.id, s.nombre, s.fecha_fin, i.created_at AS fecha_renovacion, i.tipo
FROM public.socios s
JOIN public.ingresos i ON i.key_socio = s.id
WHERE i.tipo ILIKE 'Renovaci%'
  AND i.created_at > NOW() - INTERVAL '30 days'
  AND s.fecha_fin < (i.created_at AT TIME ZONE 'America/Lima')::date + 20
ORDER BY i.created_at DESC;
