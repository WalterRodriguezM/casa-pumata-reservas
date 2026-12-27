import { createClient } from "@/lib/supabase/server";
import { todasLasFilas } from "@/lib/supabase/paginar";
import { colorOrigen } from "@/lib/catalogos";
import { MESES, diferenciaDias, listaEnteros } from "@/lib/fechas";
import {
  MOV, agregar, enPeriodo, etiquetaPeriodo, gastosPorCategoria, ingresosPorOrigen, movEntra, periodo,
  type Datos, type FilaHistorica, type Socio,
} from "@/lib/cuadre";

// Los cálculos puros viven en cuadre.ts; se re-exportan para no cambiar los imports existentes.
export * from "@/lib/cuadre";

const CANCELADA = 3;

export async function cargarSocios(): Promise<Socio[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("socios").select("id, nombre, porcentaje").order("id");
  if (error) throw new Error("No se pudieron cargar los socios: " + error.message);
  return data.map((s) => ({ id: s.id, nombre: s.nombre, porcentaje: Number(s.porcentaje) }));
}

export type Busqueda = Record<string, string | string[] | undefined>;
const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function leerFiltros(sp: Busqueda, hoy: string) {
  const anioActual = Number(hoy.slice(0, 4));
  const a = uno(sp.anio);
  const meses = listaEnteros(uno(sp.mes), 1, 12);
  return {
    anio: /^\d{4}$/.test(a) ? Number(a) : anioActual,
    meses: meses.length === 12 ? [] : meses, // vacío = año completo
    comparar: uno(sp.cmp) === "1",
    vista: uno(sp.vista) === "cuadre" ? ("cuadre" as const) : ("resumen" as const),
  };
}

type FilaReserva = {
  fecha_checkin: string;
  fecha_checkout: string;
  monto_total: number | string;
  monto_pagado: number | string;
  origenes_reserva: { nombre: string; color: string | null };
  huespedes: { nombre_completo: string };
};
type FilaGasto = {
  fecha: string;
  monto: number | string;
  tipo: "casa" | "personal";
  descripcion: string | null;
  categorias_gasto: { nombre: string };
  metodos_pago: { nombre: string };
  socios: { nombre: string } | null;
  pagador: { nombre: string } | null;
};
type FilaMovimiento = {
  fecha: string;
  monto: number | string;
  tipo_movimiento_id: number;
  nota: string | null;
  tipos_movimiento_caja: { nombre: string };
  metodos_pago: { nombre: string };
  socios: { nombre: string } | null;
};

const SELECT_MOV = "fecha, monto, tipo_movimiento_id, nota, tipos_movimiento_caja(nombre), metodos_pago(nombre), socios(nombre)";

const mapearMovimiento = (m: FilaMovimiento) => ({
  fecha: m.fecha,
  monto: Number(m.monto),
  tipoId: m.tipo_movimiento_id,
  tipo: m.tipos_movimiento_caja.nombre,
  socio: m.socios?.nombre ?? null,
  cuenta: m.metodos_pago.nombre,
  nota: m.nota,
});

