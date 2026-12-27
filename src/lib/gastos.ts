import { createClient } from "@/lib/supabase/server";
import { todasLasFilas } from "@/lib/supabase/paginar";
import type { RangoFechas } from "@/lib/fechas";

export const CATEGORIA_PERSONAL = 12; // ver migración 006
export const CATEGORIA_CASA_POR_DEFECTO = 9; // «Pagos generales»

export type TipoGasto = "casa" | "personal";

export type Gasto = {
  id: string;
  fecha: string;
  tipo: TipoGasto;
  socioId: number | null; // null en personal = «Por confirmar»
  socio: string | null;
  pagadoPorId: number | null; // solo casa: socio que lo pagó de su bolsillo; null = caja de la casa
  pagadoPor: string | null;
  categoriaId: number;
  categoria: string;
  cuentaId: number;
  cuenta: string;
  monto: number;
  descripcion: string | null;
};

type Fila = {
  id: string;
  fecha: string;
  tipo: TipoGasto;
  socio_id: number | null;
  pagado_por_socio_id: number | null;
  categoria_gasto_id: number;
  metodo_pago_id: number;
  monto: number | string;
  descripcion: string | null;
  categorias_gasto: { nombre: string };
  metodos_pago: { nombre: string };
  socios: { nombre: string } | null;
  pagador: { nombre: string } | null;
};

export const GASTOS_POR_PAGINA = 20;

const SELECT =
  "id, fecha, tipo, socio_id, pagado_por_socio_id, categoria_gasto_id, metodo_pago_id, monto, descripcion, categorias_gasto(nombre), metodos_pago(nombre), socios!socio_id(nombre), pagador:socios!pagado_por_socio_id(nombre)";

export type FiltrosGastos = {
  rangos: RangoFechas[] | null; // fechas inclusivas YYYY-MM-DD; null = sin filtro de fecha
  tipo: TipoGasto | null;
  socio: number | "pendiente" | null;
  pagadoPor: number | "caja" | null; // solo gastos de la casa
  categoriaIds: number[]; // vacío = todas
  cuentaId: number | null;
  pagina: number;
};

type Cliente = Awaited<ReturnType<typeof createClient>>;

// Consulta de gastos con los filtros aplicados (la usan el listado y las sumas).
function filtrada(supabase: Cliente, f: FiltrosGastos, columnas: string, contar: boolean) {
  let q = supabase.from("gastos").select(columnas, contar ? { count: "exact" } : undefined);
  if (f.rangos?.length === 1) {
    const [r] = f.rangos;
    q = q.gte("fecha", r.desde).lte("fecha", r.hasta);
  } else if (f.rangos && f.rangos.length > 1) {
    q = q.or(f.rangos.map((r) => `and(fecha.gte.${r.desde},fecha.lte.${r.hasta})`).join(","));
  }
  if (f.tipo) q = q.eq("tipo", f.tipo);
  if (f.socio === "pendiente") q = q.eq("tipo", "personal").is("socio_id", null);
  else if (f.socio) q = q.eq("socio_id", f.socio);
  // «Pagado por» solo aplica a gastos de la casa: caja = sin socio que lo haya pagado.
  if (f.pagadoPor === "caja") q = q.eq("tipo", "casa").is("pagado_por_socio_id", null);
  else if (f.pagadoPor) q = q.eq("pagado_por_socio_id", f.pagadoPor);
  if (f.categoriaIds.length) q = q.in("categoria_gasto_id", f.categoriaIds);
  if (f.cuentaId) q = q.eq("metodo_pago_id", f.cuentaId);
  return q;
}

