-- 009_cancelacion_con_pagos.sql
-- Cancelar una reserva con control de lo pagado, corregir ese reparto, reactivarla sin contar
-- dos veces el mismo dinero, y blindar en la base las reglas que hasta ahora solo cuidaba la app.
--
--  1) reservas.monto_devuelto: cuánto se le devolvió al huésped al cancelar.
--     null = cancelación sin reparto registrado (las canceladas de antes de la 009).
--  2) movimientos_caja.reserva_id: el «Ingreso extra» con lo que se quedó la casa queda
--     ligado a su reserva (máximo uno por reserva).
--  3) Funciones cancelar_reserva, corregir_reparto y reactivar_reserva: cada una en una sola
--     transacción y validando todo en la base.
--  4) Guardas (triggers): no se crea una reserva ya cancelada; una reserva no cambia a/desde
--     «Cancelada» ni toca lo repartido fuera de esas funciones; una cancelada no cambia fechas
--     ni montos; el ingreso ligado no se crea, borra ni cambia de monto o tipo desde Caja;
--     ninguna reserva se borra.
--
-- La reserva cancelada conserva su monto_pagado y sigue excluida de los cálculos (como hoy):
-- lo que se quedó la casa cuenta solo como «Ingreso extra»; lo devuelto no cuenta.
-- La vista saldos_historicos no cambia.
--
-- Correr a mano en el SQL Editor de Supabase (una sola transacción).
-- Consultas A (antes) y D (después) al final.

begin;

-- 1) Columnas ----------------------------------------------------------------------------
alter table reservas
  add column monto_devuelto numeric(12,2);

alter table reservas add constraint reservas_devuelto_valido
  check (monto_devuelto is null
         or (estado_reserva_id = 3 and monto_devuelto >= 0 and monto_devuelto <= monto_pagado));

alter table movimientos_caja
  add column reserva_id uuid references reservas(id) on delete restrict;

-- Solo un «Ingreso extra» (tipo 5) puede ligarse a una reserva, y como máximo uno por reserva.
alter table movimientos_caja add constraint movimientos_reserva_solo_ingreso_extra
  check (reserva_id is null or tipo_movimiento_id = 5);
create unique index movimientos_caja_una_retencion_por_reserva
  on movimientos_caja (reserva_id) where reserva_id is not null;

-- 2) Permiso interno de las funciones -------------------------------------------------------
-- Las funciones encienden esta marca solo dentro de su transacción (set_config(..., true));
-- los triggers de abajo la exigen para las operaciones protegidas. Cada petición de la API
-- es su propia transacción, y set_config no está expuesto por la API, así que un cliente no
-- puede encenderla antes de un update. Si una función falla a mitad, Postgres revierte la marca.
create function reserva_rpc_activa() returns boolean
language sql stable as $$
  select coalesce(current_setting('casa.reserva_rpc', true), '') = 'on'
$$;

-- 3) Guardas en reservas ----------------------------------------------------------------------
create function guarda_reservas() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las reservas no se eliminan. Cancélala desde la app.' using errcode = 'P0001';
  end if;

  -- Ninguna reserva nace cancelada ni con un reparto (ni siquiera desde las funciones).
  if tg_op = 'INSERT' then
    if new.estado_reserva_id = 3 or new.monto_devuelto is not null then
      raise exception 'Una reserva nueva no puede crearse cancelada.' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if reserva_rpc_activa() then
    return new;
  end if;

  if old.estado_reserva_id <> 3 and new.estado_reserva_id = 3 then
    raise exception 'Para cancelar usa «Cancelar reserva»: registra qué pasó con lo pagado.' using errcode = 'P0001';
  end if;
  if old.estado_reserva_id = 3 and new.estado_reserva_id <> 3 then
    raise exception 'Para reactivar usa «Reactivar reserva».' using errcode = 'P0001';
  end if;
  if old.estado_reserva_id = 3 and (new.fecha_checkin <> old.fecha_checkin
                                    or new.fecha_checkout <> old.fecha_checkout
                                    or new.monto_pagado <> old.monto_pagado
                                    or new.monto_total <> old.monto_total) then
    raise exception 'Una reserva cancelada no cambia fechas ni montos.' using errcode = 'P0001';
  end if;
  if new.monto_devuelto is distinct from old.monto_devuelto then
    raise exception 'Lo devuelto se registra al cancelar o con «Corregir reparto».' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger reservas_guarda
  before insert or update or delete on reservas
  for each row execute function guarda_reservas();