// Reservas no canceladas, gastos y movimientos de caja del año pedido y del anterior (para comparar).
// Paginado: nunca lo trunca el límite de filas de la API.
export async function cargarDatos(anio: number): Promise<Datos> {
  const supabase = await createClient();
  const desde = `${anio - 1}-01-01`;
  const hasta = `${anio}-12-31`;
  const cuenta = (contar: boolean) => (contar ? ({ count: "exact" } as const) : undefined);

  const [rs, gs, ms] = await Promise.all([
    todasLasFilas<FilaReserva>(({ desde: a, hasta: b, contar }) =>
      supabase
        .from("reservas")
        .select("fecha_checkin, fecha_checkout, monto_total, monto_pagado, origenes_reserva(nombre, color), huespedes(nombre_completo)", cuenta(contar))
        .neq("estado_reserva_id", CANCELADA)
        .lte("fecha_checkin", hasta)
        .gte("fecha_checkout", desde)
        .order("id")
        .range(a, b)
        .overrideTypes<FilaReserva[], { merge: false }>(),
    ).catch((e) => Promise.reject(new Error("No se pudieron cargar las reservas: " + e.message))),
    todasLasFilas<FilaGasto>(({ desde: a, hasta: b, contar }) =>
      supabase
        .from("gastos")
        .select(
          "fecha, monto, tipo, descripcion, categorias_gasto(nombre), metodos_pago(nombre), socios!socio_id(nombre), pagador:socios!pagado_por_socio_id(nombre)",
          cuenta(contar),
        )
        .gte("fecha", desde)
        .lte("fecha", hasta)
        .order("id")
        .range(a, b)
        .overrideTypes<FilaGasto[], { merge: false }>(),
    ).catch((e) => Promise.reject(new Error("No se pudieron cargar los gastos: " + e.message))),
    todasLasFilas<FilaMovimiento>(({ desde: a, hasta: b, contar }) =>
      supabase
        .from("movimientos_caja")
        .select(SELECT_MOV, cuenta(contar))
        .gte("fecha", desde)
        .lte("fecha", hasta)
        .order("id")
        .range(a, b)
        .overrideTypes<FilaMovimiento[], { merge: false }>(),
    ).catch((e) => Promise.reject(new Error("No se pudieron cargar los movimientos de caja: " + e.message))),
  ]);

  return {
    reservas: rs.map((r) => ({
      checkin: r.fecha_checkin,
      checkout: r.fecha_checkout,
      total: Number(r.monto_total),
      pagado: Number(r.monto_pagado),
      origen: r.origenes_reserva.nombre,
      origenColor: colorOrigen(r.origenes_reserva.color),
      huesped: r.huespedes.nombre_completo,
    })),
    gastos: gs.map((g) => ({
      fecha: g.fecha,
      monto: Number(g.monto),
      categoria: g.categorias_gasto.nombre,
      tipo: g.tipo,
      socio: g.socios?.nombre ?? null,
      pagadoPor: g.pagador?.nombre ?? null,
      cuenta: g.metodos_pago.nombre,
      descripcion: g.descripcion,
    })),
    movimientos: ms.map(mapearMovimiento),
  };
}

// Totales de todo el historial (vista saldos_historicos: unas pocas filas sumadas en la base)
// y la lista completa de préstamos y abonos de Ana.
export async function cargarHistorico() {
  const supabase = await createClient();
  const [vista, ana] = await Promise.all([
    supabase.from("saldos_historicos").select("concepto, socio_id, tipo_movimiento_id, total, n"),
    todasLasFilas<FilaMovimiento>(({ desde, hasta, contar }) =>
      supabase
        .from("movimientos_caja")
        .select(SELECT_MOV, contar ? { count: "exact" } : undefined)
        .in("tipo_movimiento_id", [MOV.PRESTAMO_ANA, MOV.ABONO_ANA])
        .order("fecha", { ascending: false })
        .order("id")
        .range(desde, hasta)
        .overrideTypes<FilaMovimiento[], { merge: false }>(),
    ).catch((e) => Promise.reject(new Error("No se pudo cargar el préstamo de Ana: " + e.message))),
  ]);
  if (vista.error) throw new Error("No se pudieron cargar los saldos a hoy: " + vista.error.message);
  const filas: FilaHistorica[] = vista.data.map((f) => ({
    concepto: f.concepto as FilaHistorica["concepto"],
    socioId: f.socio_id,
    tipoMovimientoId: f.tipo_movimiento_id,
    total: Number(f.total),
    n: Number(f.n),
  }));
  return { filas, movimientosAna: ana.map(mapearMovimiento) };
}