// Listado paginado (más recientes primero) más totales del filtro completo.
export async function listarGastos(f: FiltrosGastos) {
  const supabase = await createClient();
  const desde = (f.pagina - 1) * GASTOS_POR_PAGINA;

  const [lista, montos] = await Promise.all([
    filtrada(supabase, f, SELECT, true)
      .order("fecha", { ascending: false })
      .order("created_at", { ascending: false })
      .range(desde, desde + GASTOS_POR_PAGINA - 1)
      .overrideTypes<Fila[], { merge: false }>(),
    todasLasFilas<{ monto: number | string; tipo: TipoGasto }>(({ desde: a, hasta: b, contar }) =>
      filtrada(supabase, f, "monto, tipo", contar).order("id").range(a, b).overrideTypes<{ monto: number | string; tipo: TipoGasto }[], { merge: false }>(),
    ),
  ]);

  if (lista.error) throw new Error("No se pudieron cargar los gastos: " + lista.error.message);
  const total = lista.count ?? 0;
  let casa = 0;
  let personal = 0;
  for (const g of montos) {
    if (g.tipo === "casa") casa += Number(g.monto);
    else personal += Number(g.monto);
  }
  return {
    filas: lista.data.map<Gasto>((g) => ({
      id: g.id,
      fecha: g.fecha,
      tipo: g.tipo,
      socioId: g.socio_id,
      socio: g.socios?.nombre ?? null,
      pagadoPorId: g.pagado_por_socio_id,
      pagadoPor: g.pagador?.nombre ?? null,
      categoriaId: g.categoria_gasto_id,
      categoria: g.categorias_gasto.nombre,
      cuentaId: g.metodo_pago_id,
      cuenta: g.metodos_pago.nombre,
      monto: Number(g.monto),
      descripcion: g.descripcion,
    })),
    total,
    casa,
    personal,
    paginas: Math.max(1, Math.ceil(total / GASTOS_POR_PAGINA)),
  };
}

// Suma de los gastos de la casa del mes (Home), incluidos los que pagó un socio.
export async function sumaGastosMes(mes: string): Promise<number> {
  const supabase = await createClient();
  const [y, m] = mes.split("-").map(Number);
  const ultimo = new Date(y, m, 0).getDate();
  const filas = await todasLasFilas<{ monto: number | string }>(({ desde, hasta, contar }) =>
    supabase
      .from("gastos")
      .select("monto", contar ? { count: "exact" } : undefined)
      .eq("tipo", "casa")
      .gte("fecha", `${mes}-01`)
      .lte("fecha", `${mes}-${String(ultimo).padStart(2, "0")}`)
      .order("id")
      .range(desde, hasta),
  ).catch((e) => Promise.reject(new Error("No se pudieron cargar los gastos: " + e.message)));
  return filas.reduce((a, g) => a + Number(g.monto), 0);
}

// Gastos personales sin socio asignado («Por confirmar»), de todas las fechas.
export async function gastosPendientes() {
  const supabase = await createClient();
  const filas = await todasLasFilas<{ monto: number | string }>(({ desde, hasta, contar }) =>
    supabase
      .from("gastos")
      .select("monto", contar ? { count: "exact" } : undefined)
      .eq("tipo", "personal")
      .is("socio_id", null)
      .order("id")
      .range(desde, hasta),
  ).catch(() => []);
  return { n: filas.length, suma: filas.reduce((a, g) => a + Number(g.monto), 0) };
}

export type Item = { id: number; nombre: string };

export async function catalogosGastos() {
  const supabase = await createClient();
  const [cat, cuentas, socios] = await Promise.all([
    supabase.from("categorias_gasto").select("id, nombre").order("id"),
    supabase.from("metodos_pago").select("id, nombre").order("id"),
    supabase.from("socios").select("id, nombre").order("id"),
  ]);
  if (cat.error) throw new Error("No se pudieron cargar las categorías: " + cat.error.message);
  if (cuentas.error) throw new Error("No se pudieron cargar las cuentas: " + cuentas.error.message);
  if (socios.error) throw new Error("No se pudieron cargar los socios: " + socios.error.message);
  const categorias = cat.data as Item[];
  return {
    categorias, // todas (para filtrar)
    categoriasCasa: categorias.filter((c) => c.id !== CATEGORIA_PERSONAL),
    cuentas: cuentas.data as Item[],
    socios: socios.data as Item[],
  };
}

// Año del gasto más antiguo, para poblar el selector de año.
export async function anioMasAntiguoGastos(): Promise<number | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("gastos").select("fecha").order("fecha").limit(1);
  return data?.[0] ? Number(data[0].fecha.slice(0, 4)) : null;
}
