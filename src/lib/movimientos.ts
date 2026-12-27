import { createClient } from "@/lib/supabase/server";
import { todasLasFilas } from "@/lib/supabase/paginar";
import { hay009 } from "@/lib/supabase/migracion-009";
import { MOV, movEntra } from "@/lib/cuadre";
import type { Item } from "@/lib/catalogos";
import type { RangoFechas } from "@/lib/fechas";

export type Movimiento = {
  id: string;
  fecha: string;
  tipoId: number;
  tipo: string;
  socioId: number | null;
  socio: string | null;
  cuentaId: number;
  cuenta: string;
  monto: number;
  nota: string | null;
  // Reserva cancelada a la que está ligado (ingreso de una cancelación, migración 009). Su monto
  // y tipo solo cambian con «Corregir reparto» en la reserva, y no se borra desde Caja.
  reservaId: string | null;
};

type Fila = {
  id: string;
  fecha: string;
  tipo_movimiento_id: number;
  socio_id: number | null;
  metodo_pago_id: number;
  monto: number | string;
  nota: string | null;
  reserva_id?: string | null;
  tipos_movimiento_caja: { nombre: string };
  metodos_pago: { nombre: string };
  socios: { nombre: string } | null;
};

export const MOVIMIENTOS_POR_PAGINA = 20;

const SELECT =
  "id, fecha, tipo_movimiento_id, socio_id, metodo_pago_id, monto, nota, tipos_movimiento_caja(nombre), metodos_pago(nombre), socios(nombre)";

export type FiltrosMovimientos = {
  rangos: RangoFechas[] | null; // null = sin filtro de fecha
  tipoId: number | null;
  cuentaId: number | null;
  pagina: number;
};

type Cliente = Awaited<ReturnType<typeof createClient>>;

function filtrada(supabase: Cliente, f: FiltrosMovimientos, columnas: string, contar: boolean) {
  let q = supabase.from("movimientos_caja").select(columnas, contar ? { count: "exact" } : undefined);
  if (f.rangos?.length === 1) {
    const [r] = f.rangos;
    q = q.gte("fecha", r.desde).lte("fecha", r.hasta);
  } else if (f.rangos && f.rangos.length > 1) {
    q = q.or(f.rangos.map((r) => `and(fecha.gte.${r.desde},fecha.lte.${r.hasta})`).join(","));
  }
  if (f.tipoId) q = q.eq("tipo_movimiento_id", f.tipoId);
  if (f.cuentaId) q = q.eq("metodo_pago_id", f.cuentaId);
  return q;
}

// Listado paginado (más recientes primero) más totales de entradas, salidas e ingresos extra del filtro.
export async function listarMovimientos(f: FiltrosMovimientos) {
  const supabase = await createClient();
  const desde = (f.pagina - 1) * MOVIMIENTOS_POR_PAGINA;
  type Monto = { monto: number | string; tipo_movimiento_id: number };

  const [lista, montos] = await Promise.all([
    filtrada(supabase, f, (await hay009(supabase)) ? SELECT + ", reserva_id" : SELECT, true)
      .order("fecha", { ascending: false })
      .order("created_at", { ascending: false })
      .range(desde, desde + MOVIMIENTOS_POR_PAGINA - 1)
      .overrideTypes<Fila[], { merge: false }>(),
    todasLasFilas<Monto>(({ desde: a, hasta: b, contar }) =>
      filtrada(supabase, f, "monto, tipo_movimiento_id", contar).order("id").range(a, b).overrideTypes<Monto[], { merge: false }>(),
    ),
  ]);
  if (lista.error) throw new Error("No se pudieron cargar los movimientos: " + lista.error.message);

  let entradas = 0;
  let salidas = 0;
  let extras = 0;
  for (const x of montos) {
    const v = Number(x.monto);
    if (movEntra(x.tipo_movimiento_id)) entradas += v;
    else salidas += v;
    if (x.tipo_movimiento_id === MOV.INGRESO_EXTRA) extras += v;
  }
  const total = lista.count ?? 0;
  return {
    filas: lista.data.map<Movimiento>((m) => ({
      id: m.id,
      fecha: m.fecha,
      tipoId: m.tipo_movimiento_id,
      tipo: m.tipos_movimiento_caja.nombre,
      socioId: m.socio_id,
      socio: m.socios?.nombre ?? null,
      cuentaId: m.metodo_pago_id,
      cuenta: m.metodos_pago.nombre,
      monto: Number(m.monto),
      nota: m.nota,
      reservaId: m.reserva_id ?? null,
    })),
    total,
    entradas,
    salidas,
    extras,
    paginas: Math.max(1, Math.ceil(total / MOVIMIENTOS_POR_PAGINA)),
  };
}

// Préstamo pendiente de Ana a hoy (préstamos − abonos de todas las fechas), desde la vista.
export async function prestamoPendienteAna(): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("saldos_historicos")
    .select("tipo_movimiento_id, total")
    .eq("concepto", "movimiento")
    .in("tipo_movimiento_id", [MOV.PRESTAMO_ANA, MOV.ABONO_ANA]);
  if (error) throw new Error("No se pudo cargar el préstamo de Ana: " + error.message);
  return data.reduce((a, x) => a + (x.tipo_movimiento_id === MOV.PRESTAMO_ANA ? 1 : -1) * Number(x.total), 0);
}

// Ingresos extra con fecha en el mes (Home).
export async function sumaIngresosExtraMes(mes: string): Promise<number> {
  const supabase = await createClient();
  const [y, m] = mes.split("-").map(Number);
  const ultimo = new Date(y, m, 0).getDate();
  const filas = await todasLasFilas<{ monto: number | string }>(({ desde, hasta, contar }) =>
    supabase
      .from("movimientos_caja")
      .select("monto", contar ? { count: "exact" } : undefined)
      .eq("tipo_movimiento_id", MOV.INGRESO_EXTRA)
      .gte("fecha", `${mes}-01`)
      .lte("fecha", `${mes}-${String(ultimo).padStart(2, "0")}`)
      .order("id")
      .range(desde, hasta),
  ).catch((e) => Promise.reject(new Error("No se pudieron cargar los ingresos extra: " + e.message)));
  return filas.reduce((a, x) => a + Number(x.monto), 0);
}

export async function catalogosMovimientos() {
  const supabase = await createClient();
  const [tipos, cuentas, socios] = await Promise.all([
    supabase.from("tipos_movimiento_caja").select("id, nombre").order("id"),
    supabase.from("metodos_pago").select("id, nombre").order("id"),
    supabase.from("socios").select("id, nombre").order("id"),
  ]);
  if (tipos.error) throw new Error("No se pudieron cargar los tipos de movimiento: " + tipos.error.message);
  if (cuentas.error) throw new Error("No se pudieron cargar las cuentas: " + cuentas.error.message);
  if (socios.error) throw new Error("No se pudieron cargar los socios: " + socios.error.message);
  return { tipos: tipos.data as Item[], cuentas: cuentas.data as Item[], socios: socios.data as Item[] };
}

// Año del movimiento más antiguo, para el selector de año.
export async function anioMasAntiguoMovimientos(): Promise<number | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("movimientos_caja").select("fecha").order("fecha").limit(1);
  return data?.[0] ? Number(data[0].fecha.slice(0, 4)) : null;
}
