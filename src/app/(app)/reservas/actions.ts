"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { formatoFecha, hoyColombia } from "@/lib/fechas";
import {
  ESTADO_CANCELADA,
  errorFechas,
  errorReparto,
  mensajeDeError,
  primerCruce,
  type Reparto,
} from "@/lib/cancelacion";
import { todasLasActivas, type Reserva } from "@/lib/reservas";
import { hay009 } from "@/lib/supabase/migracion-009";
import {
  errorCorreo,
  errorDocumento,
  errorHuespedes,
  errorNombre,
  errorTelefono,
} from "@/lib/validacion";

export type HuespedResumen = {
  id: string;
  nombre: string;
  documento: string;
  telefono: string | null;
  correo: string | null;
};

export type HuespedNuevo = {
  nombre: string;
  tipoDocumentoId: number | null;
  numeroDocumento: string;
  telefono: string;
  correo: string;
  generoId: number | null;
};

export type ReservaInput = {
  checkin: string;
  checkout: string;
  numeroHuespedes: number;
  huesped: { id: string } | { nuevo: HuespedNuevo };
  origenId: number;
  metodoId: number;
  estadoId: number;
  montoTotal: number;
  montoPagado: number;
  notas: string;
};

export type ResultadoReserva =
  | { ok: true }
  | {
      ok: false;
      tipo: "conflicto" | "validacion" | "documento" | "error";
      mensaje: string;
      huespedId?: string; // huésped ya creado, para reutilizarlo al reintentar
    };

const ESTADOS_AL_CREAR = [1, 2];
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

export async function buscarHuespedes(q: string): Promise<HuespedResumen[]> {
  const texto = q.trim();
  if (texto.length < 2) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("huespedes")
    .select("id, nombre_completo, numero_documento, telefono, correo, tipos_documento(nombre)")
    .ilike("nombre_completo", `%${texto.replace(/[%_]/g, "\\$&")}%`)
    .order("nombre_completo")
    .limit(8)
    .overrideTypes<
      {
        id: string;
        nombre_completo: string;
        numero_documento: string | null;
        telefono: string | null;
        correo: string | null;
        tipos_documento: { nombre: string } | null;
      }[],
      { merge: false }
    >();
  if (error) return [];
  return data.map((h) => ({
    id: h.id,
    nombre: h.nombre_completo,
    documento: h.numero_documento
      ? `${h.tipos_documento?.nombre ?? ""} ${h.numero_documento}`.trim()
      : "Sin documento",
    telefono: h.telefono,
    correo: h.correo,
  }));
}

function validar(i: ReservaInput): string | null {
  if (!RE_FECHA.test(i.checkin) || !RE_FECHA.test(i.checkout)) return "Fechas inválidas.";
  if (i.checkin < hoyColombia()) return "El check-in no puede ser una fecha pasada.";
  if (i.checkout <= i.checkin) return "El check-out debe ser posterior al check-in.";
  if (errorHuespedes(i.numeroHuespedes)) return errorHuespedes(i.numeroHuespedes);
  if (!ESTADOS_AL_CREAR.includes(i.estadoId)) return "Estado de reserva inválido.";
  if (!(i.montoTotal > 0)) return "El monto total debe ser mayor a 0.";
  if (i.montoPagado < 0 || i.montoPagado > i.montoTotal)
    return "El monto pagado no puede ser negativo ni superar el total.";
  if ("nuevo" in i.huesped) {
    const n = i.huesped.nuevo;
    const e =
      errorNombre(n.nombre) || errorTelefono(n.telefono) || errorCorreo(n.correo) || errorDocumento(n.numeroDocumento);
    if (e) return e;
    if (n.numeroDocumento.trim() && !n.tipoDocumentoId) return "Elige el tipo de documento.";
  }
  return null;
}