-- 4) Guardas en el ingreso ligado ---------------------------------------------------------------
-- Desde Caja se puede corregir su fecha, cuenta y nota; no su monto, tipo ni reserva, ni borrarlo.
create function guarda_movimiento_ligado() returns trigger
language plpgsql as $$
begin
  if reserva_rpc_activa() then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' and new.reserva_id is not null then
    raise exception 'El ingreso de una cancelación se crea al cancelar la reserva.' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' and old.reserva_id is not null then
    raise exception 'Este ingreso está ligado a una reserva cancelada. Para cambiarlo o quitarlo, usa «Corregir reparto» en la reserva.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and old.reserva_id is not null
     and (new.monto <> old.monto
          or new.tipo_movimiento_id <> old.tipo_movimiento_id
          or new.reserva_id is distinct from old.reserva_id) then
    raise exception 'El monto de este ingreso sale del reparto de la cancelación: cámbialo con «Corregir reparto» en la reserva.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and old.reserva_id is null and new.reserva_id is not null then
    raise exception 'Un movimiento no se liga a una reserva desde Caja.' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

create trigger movimientos_caja_guarda_ligado
  before insert or update or delete on movimientos_caja
  for each row execute function guarda_movimiento_ligado();

-- 5) Cancelar ------------------------------------------------------------------------------------
-- Devuelve el id del «Ingreso extra» creado, o null si la casa no se quedó nada.
create function cancelar_reserva(
  p_reserva uuid,
  p_devuelto numeric,
  p_retenido numeric,
  p_cuenta smallint,
  p_fecha date
) returns uuid
language plpgsql security invoker as $$
declare
  r record;
  v_mov uuid;
begin
  select res.*, h.nombre_completo into r
  from reservas res join huespedes h on h.id = res.huesped_id
  where res.id = p_reserva
  for update of res;

  if not found then
    raise exception 'No se encontró la reserva.' using errcode = 'P0001';
  end if;
  if r.estado_reserva_id = 3 and r.monto_devuelto is not null then
    raise exception 'Esta reserva ya está cancelada y su reparto registrado.' using errcode = 'P0001';
  end if;
  if p_devuelto is null or p_retenido is null or p_devuelto < 0 or p_retenido < 0 then
    raise exception 'Los montos no pueden ser negativos.' using errcode = 'P0001';
  end if;
  if p_devuelto + p_retenido <> coalesce(r.monto_pagado, 0) then
    raise exception 'Devuelto (%) + se quedó la casa (%) debe ser igual a lo pagado (%).',
      p_devuelto, p_retenido, coalesce(r.monto_pagado, 0) using errcode = 'P0001';
  end if;
  if p_retenido > 0 and (p_cuenta is null or p_fecha is null) then
    raise exception 'Elige la cuenta y la fecha del ingreso que se quedó la casa.' using errcode = 'P0001';
  end if;

  perform set_config('casa.reserva_rpc', 'on', true);

  update reservas
  set estado_reserva_id = 3, monto_devuelto = p_devuelto
  where id = p_reserva;

  if p_retenido > 0 then
    insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id, reserva_id, nota)
    values (p_fecha, 5, p_retenido, p_cuenta, p_reserva,
            left(format('Retención por cancelación – %s (%s → %s)',
                        r.nombre_completo, to_char(r.fecha_checkin, 'DD/MM/YYYY'),
                        to_char(r.fecha_checkout, 'DD/MM/YYYY')), 200))
    returning id into v_mov;
  end if;

  perform set_config('casa.reserva_rpc', 'off', true);
  return v_mov;
end $$;

-- 6) Corregir un reparto mal escrito ---------------------------------------------------------------
-- Sin reactivar la reserva (sirve aunque sus fechas ya estén ocupadas). Conserva el pagado.
create function corregir_reparto(p_reserva uuid, p_devuelto numeric, p_retenido numeric,
                                 p_cuenta smallint, p_fecha date) returns void
