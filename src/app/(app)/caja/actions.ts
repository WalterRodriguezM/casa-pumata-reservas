"use server";

import { revalidatePath } from "next/cache";
import { MOV, movConSocio } from "@/lib/cuadre";
import { mensajeDeError } from "@/lib/cancelacion";
import { createClient } from "@/lib/supabase/server";

export type ResultadoMovimiento = { ok: true } | { ok: false; mensaje: string };

export type MovimientoInput = {
  fecha: string;
  tipoId: number;
  socioId: number | null; // obligatorio en devolución y aporte; null en los demás
  cuentaId: number; // obligatoria: de qué cuenta salió o a qué cuenta entró
  monto: number;
  nota: string;
};

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS: number[] = Object.values(MOV);

function validar(m: Partial<MovimientoInput>): string | null {
  if (m.fecha !== undefined && !RE_FECHA.test(m.fecha)) return "Elige la fecha del movimiento.";
  if (m.tipoId !== undefined && !TIPOS.includes(m.tipoId)) return "Elige el tipo de movimiento.";
  if (m.socioId !== undefined && m.socioId !== null && !Number.isInteger(m.socioId)) return "Elige un socio.";
  if (m.cuentaId !== undefined && !(Number.isInteger(m.cuentaId) && m.cuentaId > 0)) return "Elige la cuenta.";
  if (m.monto !== undefined && !(m.monto > 0 && m.monto < 1e10)) return "El monto debe ser mayor a 0.";
  if (m.nota !== undefined && m.nota.length > 200) return "La nota admite hasta 200 caracteres.";
  return null;
}

async function sesion() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? supabase : null;
}

const SIN_SESION: ResultadoMovimiento = { ok: false, mensaje: "Tu sesión expiró. Vuelve a iniciar sesión." };

export async function crearMovimiento(m: MovimientoInput): Promise<ResultadoMovimiento> {
  const invalido = validar(m);
  if (invalido) return { ok: false, mensaje: invalido };
  const conSocio = movConSocio(m.tipoId);
  if (conSocio && m.socioId === null) return { ok: false, mensaje: "Elige el socio." };
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;

  const { error } = await supabase.from("movimientos_caja").insert({
    fecha: m.fecha,
    tipo_movimiento_id: m.tipoId,
    socio_id: conSocio ? m.socioId : null,
    metodo_pago_id: m.cuentaId,
    monto: m.monto,
    nota: m.nota.trim() || null,
  });
  if (error) return { ok: false, mensaje: "No se pudo guardar el movimiento. Intenta de nuevo." };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function actualizarMovimiento(id: string, cambio: Partial<MovimientoInput>): Promise<ResultadoMovimiento> {
  const invalido = validar(cambio);
  if (invalido) return { ok: false, mensaje: invalido };
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;

  const fila: Record<string, string | number | null> = {};
  if (cambio.fecha !== undefined) fila.fecha = cambio.fecha;
  if (cambio.monto !== undefined) fila.monto = cambio.monto;
  if (cambio.cuentaId !== undefined) fila.metodo_pago_id = cambio.cuentaId;
  if (cambio.nota !== undefined) fila.nota = cambio.nota.trim() || null;

  if (cambio.tipoId !== undefined || cambio.socioId !== undefined) {
    const { data: actual, error } = await supabase.from("movimientos_caja").select("tipo_movimiento_id, socio_id").eq("id", id).single();
    if (error) return { ok: false, mensaje: "No se encontró el movimiento. Recarga la página." };
    const tipoId = cambio.tipoId ?? actual.tipo_movimiento_id;
    const socioId = cambio.socioId !== undefined ? cambio.socioId : actual.socio_id;
    if (movConSocio(tipoId)) {
      if (socioId === null) return { ok: false, mensaje: "Este tipo necesita un socio." };
      fila.socio_id = socioId;
    } else {
      if (cambio.socioId !== undefined && cambio.socioId !== null) return { ok: false, mensaje: "Este tipo no lleva socio." };
      fila.socio_id = null; // al cambiar a un tipo sin socio, el socio se borra
    }
    fila.tipo_movimiento_id = tipoId;
  }
  if (Object.keys(fila).length === 0) return { ok: true };

  const { error } = await supabase.from("movimientos_caja").update(fila).eq("id", id);
  // P0001: regla del ingreso ligado a una reserva cancelada (migración 009), con su mensaje.
  if (error) return { ok: false, mensaje: mensajeDeError(error, "No se pudo guardar el cambio. Intenta de nuevo.") };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function eliminarMovimiento(id: string): Promise<ResultadoMovimiento> {
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;
  const { error } = await supabase.from("movimientos_caja").delete().eq("id", id);
  if (error) return { ok: false, mensaje: mensajeDeError(error, "No se pudo eliminar el movimiento. Intenta de nuevo.") };
  revalidatePath("/", "layout");
  return { ok: true };
}
