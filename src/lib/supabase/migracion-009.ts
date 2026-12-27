import type { createClient } from "@/lib/supabase/server";

type Cliente = Awaited<ReturnType<typeof createClient>>;

// ¿La base ya tiene la migración 009 (reservas.monto_devuelto, movimientos_caja.reserva_id)?
// Permite abrir la app contra una base sin la 009 (por ejemplo, en local antes de correrla):
// sin ella se leen las columnas de siempre y las acciones nuevas responden con un error claro.
// Una vez detectada, queda en memoria. Se puede quitar cuando la 009 esté en todas las bases.
let confirmada = false;

export async function hay009(supabase: Cliente): Promise<boolean> {
  if (confirmada) return true;
  const { error } = await supabase.from("reservas").select("monto_devuelto").limit(1);
  confirmada = !error;
  return confirmada;
}