language plpgsql security invoker as $$
declare r record;
begin
  select res.*, h.nombre_completo into r
  from reservas res join huespedes h on h.id = res.huesped_id
  where res.id = p_reserva for update of res;
  if not found then raise exception 'No se encontró la reserva.' using errcode = 'P0001'; end if;
  if r.estado_reserva_id <> 3 or r.monto_devuelto is null then
    raise exception 'Esta reserva no tiene un reparto registrado.' using errcode = 'P0001';
  end if;
  if p_devuelto is null or p_retenido is null or p_devuelto < 0 or p_retenido < 0 then
    raise exception 'Los montos no pueden ser negativos.' using errcode = 'P0001';
  end if;
  if p_devuelto + p_retenido <> coalesce(r.monto_pagado, 0) then
    raise exception 'Devuelto + se quedó la casa debe ser igual a lo pagado (%).', r.monto_pagado using errcode = 'P0001';
  end if;
  if p_retenido > 0 and (p_cuenta is null or p_fecha is null) then
    raise exception 'Elige la cuenta y la fecha del ingreso que se quedó la casa.' using errcode = 'P0001';
  end if;
  perform set_config('casa.reserva_rpc', 'on', true);
  update reservas set monto_devuelto = p_devuelto where id = p_reserva;
  if p_retenido = 0 then
    delete from movimientos_caja where reserva_id = p_reserva;
  else
    update movimientos_caja set monto = p_retenido, metodo_pago_id = p_cuenta, fecha = p_fecha
    where reserva_id = p_reserva;
    if not found then
      insert into movimientos_caja (fecha, tipo_movimiento_id, monto, metodo_pago_id, reserva_id, nota)
      values (p_fecha, 5, p_retenido, p_cuenta, p_reserva,
              left(format('Retención por cancelación – %s (%s → %s)', r.nombre_completo,
                          to_char(r.fecha_checkin, 'DD/MM/YYYY'), to_char(r.fecha_checkout, 'DD/MM/YYYY')), 200));
    end if;
  end if;
  perform set_config('casa.reserva_rpc', 'off', true);
end $$;

-- 7) Reactivar ------------------------------------------------------------------------------------
-- El dinero no se cuenta dos veces: se borra el «Ingreso extra» ligado y la reserva vuelve a
-- tener como pagado solo lo que la casa conserva (pagado − devuelto). Si sus fechas ya están
-- ocupadas, el exclusion constraint lo impide (23P01) y no cambia nada.
create function reactivar_reserva(p_reserva uuid, p_estado smallint) returns void
language plpgsql security invoker as $$
declare
  r reservas%rowtype;
begin
  select * into r from reservas where id = p_reserva for update;
  if not found then
    raise exception 'No se encontró la reserva.' using errcode = 'P0001';
  end if;
  if r.estado_reserva_id <> 3 then
    raise exception 'La reserva no está cancelada.' using errcode = 'P0001';
  end if;
  if p_estado not in (1, 2) then
    raise exception 'Elige si queda pendiente o confirmada.' using errcode = 'P0001';
  end if;

  perform set_config('casa.reserva_rpc', 'on', true);

  delete from movimientos_caja where reserva_id = p_reserva;

  update reservas
  set estado_reserva_id = p_estado,
      monto_pagado = r.monto_pagado - coalesce(r.monto_devuelto, 0),
      monto_devuelto = null
  where id = p_reserva;

  perform set_config('casa.reserva_rpc', 'off', true);
end $$;

-- 8) Permisos ---------------------------------------------------------------------------------------
revoke all on function cancelar_reserva(uuid, numeric, numeric, smallint, date) from public, anon;
revoke all on function corregir_reparto(uuid, numeric, numeric, smallint, date) from public, anon;
revoke all on function reactivar_reserva(uuid, smallint) from public, anon;
revoke all on function reserva_rpc_activa() from public, anon;
grant execute on function cancelar_reserva(uuid, numeric, numeric, smallint, date) to authenticated;
grant execute on function corregir_reparto(uuid, numeric, numeric, smallint, date) to authenticated;
grant execute on function reactivar_reserva(uuid, smallint) to authenticated;
grant execute on function reserva_rpc_activa() to authenticated;
-- Sin borrado de reservas desde la API (además del trigger).
revoke delete on reservas from anon, authenticated;

commit;


