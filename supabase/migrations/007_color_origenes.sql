-- 007_color_origenes.sql
-- Color (hex #RRGGBB) de cada origen de reserva: barras del calendario y
-- «Ingresos por origen» en Reportes. Null = gris por defecto en la app.
--
-- Correr a mano en el SQL Editor de Supabase (una sola transacción),
-- ANTES del deploy del código que lee la columna.

begin;

alter table origenes_reserva
  add column color text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$');

update origenes_reserva set color = '#2563c9' where id = 1; -- Booking
update origenes_reserva set color = '#e0525a' where id = 2; -- Airbnb
update origenes_reserva set color = '#2e9e6b' where id = 3; -- Directo
-- id 4 (Otro) queda en null: usa el gris por defecto.

commit;

-- VERIFICACIÓN:
-- select id, nombre, color from origenes_reserva order by id;