// Primer año con datos (reservas, gastos o movimientos), para el selector de año.
export async function primerAnioConDatos(): Promise<number | null> {
  const supabase = await createClient();
  const [r, g, m] = await Promise.all([
    supabase.from("reservas").select("fecha_checkin").order("fecha_checkin").limit(1),
    supabase.from("gastos").select("fecha").order("fecha").limit(1),
    supabase.from("movimientos_caja").select("fecha").order("fecha").limit(1),
  ]);
  const anios = [r.data?.[0]?.fecha_checkin, g.data?.[0]?.fecha, m.data?.[0]?.fecha]
    .filter(Boolean)
    .map((f) => Number((f as string).slice(0, 4)));
  return anios.length ? Math.min(...anios) : null;
}

/* ---------- CSV (separador «;» y decimales con coma: abre directo en Excel en español) ---------- */
const celda = (v: string | number) => {
  const s = typeof v === "number" ? String(v).replace(".", ",") : v;
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const aCsv = (filas: (string | number)[][]) => "﻿" + filas.map((f) => f.map(celda).join(";")).join("\r\n");

const capitalizar = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function csvResumen(d: Datos, anio: number, meses: number[], hoy: string) {
  const A = agregar(d, periodo(anio, meses), hoy);
  const filas: (string | number)[][] = [
    ["Reporte Casa Pumata", capitalizar(etiquetaPeriodo(anio, meses))],
    [],
    ["Indicador", "Valor"],
    ["Ingresos cobrados", A.ingresos],
    ["Ingresos extra", A.extras],
    ["Gastos de la casa", A.gastosTotal],
    ["Utilidad (cobrado + extra − gastos de la casa)", A.balance],
    ["Ocupación %", A.pct],
    ["Por cobrar", A.porCobrar],
    [],
    ["Gastos de la casa por categoría", "Monto"],
    ...gastosPorCategoria(A.gastos).map((x) => [x.nombre, x.valor]),
    [],
    ["Ingresos por origen", "Monto cobrado", "Reservas"],
    ...ingresosPorOrigen(A.reservas).map((x) => [x.nombre, x.valor, x.n]),
    [],
    ["Mes", "Reservas", "Noches", "Ocupación %", "Ingresos", "Ingresos extra", "Gastos de la casa", "Utilidad"],
  ];
  for (let i = 1; i <= 12; i++) {
    const x = agregar(d, periodo(anio, [i]), hoy);
    if (x.dias) filas.push([capitalizar(MESES[i - 1]), x.reservas.length, x.noches, x.pct, x.ingresos, x.extras, x.gastosTotal, x.balance]);
  }
  return aCsv(filas);
}

export function csvDetalle(d: Datos, anio: number, meses: number[]) {
  const p = periodo(anio, meses);
  const filas: (string | number)[][] = [
    ["Tipo", "Fecha", "Descripción", "Origen / Categoría", "Monto", "Costo total", "Socio", "Se pagó con", "Pagado por"],
  ];
  d.reservas
    .filter((r) => enPeriodo(p, r.checkin))
    .sort((a, b) => a.checkin.localeCompare(b.checkin))
    .forEach((r) =>
      filas.push(["Reserva", r.checkin, `${r.huesped} · salida ${r.checkout} · ${diferenciaDias(r.checkin, r.checkout)} noches`, r.origen, r.pagado, r.total, "", "", ""]),
    );
  d.gastos
    .filter((g) => enPeriodo(p, g.fecha))
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .forEach((g) =>
      filas.push([
        g.tipo === "casa" ? "Gasto de la casa" : "Gasto personal",
        g.fecha,
        g.descripcion ?? "",
        g.categoria,
        -g.monto,
        "",
        g.socio ?? (g.tipo === "personal" ? "Por confirmar" : ""),
        g.cuenta,
        g.tipo === "casa" ? (g.pagadoPor ?? "Caja") : "",
      ]),
    );
  d.movimientos
    .filter((m) => enPeriodo(p, m.fecha))
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .forEach((m) => filas.push(["Movimiento de caja", m.fecha, m.nota ?? "", m.tipo, movEntra(m.tipoId) ? m.monto : -m.monto, "", m.socio ?? "", m.cuenta, ""]));
  return aCsv(filas);
}
