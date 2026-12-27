-- 008_pagado_por_socio_y_movimientos_caja.sql
-- 1) Gastos de la casa que un socio pagó de su bolsillo: gastos.pagado_por_socio_id.
--    Null = lo pagó la caja de la casa. Solo en gastos de tipo 'casa'.
--    Es una columna aparte de socio_id: socio_id dice a quién se le DESCUENTA un gasto
--    personal; pagado_por_socio_id dice a quién se le DEBE un gasto de la casa.
-- 2) Entradas y salidas de caja que no son reserva ni gasto: tabla movimientos_caja con
--    su catálogo tipos_movimiento_caja.
-- 3) Vista saldos_historicos: totales de todo el historial sumados en la base (para los
--    «Saldos a hoy»; pocas filas, nunca la trunca el límite de filas de la API).
--    Las reglas de cálculo siguen en el código (calcularCuadre): la vista solo suma.
--
-- REQUISITO: antes de correrla debe estar desplegado el código que embebe socios desde
-- gastos con la relación explícita (socios!socio_id). Con dos claves foráneas de gastos
-- a socios, un embed «socios(...)» sin hint falla por ambigüedad (PGRST201).
--
-- Correr a mano en el SQL Editor de Supabase (una sola transacción).
-- Las consultas A (antes) y D (después) están al final, comentadas.

begin;

-- 1) Gasto de la casa pagado por un socio -------------------------------------------
alter table gastos
  add column pagado_por_socio_id smallint references socios(id);

-- Solo un gasto de la casa puede estar pagado por un socio.
alter table gastos add constraint gastos_pagado_por_solo_casa
  check (tipo = 'casa' or pagado_por_socio_id is null);

-- 2) Movimientos de caja ------------------------------------------------------------
create table tipos_movimiento_caja (
  id smallint primary key,
  nombre text not null unique
);

-- IMPORTANTE: los ids se referencian fijos en el código y en la constraint de abajo
-- (3 y 4 llevan socio). Si se cambia el catálogo, revisar ambos.
insert into tipos_movimiento_caja (id, nombre) values
  (1, 'Préstamo a Ana'),      -- baja la caja, sube lo que Ana debe
  (2, 'Abono de Ana'),        -- sube la caja, baja lo que Ana debe
  (3, 'Devolución a socio'),  -- baja la caja y el saldo del socio
  (4, 'Aporte de socio'),     -- sube la caja y el saldo del socio
  (5, 'Ingreso extra');       -- sube la caja y la utilidad (se reparte por porcentaje)

create table movimientos_caja (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  tipo_movimiento_id smallint not null references tipos_movimiento_caja(id),
  monto numeric(12,2) not null check (monto > 0),
  metodo_pago_id smallint not null references metodos_pago(id), -- sin default: se elige siempre
  socio_id smallint references socios(id),
  nota text check (nota is null or char_length(nota) <= 200),
  created_at timestamptz not null default now(),
  -- El socio es obligatorio en devolución (3) y aporte (4), y no aplica en los demás.
  constraint movimientos_socio_segun_tipo
    check ((tipo_movimiento_id in (3, 4)) = (socio_id is not null))
);

create index idx_movimientos_caja_fecha on movimientos_caja (fecha);

alter table tipos_movimiento_caja enable row level security;
alter table movimientos_caja enable row level security;
create policy "authenticated_full_access" on tipos_movimiento_caja for all to authenticated using (true) with check (true);
create policy "authenticated_full_access" on movimientos_caja for all to authenticated using (true) with check (true);

-- 3) Totales de todo el historial -----------------------------------------------------
-- Una fila por concepto (y por socio o tipo cuando aplica). Sin corte de fecha:
-- incluye anticipos de reservas futuras. Las reservas canceladas no cuentan (igual que hoy).
-- security_invoker: la vista se consulta con los permisos y el RLS de quien la lee,
-- no con los de su dueño (postgres).
create view saldos_historicos with (security_invoker = true) as
  select 'cobrado'::text as concepto, null::smallint as socio_id, null::smallint as tipo_movimiento_id,
         coalesce(sum(monto_pagado), 0)::numeric(14,2) as total, count(*) as n
  from reservas where estado_reserva_id <> 3
  union all
  select 'gastos_casa', null, null, coalesce(sum(monto), 0), count(*)
  from gastos where tipo = 'casa'
  union all
  select 'pagado_por_socio', pagado_por_socio_id, null, sum(monto), count(*)
  from gastos where tipo = 'casa' and pagado_por_socio_id is not null
  group by pagado_por_socio_id
  union all
  -- socio_id null = retiros «Por confirmar»
  select 'retiros', socio_id, null, sum(monto), count(*)
  from gastos where tipo = 'personal'
  group by socio_id
  union all
  select 'movimiento', socio_id, tipo_movimiento_id, sum(monto), count(*)
  from movimientos_caja
  group by tipo_movimiento_id, socio_id;