-- =============================================================================
-- ANTES DE CORRER (solo lectura). Cada consulta devuelve UNA tabla.
-- =============================================================================
-- A1. Estado previo: todas las filas deben tener ok = true.
--   select chequeo, esperado, obtenido, esperado = obtenido as ok from (values
--     ('008 aplicada (movimientos_caja existe)', 'sí',
--        case when to_regclass('public.movimientos_caja') is null then 'no' else 'sí' end),
--     ('reservas.monto_devuelto aún no existe', '0',
--        (select count(*)::text from information_schema.columns
--         where table_schema = 'public' and table_name = 'reservas' and column_name = 'monto_devuelto')),
--     ('movimientos_caja.reserva_id aún no existe', '0',
--        (select count(*)::text from information_schema.columns
--         where table_schema = 'public' and table_name = 'movimientos_caja' and column_name = 'reserva_id')),
--     ('funciones de la 009 aún no existen', '0',
--        (select count(*)::text from pg_proc
--         where proname in ('cancelar_reserva', 'corregir_reparto', 'reactivar_reserva',
--                           'reserva_rpc_activa', 'guarda_reservas', 'guarda_movimiento_ligado'))),
--     ('reservas sin triggers propios', '0',
--        (select count(*)::text from pg_trigger
--         where tgrelid = 'public.reservas'::regclass and not tgisinternal)),
--     ('reservas.monto_pagado no admite null', 'NO',
--        (select is_nullable from information_schema.columns
--         where table_schema = 'public' and table_name = 'reservas' and column_name = 'monto_pagado')),
--     ('existen las cuentas 1 y 2 que usa D3', '2',
--        (select count(*)::text from metodos_pago where id in (1, 2))),
--     ('existe el origen 1 que usa D3', '1',
--        (select count(*)::text from origenes_reserva where id = 1))
--   ) as t(chequeo, esperado, obtenido);
--
-- A2. Totales para comparar en D2 (anota el resultado):
--   select concepto, socio_id, tipo_movimiento_id, total, n
--   from saldos_historicos order by concepto, socio_id, tipo_movimiento_id;
--
-- A3. Canceladas con pagos (deben ser 0) e ingresos extra creados a mano:
--   select 'cancelada con pago' as que, r.fecha_checkin as fecha, h.nombre_completo as detalle, r.monto_pagado as monto
--   from reservas r join huespedes h on h.id = r.huesped_id
--   where r.estado_reserva_id = 3 and r.monto_pagado > 0
--   union all
--   select 'ingreso extra manual', m.fecha, coalesce(m.nota, '(sin nota)'), m.monto
--   from movimientos_caja m
--   where m.tipo_movimiento_id = 5
--   order by que, fecha;


