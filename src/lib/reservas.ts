import { createClient } from "@/lib/supabase/server";
import { sumarDias, type RangoFechas } from "@/lib/fechas";
import { colorOrigen } from "@/lib/catalogos";
import { hay009 } from "@/lib/supabase/migracion-009";
import { todasLasFilas } from "@/lib/supabase/paginar";

export type Reserva = {
  id: string;
  huespedId: string;
  origenId: number;
  metodoId: number;
  estadoId: number;
  checkin: string;
  checkout: string;
  numeroHuespedes: number;
  estado: string;
  origen: string;
  origenColor: string; // hex; gris por defecto si el origen no tiene color
  metodoPago: string;
  montoTotal: number;
  montoPagado: number;
  // Solo en canceladas con reparto registrado (migración 009): cuánto se devolvió al huésped.
  // null = activa, o cancelada sin reparto registrado.
  montoDevuelto: number | null;
  notas: string | null;
  huesped: {
    nombre: string;
    documento: string;
    telefono: string | null;
    correo: string | null;
  };
};

type Fila = {
  id: string;
  huesped_id: string;
  origen_reserva_id: number;
  metodo_pago_id: number | null;
  estado_reserva_id: number;
  fecha_checkin: string;
  fecha_checkout: string;
  numero_huespedes: number;
  monto_total: number | string;
  monto_pagado: number | string;
  monto_devuelto?: number | string | null;
  notas: string | null;
  huespedes: {
    nombre_completo: string;
    numero_documento: string | null;
    telefono: string | null;
    correo: string | null;
    tipos_documento: { nombre: string } | null;
  };
  origenes_reserva: { nombre: string; color: string | null };
  metodos_pago: { nombre: string } | null;
  estados_reserva: { nombre: string };
};

const CANCELADA = 3;

const SELECT_BASE = `id, huesped_id, origen_reserva_id, metodo_pago_id, estado_reserva_id, fecha_checkin, fecha_checkout, numero_huespedes, monto_total, monto_pagado, notas,
       huespedes(nombre_completo, numero_documento, telefono, correo, tipos_documento(nombre)),
       origenes_reserva(nombre, color), metodos_pago(nombre), estados_reserva(nombre)`;

type Cliente = Awaited<ReturnType<typeof createClient>>;
const columnas = async (supabase: Cliente) =>
  (await hay009(supabase)) ? SELECT_BASE.replace("monto_pagado,", "monto_pagado, monto_devuelto,") : SELECT_BASE;

function mapear(f: Fila): Reserva {
  return {
    id: f.id,
    huespedId: f.huesped_id,
    origenId: f.origen_reserva_id,
    metodoId: f.metodo_pago_id ?? 0, // 0 = sin definir
    estadoId: f.estado_reserva_id,
    checkin: f.fecha_checkin,
    checkout: f.fecha_checkout,
    numeroHuespedes: f.numero_huespedes,
    estado: f.estados_reserva.nombre,
    origen: f.origenes_reserva.nombre,
    origenColor: colorOrigen(f.origenes_reserva.color),
    metodoPago: f.metodos_pago?.nombre ?? "Sin definir",
    montoTotal: Number(f.monto_total),
    montoPagado: Number(f.monto_pagado),
    montoDevuelto: f.monto_devuelto == null ? null : Number(f.monto_devuelto),
    notas: f.notas,
    huesped: {
      nombre: f.huespedes.nombre_completo,
      documento: f.huespedes.numero_documento
        ? `${f.huespedes.tipos_documento?.nombre ?? ""} ${f.huespedes.numero_documento}`.trim()
        : "Sin documento",
      telefono: f.huespedes.telefono,
      correo: f.huespedes.correo,
    },
  };
}

// Reservas no canceladas desde un año atrás (para el calendario y el Home).
export async function reservasActivas(hoy: string): Promise<Reserva[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservas")
    .select(await columnas(supabase))
    .neq("estado_reserva_id", CANCELADA)
    .gte("fecha_checkout", sumarDias(hoy, -365))
    .order("fecha_checkin")
    .overrideTypes<Fila[], { merge: false }>();

  if (error) throw new Error("No se pudieron cargar las reservas: " + error.message);
  return data.map(mapear);
}

export const POR_PAGINA = 20;

export type FiltrosReservas = {
  q: string;
  rangos: RangoFechas[] | null; // check-in dentro de alguno; null = sin filtro de fecha
  origenId: number | null;
  estadoId: number | null;
  pagina: number;
};

// Listado paginado con filtros, incluye canceladas. Más recientes primero.
export async function listarReservas(f: FiltrosReservas) {
  const supabase = await createClient();
  const desde = (f.pagina - 1) * POR_PAGINA;
  const SELECT = await columnas(supabase);
  let query = supabase
    .from("reservas")
    .select(f.q ? SELECT.replace("huespedes(", "huespedes!inner(") : SELECT, { count: "exact" })
    .order("fecha_checkin", { ascending: false })
    .order("created_at", { ascending: false })
    .range(desde, desde + POR_PAGINA - 1);

  if (f.q) query = query.ilike("huespedes.nombre_completo", `%${f.q.replace(/[%_\\]/g, "\\$&")}%`);
  if (f.rangos?.length) {
    query = query.or(f.rangos.map((r) => `and(fecha_checkin.gte.${r.desde},fecha_checkin.lte.${r.hasta})`).join(","));
  }
  if (f.origenId) query = query.eq("origen_reserva_id", f.origenId);
  if (f.estadoId) query = query.eq("estado_reserva_id", f.estadoId);

  const { data, error, count } = await query.overrideTypes<Fila[], { merge: false }>();
  if (error) throw new Error("No se pudieron cargar las reservas: " + error.message);
  const total = count ?? 0;
  return { filas: data.map(mapear), total, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)) };
}

// Año del check-in más antiguo, para el filtro de año del listado.
export async function anioMasAntiguoReservas(): Promise<number | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("reservas").select("fecha_checkin").order("fecha_checkin").limit(1);
  return data?.[0] ? Number(data[0].fecha_checkin.slice(0, 4)) : null;
}

// Una reserva por id (para abrirla desde otra pantalla, p. ej. desde Caja). null si no existe.
export async function reservaPorId(id: string): Promise<Reserva | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservas")
    .select(await columnas(supabase))
    .eq("id", id)
    .maybeSingle()
    .overrideTypes<Fila, { merge: false }>();
  if (error || !data) return null;
  return mapear(data);
}

// Todas las reservas no canceladas, sin límite de fechas (para corregir fechas hacia el pasado).
export async function todasLasActivas(): Promise<Reserva[]> {
  const supabase = await createClient();
  const SELECT = await columnas(supabase);
  const filas = await todasLasFilas<Fila>(({ desde, hasta, contar }) =>
    supabase
      .from("reservas")
      .select(SELECT, contar ? { count: "exact" } : undefined)
      .neq("estado_reserva_id", CANCELADA)
      .order("id")
      .range(desde, hasta)
      .overrideTypes<Fila[], { merge: false }>(),
  );
  return filas.map(mapear);
}