export async function crearReserva(input: ReservaInput): Promise<ResultadoReserva> {
  const invalido = validar(input);
  if (invalido) return { ok: false, tipo: "validacion", mensaje: invalido };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, tipo: "error", mensaje: "Tu sesión expiró. Vuelve a iniciar sesión." };

  let huespedId: string;
  if ("id" in input.huesped) {
    huespedId = input.huesped.id;
  } else {
    const n = input.huesped.nuevo;
    const tieneDoc = n.numeroDocumento.trim() !== "";
    const { data, error } = await supabase
      .from("huespedes")
      .insert({
        nombre_completo: n.nombre.trim(),
        tipo_documento_id: tieneDoc ? n.tipoDocumentoId : null,
        numero_documento: tieneDoc ? n.numeroDocumento.trim() : null,
        telefono: n.telefono.trim() || null,
        correo: n.correo.trim() || null,
        genero_id: n.generoId,
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505")
        return {
          ok: false,
          tipo: "documento",
          mensaje: "Ya existe un huésped con ese documento. Búscalo por nombre en lugar de crearlo.",
        };
      return { ok: false, tipo: "error", mensaje: "No se pudo crear el huésped. Intenta de nuevo." };
    }
    huespedId = data.id;
  }

  const { error } = await supabase.from("reservas").insert({
    huesped_id: huespedId,
    fecha_checkin: input.checkin,
    fecha_checkout: input.checkout,
    origen_reserva_id: input.origenId,
    metodo_pago_id: input.metodoId,
    estado_reserva_id: input.estadoId,
    monto_total: input.montoTotal,
    monto_pagado: input.montoPagado,
    numero_huespedes: input.numeroHuespedes,
    notas: input.notas.trim() || null,
  });

  if (error) {
    // 23P01 = exclusion_violation: otra reserva tomó esas fechas.
    if (error.code === "23P01")
      return {
        ok: false,
        tipo: "conflicto",
        mensaje: "Esas fechas ya no están disponibles. Elige otras fechas.",
        huespedId,
      };
    return { ok: false, tipo: "error", mensaje: "No se pudo guardar la reserva. Intenta de nuevo.", huespedId };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

export type EdicionInput = {
  huesped: { id: string } | { nuevo: HuespedNuevo };
  origenId: number;
  metodoId: number;
  estadoId: number; // 1 Pendiente, 2 Confirmada, 3 Cancelada
  numeroHuespedes: number;
  montoTotal: number;
  montoPagado: number;
  notas: string;
};

// Edita los datos de una reserva. Las fechas se corrigen con corregirFechas; cancelar y
// reactivar tienen sus propias acciones (registran qué pasó con lo pagado), así que aquí el
// estado solo cambia entre Pendiente y Confirmada.
export async function actualizarReserva(
  reservaId: string,
  input: EdicionInput,
): Promise<ResultadoReserva> {
  if (![1, 2, 3].includes(input.estadoId)) return { ok: false, tipo: "validacion", mensaje: "Estado de reserva inválido." };
  if (errorHuespedes(input.numeroHuespedes))
    return { ok: false, tipo: "validacion", mensaje: errorHuespedes(input.numeroHuespedes) };
  if (!(input.montoTotal > 0)) return { ok: false, tipo: "validacion", mensaje: "El monto total debe ser mayor a 0." };
  if (input.montoPagado < 0 || input.montoPagado > input.montoTotal)
    return { ok: false, tipo: "validacion", mensaje: "El monto pagado no puede ser negativo ni superar el total." };
  if ("nuevo" in input.huesped) {
    const n = input.huesped.nuevo;
    const e =
      errorNombre(n.nombre) || errorTelefono(n.telefono) || errorCorreo(n.correo) || errorDocumento(n.numeroDocumento);
    if (e) return { ok: false, tipo: "validacion", mensaje: e };
    if (n.numeroDocumento.trim() && !n.tipoDocumentoId)
      return { ok: false, tipo: "validacion", mensaje: "Elige el tipo de documento." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, tipo: "error", mensaje: "Tu sesión expiró. Vuelve a iniciar sesión." };

  const { data: actual, error: errActual } = await supabase
    .from("reservas")
    .select("estado_reserva_id, monto_total, monto_pagado")
    .eq("id", reservaId)
    .single();
  if (errActual || !actual) return { ok: false, tipo: "error", mensaje: "No se encontró la reserva. Recarga la página." };
  const estabaCancelada = actual.estado_reserva_id === ESTADO_CANCELADA;
  if (!estabaCancelada && input.estadoId === ESTADO_CANCELADA)
    return { ok: false, tipo: "validacion", mensaje: "Para cancelar usa «Cancelar reserva»: registra qué pasó con lo pagado." };
  if (estabaCancelada && input.estadoId !== ESTADO_CANCELADA)
    return { ok: false, tipo: "validacion", mensaje: "Para reactivar usa «Reactivar reserva»." };
  if (estabaCancelada && (input.montoTotal !== Number(actual.monto_total) || input.montoPagado !== Number(actual.monto_pagado)))
    return { ok: false, tipo: "validacion", mensaje: "Una reserva cancelada no cambia sus montos." };

  let huespedId: string;
  if ("id" in input.huesped) {
    huespedId = input.huesped.id;
  } else {
    const n = input.huesped.nuevo;
    const tieneDoc = n.numeroDocumento.trim() !== "";
    const { data, error } = await supabase
      .from("huespedes")
      .insert({
        nombre_completo: n.nombre.trim(),
        tipo_documento_id: tieneDoc ? n.tipoDocumentoId : null,
        numero_documento: tieneDoc ? n.numeroDocumento.trim() : null,
        telefono: n.telefono.trim() || null,
        correo: n.correo.trim() || null,
        genero_id: n.generoId,
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505")
        return { ok: false, tipo: "documento", mensaje: "Ya existe un huésped con ese documento. Búscalo por nombre en lugar de crearlo." };
      return { ok: false, tipo: "error", mensaje: "No se pudo crear el huésped. Intenta de nuevo." };
    }
    huespedId = data.id;
  }

  const { error } = await supabase
    .from("reservas")
    .update({
      huesped_id: huespedId,
      origen_reserva_id: input.origenId,
      metodo_pago_id: input.metodoId > 0 ? input.metodoId : null,
      estado_reserva_id: input.estadoId,
      numero_huespedes: input.numeroHuespedes,
      monto_total: input.montoTotal,
      monto_pagado: input.montoPagado,
      notas: input.notas.trim() || null,
    })
    .eq("id", reservaId);

  if (error)
    return {
      ok: false,
      tipo: "error",
      mensaje: mensajeDeError(error, "No se pudieron guardar los cambios. Intenta de nuevo."),
      huespedId,
    };

  revalidatePath("/", "layout");
  return { ok: true };
}

// Suma un abono al total pagado. No guarda historial: solo el acumulado.
export async function registrarAbono(reservaId: string, monto: number): Promise<ResultadoReserva> {
  if (!(monto > 0)) return { ok: false, tipo: "validacion", mensaje: "El abono debe ser mayor a 0." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, tipo: "error", mensaje: "Tu sesión expiró. Vuelve a iniciar sesión." };

  const { data, error } = await supabase
    .from("reservas")
    .select("monto_total, monto_pagado, estado_reserva_id")
    .eq("id", reservaId)
    .single();
  if (error || !data) return { ok: false, tipo: "error", mensaje: "No se encontró la reserva." };
  if (data.estado_reserva_id === 3)
    return { ok: false, tipo: "validacion", mensaje: "No se pueden registrar abonos en una reserva cancelada." };

  const total = Number(data.monto_total);
  const pagado = Number(data.monto_pagado);
  if (monto > total - pagado)
    return { ok: false, tipo: "validacion", mensaje: "El abono no puede superar el saldo pendiente." };

  // Solo actualiza si nadie cambió el pagado mientras tanto.
  const { data: fila, error: errUp } = await supabase
    .from("reservas")
    .update({ monto_pagado: pagado + monto })
    .eq("id", reservaId)
    .eq("monto_pagado", data.monto_pagado)
    .select("id");
  if (errUp) return { ok: false, tipo: "error", mensaje: "No se pudo registrar el abono. Intenta de nuevo." };
  if (!fila || fila.length === 0)
    return { ok: false, tipo: "error", mensaje: "La reserva cambió mientras registrabas el abono. Ábrela de nuevo e inténtalo otra vez." };

  revalidatePath("/", "layout");
  return { ok: true };
}

/* ---------------- Corregir fechas, cancelar, corregir reparto y reactivar ---------------- */

export type ResultadoAccion = { ok: true } | { ok: false; mensaje: string };

const SIN_SESION: ResultadoAccion = { ok: false, mensaje: "Tu sesión expiró. Vuelve a iniciar sesión." };
const SIN_009: ResultadoAccion = {
  ok: false,
  mensaje: "Esta acción necesita la migración 009 en la base de datos. Todavía no está aplicada.",
};

async function sesion() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? supabase : null;
}

// Reservas activas que ocupan el calendario, sin la que se corrige (sus noches quedan libres).
export async function ocupacionSin(reservaId: string): Promise<Reserva[]> {
  const supabase = await sesion();
  if (!supabase) return [];
  return (await todasLasActivas()).filter((r) => r.id !== reservaId);
}

// Cambia solo las fechas de una reserva activa: huésped, montos, pagos y origen se conservan.
export async function corregirFechas(reservaId: string, checkin: string, checkout: string): Promise<ResultadoAccion> {
  const invalido = errorFechas(checkin, checkout);
  if (invalido) return { ok: false, mensaje: invalido };
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;

  const { data: r, error } = await supabase.from("reservas").select("estado_reserva_id").eq("id", reservaId).single();
  if (error || !r) return { ok: false, mensaje: "No se encontró la reserva. Recarga la página." };
  if (r.estado_reserva_id === ESTADO_CANCELADA)
    return { ok: false, mensaje: "Una reserva cancelada no permite corregir fechas." };

  // Con qué reserva se cruza, para decirlo por nombre. La base vuelve a comprobarlo al guardar.
  const { data: cruces, error: errCruce } = await supabase
    .from("reservas")
    .select("id, fecha_checkin, fecha_checkout, huespedes(nombre_completo)")
    .neq("estado_reserva_id", ESTADO_CANCELADA)
    .neq("id", reservaId)
    .lt("fecha_checkin", checkout)
    .gt("fecha_checkout", checkin)
    .order("fecha_checkin")
    .limit(1)
    .overrideTypes<{ id: string; fecha_checkin: string; fecha_checkout: string; huespedes: { nombre_completo: string } }[], { merge: false }>();
  if (errCruce) return { ok: false, mensaje: "No se pudo revisar la disponibilidad. Intenta de nuevo." };
  const c = primerCruce(
    cruces.map((x) => ({ id: x.id, checkin: x.fecha_checkin, checkout: x.fecha_checkout, nombre: x.huespedes.nombre_completo })),
    reservaId,
    checkin,
    checkout,
  );
  if (c)
    return {
      ok: false,
      mensaje: `No se guardó: se cruza con la reserva de ${c.nombre} (${formatoFecha(c.checkin)} → ${formatoFecha(c.checkout)}). Elige otras fechas.`,
    };

  const { data: fila, error: errUp } = await supabase
    .from("reservas")
    .update({ fecha_checkin: checkin, fecha_checkout: checkout })
    .eq("id", reservaId)
    .neq("estado_reserva_id", ESTADO_CANCELADA)
    .select("id");
  if (errUp)
    return {
      ok: false,
      mensaje: mensajeDeError(
        errUp,
        "No se pudieron guardar las fechas. Intenta de nuevo.",
        "No se guardó: otra reserva ocupa esas fechas (la base de datos lo impidió). Recarga y elige otras.",
      ),
    };
  if (!fila || fila.length === 0) return { ok: false, mensaje: "La reserva cambió mientras corregías. Ábrela de nuevo." };

  revalidatePath("/", "layout");
  return { ok: true };
}

function repartoValido(r: Reparto): Reparto {
  return {
    devuelto: r.devuelto,
    retenido: r.retenido,
    cuentaId: r.retenido > 0 ? r.cuentaId : null,
    fecha: r.retenido > 0 ? r.fecha : null,
  };
}

async function pagadoDe(supabase: NonNullable<Awaited<ReturnType<typeof sesion>>>, reservaId: string) {
  const { data } = await supabase.from("reservas").select("monto_pagado, estado_reserva_id").eq("id", reservaId).single();
  return data ? { pagado: Number(data.monto_pagado), estado: data.estado_reserva_id as number } : null;
}

// Cancela y registra qué pasó con lo pagado, en una sola transacción (función cancelar_reserva).
export async function cancelarReserva(reservaId: string, reparto: Reparto): Promise<ResultadoAccion> {
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;
  if (!(await hay009(supabase))) return SIN_009;
  const actual = await pagadoDe(supabase, reservaId);
  if (!actual) return { ok: false, mensaje: "No se encontró la reserva. Recarga la página." };
  const r = repartoValido(reparto);
  const invalido = errorReparto(actual.pagado, r);
  if (invalido) return { ok: false, mensaje: invalido };

  const { error } = await supabase.rpc("cancelar_reserva", {
    p_reserva: reservaId,
    p_devuelto: r.devuelto,
    p_retenido: r.retenido,
    p_cuenta: r.cuentaId,
    p_fecha: r.fecha,
  });
  if (error) return { ok: false, mensaje: mensajeDeError(error, "No se pudo cancelar la reserva. Intenta de nuevo.") };
  revalidatePath("/", "layout");
  return { ok: true };
}

// Corrige un reparto mal escrito sin reactivar (función corregir_reparto). Conserva el pagado.
export async function corregirReparto(reservaId: string, reparto: Reparto): Promise<ResultadoAccion> {
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;
  if (!(await hay009(supabase))) return SIN_009;
  const actual = await pagadoDe(supabase, reservaId);
  if (!actual) return { ok: false, mensaje: "No se encontró la reserva. Recarga la página." };
  const r = repartoValido(reparto);
  const invalido = errorReparto(actual.pagado, r);
  if (invalido) return { ok: false, mensaje: invalido };

  const { error } = await supabase.rpc("corregir_reparto", {
    p_reserva: reservaId,
    p_devuelto: r.devuelto,
    p_retenido: r.retenido,
    p_cuenta: r.cuentaId,
    p_fecha: r.fecha,
  });
  if (error) return { ok: false, mensaje: mensajeDeError(error, "No se pudo corregir el reparto. Intenta de nuevo.") };
  revalidatePath("/", "layout");
  return { ok: true };
}

// Reactiva: borra el ingreso ligado y deja el pagado en lo que se quedó la casa (reactivar_reserva).
export async function reactivarReserva(reservaId: string, estadoId: number): Promise<ResultadoAccion> {
  if (estadoId !== 1 && estadoId !== 2) return { ok: false, mensaje: "Elige si queda pendiente o confirmada." };
  const supabase = await sesion();
  if (!supabase) return SIN_SESION;
  if (!(await hay009(supabase))) return SIN_009;

  const { error } = await supabase.rpc("reactivar_reserva", { p_reserva: reservaId, p_estado: estadoId });
  if (error)
    return {
      ok: false,
      mensaje: mensajeDeError(
        error,
        "No se pudo reactivar la reserva. Intenta de nuevo.",
        "No se puede reactivar: otra reserva ocupa esas fechas. No cambió nada.",
      ),
    };
  revalidatePath("/", "layout");
  return { ok: true };
}

// El «Ingreso extra» ligado a una reserva cancelada (lo que se quedó la casa), o null.
export async function retencionDe(reservaId: string): Promise<{ monto: number; cuentaId: number; fecha: string } | null> {
  const supabase = await sesion();
  if (!supabase || !(await hay009(supabase))) return null;
  const { data } = await supabase
    .from("movimientos_caja")
    .select("monto, metodo_pago_id, fecha")
    .eq("reserva_id", reservaId)
    .maybeSingle();
  return data ? { monto: Number(data.monto), cuentaId: data.metodo_pago_id, fecha: data.fecha } : null;
}