-- =============================================================================
-- DESPUÉS DE CORRER. Cada consulta devuelve UNA tabla.
-- =============================================================================
-- D1. Estructura y permisos: todas las filas con ok = true.
--   select chequeo, esperado, obtenido, esperado = obtenido as ok from (values
--     ('columna reservas.monto_devuelto', '1',
--        (select count(*)::text from information_schema.columns
--         where table_schema = 'public' and table_name = 'reservas' and column_name = 'monto_devuelto')),
--     ('columna movimientos_caja.reserva_id', '1',
--        (select count(*)::text from information_schema.columns
--         where table_schema = 'public' and table_name = 'movimientos_caja' and column_name = 'reserva_id')),
--     ('constraints nuevas', '2',
--        (select count(*)::text from pg_constraint
--         where conname in ('reservas_devuelto_valido', 'movimientos_reserva_solo_ingreso_extra'))),
--     ('índice único de retención', '1',
--        (select count(*)::text from pg_indexes where indexname = 'movimientos_caja_una_retencion_por_reserva')),
--     ('triggers de guarda', '2',
--        (select count(*)::text from pg_trigger
--         where tgname in ('reservas_guarda', 'movimientos_caja_guarda_ligado') and not tgisinternal)),
--     ('anon no ejecuta cancelar_reserva', 'false',
--        has_function_privilege('anon', 'cancelar_reserva(uuid, numeric, numeric, smallint, date)', 'execute')::text),
--     ('anon no ejecuta corregir_reparto', 'false',
--        has_function_privilege('anon', 'corregir_reparto(uuid, numeric, numeric, smallint, date)', 'execute')::text),
--     ('anon no ejecuta reactivar_reserva', 'false',
--        has_function_privilege('anon', 'reactivar_reserva(uuid, smallint)', 'execute')::text),
--     ('authenticated ejecuta cancelar_reserva', 'true',
--        has_function_privilege('authenticated', 'cancelar_reserva(uuid, numeric, numeric, smallint, date)', 'execute')::text),
--     ('authenticated ejecuta corregir_reparto', 'true',
--        has_function_privilege('authenticated', 'corregir_reparto(uuid, numeric, numeric, smallint, date)', 'execute')::text),
--     ('authenticated ejecuta reactivar_reserva', 'true',
--        has_function_privilege('authenticated', 'reactivar_reserva(uuid, smallint)', 'execute')::text),
--     ('authenticated no borra reservas', 'false',
--        has_table_privilege('authenticated', 'public.reservas', 'delete')::text),
--     ('anon no borra reservas', 'false',
--        has_table_privilege('anon', 'public.reservas', 'delete')::text),
--     ('nada repartido todavía', '0',
--        (select count(*)::text from reservas where monto_devuelto is not null)),
--     ('ningún movimiento ligado todavía', '0',
--        (select count(*)::text from movimientos_caja where reserva_id is not null))
--   ) as t(chequeo, esperado, obtenido);
--
-- D2. Totales sin cambios: debe ser idéntica a A2.
--   select concepto, socio_id, tipo_movimiento_id, total, n
--   from saldos_historicos order by concepto, socio_id, tipo_movimiento_id;
--
-- D3. Reglas en acción, sin dejar datos. Copia desde «create» hasta el último «select» y
--     córrelo de una vez: devuelve UNA tabla y todas las filas deben tener ok = true.
--
--     Por qué no queda nada:
--      * Todo el trabajo va dentro de un bloque exterior que SIEMPRE termina en una excepción
--        propia (P0098): Postgres deshace todo lo que se insertó dentro, pase lo que pase.
--        Las filas del resultado sobreviven porque ya se entregaron con «return next».
--      * Si algo falla de forma inesperada, el mismo bloque lo atrapa, deshace todo y lo
--        muestra como una fila con ok = false.
--      * La última fila cuenta, ya fuera del bloque, los datos de prueba que quedaron (debe dar 0).
--      * La función vive en pg_temp: desaparece sola al cerrar la sesión.
--     Datos de prueba: un huésped propio («Prueba 009») y reservas solo en 2099, que no pueden
--     cruzarse con reservas reales. No usa ningún huésped ni reserva existente; solo los
--     catálogos (origen 1 y cuentas 1 y 2, que A1 comprueba).
--
--   create or replace function pg_temp.probar_009()
--   returns table(prueba text, esperado text, obtenido text, ok boolean)
--   language plpgsql as $f$
--   declare
--     v_h uuid; v_a uuid; v_mov uuid; v_d date; v_n int;
--   begin
--     begin  -- bloque exterior: siempre termina en P0098 y deshace todo
--       insert into huespedes (nombre_completo) values ('Prueba 009') returning id into v_h;
--
--       -- Casos que deben ACEPTARSE: cada uno compara el estado final con lo esperado.
--       for i in 1 .. 9 loop
--         begin
--           insert into reservas (huesped_id, fecha_checkin, fecha_checkout, origen_reserva_id,
--                                 estado_reserva_id, monto_total, monto_pagado)
--           values (v_h, make_date(2099, i, 10), make_date(2099, i, 13), 1, 2, 1500000,
--                   case when i = 1 then 0 else 1000000 end)
--           returning id into v_a;
--           case i
--             when 1 then
--               prueba := '1. cancelar con pagado 0';
--               esperado := 'estado 3 · devuelto 0.00 · ligados 0';
--               perform cancelar_reserva(v_a, 0, 0, null, null);
--             when 2 then
--               prueba := '2. cancelar con devolución parcial (600 + 400 = 1000)';
--               esperado := 'estado 3 · devuelto 600000.00 · ligados 1 · ingreso 400000.00 · nota con huésped';
--               perform cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--             when 3 then
--               prueba := '3. corregir reparto: subir lo retenido (400 → 700)';
--               esperado := 'estado 3 · devuelto 300000.00 · ligados 1 · ingreso 700000.00 · nota con huésped';
--               perform cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               perform corregir_reparto(v_a, 300000, 700000, 2::smallint, '2099-01-21');
--             when 4 then
--               prueba := '4. corregir reparto: bajar lo retenido (400 → 100)';
--               esperado := 'estado 3 · devuelto 900000.00 · ligados 1 · ingreso 100000.00 · nota con huésped';
--               perform cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               perform corregir_reparto(v_a, 900000, 100000, 1::smallint, '2099-01-20');
--             when 5 then
--               prueba := '5. corregir reparto: dejar lo retenido en 0 (borra el ingreso)';
--               esperado := 'estado 3 · devuelto 1000000.00 · ligados 0';
--               perform cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               perform corregir_reparto(v_a, 1000000, 0, null, null);
--             when 6 then
--               prueba := '6. corregir reparto: de 0 a 250 (crea el ingreso)';
--               esperado := 'estado 3 · devuelto 750000.00 · ligados 1 · ingreso 250000.00 · nota con huésped';
--               perform cancelar_reserva(v_a, 1000000, 0, null, null);
--               perform corregir_reparto(v_a, 750000, 250000, 1::smallint, '2099-01-20');
--             when 7 then
--               prueba := '7. corregir fecha, cuenta y nota del ingreso desde Caja';
--               esperado := 'estado 3 · devuelto 600000.00 · ligados 1 · ingreso 400000.00 · nota editada';
--               v_mov := cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               update movimientos_caja set fecha = '2099-01-21', metodo_pago_id = 2, nota = 'Nota editada'
--               where id = v_mov;
--             when 8 then
--               prueba := '8. reactivar: borra el ingreso y el pagado queda en lo retenido';
--               esperado := 'estado 2 · pagado 400000.00 · devuelto null · ligados 0';
--               perform cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               perform reactivar_reserva(v_a, 2::smallint);
--             when 9 then
--               prueba := '9. corregir fechas de una activa (su salida = entrada de otra)';
--               esperado := 'estado 2 · 2099-09-12 → 2099-09-15';
--               insert into reservas (huesped_id, fecha_checkin, fecha_checkout, origen_reserva_id,
--                                     estado_reserva_id, monto_total, monto_pagado)
--               values (v_h, '2099-09-15', '2099-09-18', 1, 2, 100000, 0);
--               update reservas set fecha_checkin = '2099-09-12', fecha_checkout = '2099-09-15' where id = v_a;
--           end case;
--
--           select case
--                    when i = 8 then format('estado %s · pagado %s · devuelto %s · ligados %s',
--                                           r.estado_reserva_id, r.monto_pagado,
--                                           coalesce(r.monto_devuelto::text, 'null'), count(m.id))
--                    when i = 9 then format('estado %s · %s → %s', r.estado_reserva_id,
--                                           to_char(r.fecha_checkin, 'YYYY-MM-DD'),
--                                           to_char(r.fecha_checkout, 'YYYY-MM-DD'))
--                    else format('estado %s · devuelto %s · ligados %s', r.estado_reserva_id,
--                                r.monto_devuelto, count(m.id))
--                         || coalesce(' · ingreso ' || max(m.monto)::text, '')
--                         || case when count(m.id) = 0 then ''
--                                 when bool_and(m.nota = 'Nota editada') then ' · nota editada'
--                                 when bool_and(m.nota like '%Prueba 009%') then ' · nota con huésped'
--                                 else ' · nota inesperada' end
--                  end
--             into obtenido
--           from reservas r left join movimientos_caja m on m.reserva_id = r.id
--           where r.id = v_a
--           group by r.id;
--           ok := obtenido = esperado;
--         exception when others then
--           obtenido := 'error: ' || sqlerrm; ok := false;
--         end;
--         return next;
--       end loop;
--
--       -- Casos que deben RECHAZARSE. Cada uno usa su propia semana de oct–dic de 2099.
--       for i in 10 .. 22 loop
--         v_d := date '2099-10-01' + (i - 10) * 6;
--         begin
--           insert into reservas (huesped_id, fecha_checkin, fecha_checkout, origen_reserva_id,
--                                 estado_reserva_id, monto_total, monto_pagado)
--           values (v_h, v_d, v_d + 3, 1, 2, 1500000, 1000000)
--           returning id into v_a;
--           case i
--             when 10 then
--               prueba := '10. cancelar con reparto que no suma lo pagado';
--               perform cancelar_reserva(v_a, 500000, 400000, 1::smallint, '2099-01-20');
--             when 11 then
--               prueba := '11. cancelar con retenido y sin cuenta';
--               perform cancelar_reserva(v_a, 600000, 400000, null, '2099-01-20');
--             when 12 then
--               prueba := '12. cancelar dos veces';
--               perform cancelar_reserva(v_a, 1000000, 0, null, null);
--               perform cancelar_reserva(v_a, 1000000, 0, null, null);
--             when 13 then
--               prueba := '13. cancelar con update directo';
--               update reservas set estado_reserva_id = 3 where id = v_a;
--             when 14 then
--               prueba := '14. crear una reserva ya cancelada';
--               insert into reservas (huesped_id, fecha_checkin, fecha_checkout, origen_reserva_id,
--                                     estado_reserva_id, monto_total, monto_pagado)
--               values (v_h, '2099-12-26', '2099-12-28', 1, 3, 100000, 0);
--             when 15 then
--               prueba := '15. borrar una reserva';
--               delete from reservas where id = v_a;
--             when 16 then
--               prueba := '16. cambiar desde Caja el monto del ingreso ligado';
--               v_mov := cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               update movimientos_caja set monto = 1 where id = v_mov;
--             when 17 then
--               prueba := '17. borrar desde Caja el ingreso ligado';
--               v_mov := cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               delete from movimientos_caja where id = v_mov;
--             when 18 then
--               prueba := '18. corregir fechas de una cancelada';
--               perform cancelar_reserva(v_a, 1000000, 0, null, null);
--               update reservas set fecha_checkout = v_d + 4 where id = v_a;
--             when 19 then
--               prueba := '19. reactivar con las fechas ya ocupadas';
--               perform cancelar_reserva(v_a, 1000000, 0, null, null);
--               insert into reservas (huesped_id, fecha_checkin, fecha_checkout, origen_reserva_id,
--                                     estado_reserva_id, monto_total, monto_pagado)
--               values (v_h, v_d + 1, v_d + 2, 1, 2, 100000, 0);
--               perform reactivar_reserva(v_a, 2::smallint);
--             when 20 then
--               prueba := '20. corregir reparto con suma incorrecta';
--               perform cancelar_reserva(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--               perform corregir_reparto(v_a, 600000, 500000, 1::smallint, '2099-01-20');
--             when 21 then
--               prueba := '21. corregir reparto de una reserva activa';
--               perform corregir_reparto(v_a, 600000, 400000, 1::smallint, '2099-01-20');
--             when 22 then
--               prueba := '22. corregir reparto subiendo lo retenido sin cuenta';
--               perform cancelar_reserva(v_a, 1000000, 0, null, null);
--               perform corregir_reparto(v_a, 600000, 400000, null, '2099-01-20');
--           end case;
--           raise exception using errcode = 'P0099', message = 'se aceptó';
--         exception
--           when sqlstate 'P0099' then esperado := 'rechazada'; obtenido := 'se aceptó'; ok := false;
--           when others then esperado := 'rechazada'; obtenido := left('rechazada: ' || sqlerrm, 160); ok := true;
--         end;
--         return next;
--       end loop;
--
--       raise exception using errcode = 'P0098', message = 'deshacer todo';
--     exception
--       when sqlstate 'P0098' then null;  -- final normal: todo lo insertado arriba se deshizo
--       when others then
--         prueba := 'error inesperado (se deshizo todo)'; esperado := '—';
--         obtenido := sqlerrm; ok := false; return next;
--     end;
--
--     -- Ya fuera del bloque: no debe quedar nada de prueba.
--     select (select count(*) from huespedes where nombre_completo = 'Prueba 009')
--          + (select count(*) from reservas where fecha_checkin >= '2099-01-01')
--          + (select count(*) from movimientos_caja where reserva_id is not null or fecha >= '2099-01-01')
--       into v_n;
--     prueba := '23. sin datos de prueba al terminar'; esperado := '0'; obtenido := v_n::text; ok := v_n = 0;
--     return next;
--   end $f$;
--
--   select * from pg_temp.probar_009();
-- =============================================================================