-- 4) Permisos ------------------------------------------------------------------------
-- Supabase da por defecto privilegios a anon sobre todo objeto nuevo de public.
-- Se quitan: anon no puede ni leer las tablas nuevas ni la vista (aunque el RLS ya lo
-- bloquearía en las tablas, la vista devolvería filas en cero). Solo authenticated.
revoke all on tipos_movimiento_caja, movimientos_caja, saldos_historicos from anon, public;
grant select on tipos_movimiento_caja, saldos_historicos to authenticated;
grant select, insert, update, delete on movimientos_caja to authenticated;

commit;


-- =============================================================================
-- ANTES DE CORRER (solo lectura)
-- =============================================================================
-- A1. La 008 no está aplicada: las tres columnas deben dar null y la segunda consulta, 0 filas.
--   select to_regclass('public.movimientos_caja')      as movimientos,
--          to_regclass('public.tipos_movimiento_caja') as tipos,
--          to_regclass('public.saldos_historicos')     as vista;
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'gastos' and column_name = 'pagado_por_socio_id';
--
-- A2. Totales actuales. ANOTA el resultado para compararlo en D2:
--   select
--     (select coalesce(sum(monto_pagado), 0) from reservas where estado_reserva_id <> 3) as cobrado,
--     (select coalesce(sum(monto), 0) from gastos where tipo = 'casa')                    as gastos_casa,
--     (select coalesce(sum(monto), 0) from gastos where tipo = 'personal')                as retiros,
--     (select count(*) from gastos)                                                        as n_gastos;
--
-- A3. Catálogos que se referencian (socios 1 y 2; categoría 9 la usa D3) y la única
--     clave foránea actual de gastos a socios (debe salir 1 fila, sobre socio_id):
--   select * from socios order by id;
--   select * from metodos_pago order by id;
--   select id, nombre from categorias_gasto where id in (9, 12);
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.gastos'::regclass and confrelid = 'public.socios'::regclass;
--
-- A4. Reservas canceladas con monto pagado (no cuentan en «cobrado»; si alguna es un
--     anticipo no reembolsado, se registra luego como «Ingreso extra» con nota):
--   select r.id, r.fecha_checkin, h.nombre_completo, r.monto_total, r.monto_pagado
--   from reservas r join huespedes h on h.id = r.huesped_id
--   where r.estado_reserva_id = 3 and r.monto_pagado > 0
--   order by r.fecha_checkin;


