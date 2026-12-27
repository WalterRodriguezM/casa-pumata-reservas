# Casa Pumata · Reservas

Sistema de reservas, gastos y reportes de Casa Pumata (casa de alquiler completa).
Un solo usuario, sin roles.

**Stack:** Next.js (App Router) · Supabase (Postgres + Auth) · Vercel.

## Correr en local

1. `npm install`
2. Crear `.env.local` con:
   ```
   NEXT_PUBLIC_SUPABASE_URL=...
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
   ```
3. `npm run dev` y abrir <http://localhost:3001> (el puerto está fijo en 3001).

Local usa la misma base de Supabase que producción: lo que se crea en local queda en los datos reales.

## Deploy

Cada push a `main` se publica solo en Vercel.

## Base de datos

Las migraciones están en `supabase/migrations/` y se corren **a mano** en el SQL Editor de Supabase, en orden.

| Migración | Qué hace |
|---|---|
| 000_extensiones | Activa `pg_trgm`. Solo para un proyecto nuevo; en producción ya está. |
| 001_fase1_modelo_datos | Catálogos, huéspedes, reservas, gastos y RLS («cualquier autenticado puede todo»). |
| 002_checkout_inclusivo | El día de check-out quedaba ocupado (la 004 lo revierte). |
| 003_documento_opcional | El documento del huésped pasa a ser opcional. |
| 004_relevo_mismo_dia_y_metodo_opcional | Un huésped puede salir y otro entrar el mismo día; método de pago opcional. |
| 005_categoria_comision_ana | La categoría «Cuidado» pasa a «Comisión Ana». |
| 006_gastos_tipo_socio_cuenta | Socios (Nelson 40 %, María Josse 60 %), gastos casa/personal, socio y cuenta. |
| 007_color_origenes | Color (hex) de cada origen de reserva; null usa el gris por defecto de la app. |
| 008_pagado_por_socio_y_movimientos_caja | Gasto de la casa pagado por un socio, movimientos de caja (préstamo y abonos de Ana, devolución y aporte de socio, ingreso extra) y vista `saldos_historicos`. |
| 009_cancelacion_con_pagos | Cancelar con reparto de lo pagado (`cancelar_reserva`), corregir ese reparto (`corregir_reparto`) y reactivar sin doble conteo (`reactivar_reserva`); guardas en la base: ninguna reserva se borra ni nace cancelada, y el ingreso ligado no se toca desde Caja. |

La carpeta `importar/` (Excel y script de carga de reservas) tiene datos personales y no va al repo.

## Pantallas

- **Home:** próximas reservas, ocupación del mes e ingresos contra gastos de la casa.
- **Calendario:** cada reserva es una barra con el color de su origen (leyenda arriba); arrastrar sobre días libres abre el wizard de reserva.
- **Reservas:** listado con filtros por huésped, año y mes de check-in, origen y estado. El detalle de una reserva permite registrar abonos, editarla, corregir sus fechas y cancelarla; el de una cancelada, reactivarla y corregir el reparto.
- **Gastos:** tabla editable con filtros por año, mes, tipo, socio, pagado por, categoría y cuenta.
- **Caja:** movimientos que no son reserva ni gasto (préstamo y abonos de Ana, devoluciones y aportes de socios, ingresos extra).
- **Reportes:** resumen del período con comparación, gráfico por mes, exportación a CSV y cuadre por socio.

## Reglas de negocio

- **Ocupación:** una reserva ocupa las noches del check-in a la noche anterior al check-out. El día de salida otra reserva puede entrar.
- **Cruce de fechas:** la base impide que dos reservas no canceladas se crucen.
- **Ingresos:** monto cobrado de las reservas, contado en el mes del check-in.
- **Utilidad a repartir:** ingresos cobrados + ingresos extra − gastos de la casa. Se reparte según el porcentaje de cada socio.
- **Saldo de cada socio:** su parte de la utilidad − sus gastos personales, retiros y préstamos.
- **Saldo de caja:** utilidad − todos los retiros personales, incluidos los «Por confirmar». Es igual a la suma de los saldos de los socios menos los retiros por confirmar.
- **Comisión de Ana:** sobre el valor bruto, según el check-in de cada reserva. Booking y Airbnb: 7 % hasta septiembre de 2026 y 3 % desde el 1 de octubre de 2026. Demás orígenes: 10 %.
- **Comparación en Reportes:** un mes se compara con el mes anterior; el año completo o varios meses, con los mismos meses del año anterior.

### Corregir fechas, cancelar y reactivar (migración 009)

- **Ninguna reserva se borra** desde la app (la base también lo impide).
- **Corregir fechas:** solo en reservas activas; conserva huésped, montos, pagos y origen. Si las fechas nuevas se cruzan con otra reserva no se guarda y se dice con cuál. Se permiten fechas pasadas. El total no cambia solo: se avisa si cambian las noches, y se pide confirmar si cambia el mes del reporte, la tasa de comisión de Ana o la entrada queda en el pasado.
- **Cancelar:** si lo pagado es 0, basta confirmar. Si no, se registra cuánto se devolvió y cuánto se quedó la casa; la suma debe ser igual a lo pagado. Lo que se quedó la casa crea en Caja un «Ingreso extra» ligado a la reserva (cuenta y fecha obligatorias). Lo devuelto no cuenta en caja. La reserva conserva su pagado y sigue excluida de los cálculos. Todo en una sola transacción.
- **Corregir reparto:** en una cancelada, cambia lo devuelto y lo que se quedó la casa sin reactivarla (sirve aunque sus fechas ya estén ocupadas). El ingreso ligado se ajusta, se crea o se borra (si queda en 0).
- **Ingreso ligado en Caja:** su fecha, cuenta y nota se editan en Caja; el tipo y el monto solo con «Corregir reparto», y no se borra desde Caja.
- **Reactivar:** borra el ingreso ligado y deja el pagado en lo que se quedó la casa, para que el mismo dinero no cuente dos veces. Si otra reserva ya ocupa las fechas, no se reactiva.
- **Editar reserva** ya no cancela ni reactiva; en una cancelada, el total y lo pagado quedan fijos.