-- =============================================================================
-- DESPUÉS DE CORRER
-- =============================================================================
-- D1. Estructura, seguridad y permisos.
--   -- 5 tipos:
--   select * from tipos_movimiento_caja order by id;
--   -- 2 constraints nuevas:
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conname in ('gastos_pagado_por_solo_casa', 'movimientos_socio_segun_tipo');
--   -- Ahora gastos tiene 2 claves foráneas a socios (socio_id y pagado_por_socio_id):
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.gastos'::regclass and confrelid = 'public.socios'::regclass;
--   -- RLS activo y 2 políticas:
--   select relname, relrowsecurity from pg_class
--   where relname in ('movimientos_caja', 'tipos_movimiento_caja');          -- ambas true
--   select tablename, policyname, roles from pg_policies
--   where tablename in ('movimientos_caja', 'tipos_movimiento_caja');        -- {authenticated}
--   -- La vista usa security_invoker (debe mostrar {security_invoker=true}):
--   select relname, reloptions from pg_class where relname = 'saldos_historicos';
--   -- anon no tiene NINGÚN privilegio sobre lo nuevo (0 filas):
--   select grantee, table_name, privilege_type from information_schema.role_table_grants
--   where table_schema = 'public'
--     and table_name in ('movimientos_caja', 'tipos_movimiento_caja', 'saldos_historicos')
--     and grantee in ('anon', 'PUBLIC');
--   -- Lo mismo, preguntado directo (todo false para anon, select true para authenticated):
--   select t,
--          has_table_privilege('anon', t, 'select')          as anon_select,
--          has_table_privilege('anon', t, 'insert')          as anon_insert,
--          has_table_privilege('authenticated', t, 'select') as auth_select
--   from unnest(array['public.movimientos_caja', 'public.tipos_movimiento_caja', 'public.saldos_historicos']) t;
--
-- D2. Nada cambió en los datos. Las dos primeras dan 0; en la vista, 'cobrado' y
--     'gastos_casa' deben ser iguales a A2, y la suma de las filas 'retiros', igual a
--     A2.retiros. No debe haber filas 'pagado_por_socio' ni 'movimiento'.
--   select count(*) from gastos where pagado_por_socio_id is not null;  -- 0
--   select count(*) from movimientos_caja;                              -- 0
--   select * from saldos_historicos order by concepto, socio_id;
--
-- D3. Las reglas se cumplen. Prueba inserts válidos e inválidos y NO deja datos, por dos
--     vías independientes:
--       a) cada prueba corre en su propio sub-bloque (savepoint) y siempre termina en
--          excepción —la del propio error, o una forzada si el insert pasó—, así que su
--          insert se deshace al instante;
--       b) todo va entre begin y rollback: si algo fallara a mitad (incluso fuera de los
--          sub-bloques), la transacción queda abortada y el rollback final la descarta.
--     Corre las 4 sentencias juntas. Lee la pestaña de mensajes: 9 líneas OK y
--     «0 fallos»; la última consulta debe dar 0.
--   begin;
--   do $$
--   declare
--     pruebas text[] := array[
--       -- descripción | sql | 'si' = debe aceptarse, 'no' = debe rechazarse
--       ['préstamo con fecha pasada',   $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id) values ('2026-03-14', 1, 800000, 2)$q$, 'si'],
--       ['aporte con socio',            $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id, socio_id) values (current_date, 4, 100, 1, 2)$q$, 'si'],
--       ['devolución sin socio',        $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id) values (current_date, 3, 100, 1)$q$, 'no'],
--       ['ingreso extra con socio',     $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id, socio_id) values (current_date, 5, 100, 1, 1)$q$, 'no'],
--       ['movimiento sin cuenta',       $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto) values (current_date, 5, 100)$q$, 'no'],
--       ['monto en cero',               $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id) values (current_date, 5, 0, 1)$q$, 'no'],
--       ['tipo inexistente',            $q$insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id) values (current_date, 9, 100, 1)$q$, 'no'],
--       ['gasto casa pagado por socio', $q$insert into gastos (fecha, tipo, categoria_gasto_id, metodo_pago_id, monto, pagado_por_socio_id) values (current_date, 'casa', 9, 2, 100, 1)$q$, 'si'],
--       ['gasto personal pagado por',   $q$insert into gastos (fecha, tipo, categoria_gasto_id, metodo_pago_id, monto, socio_id, pagado_por_socio_id) values (current_date, 'personal', 12, 2, 100, 1, 1)$q$, 'no']
--     ];
--     i int;
--     ok boolean;
--     fallos int := 0;
--   begin
--     for i in 1 .. array_length(pruebas, 1) loop
--       begin
--         execute pruebas[i][2];
--         raise exception using errcode = 'P0001', message = 'aceptado';  -- deshace el insert
--       exception
--         when sqlstate 'P0001' then
--           ok := pruebas[i][3] = 'si';
--           if not ok then fallos := fallos + 1; end if;
--           raise notice '% %', case when ok then 'OK   ' else 'FALLO' end, pruebas[i][1] || ' (se aceptó)';
--         when others then
--           ok := pruebas[i][3] = 'no';
--           if not ok then fallos := fallos + 1; end if;
--           raise notice '% %', case when ok then 'OK   ' else 'FALLO' end, pruebas[i][1] || ' (rechazado: ' || sqlerrm || ')';
--       end;
--     end loop;
--     raise notice '% fallos', fallos;
--   end $$;
--   rollback;
--   select count(*) as deben_ser_cero from movimientos_caja;
-- =============================================================================
