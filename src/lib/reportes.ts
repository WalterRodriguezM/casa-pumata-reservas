import { createClient } from "@/lib/supabase/server";
import { colorOrigen } from "@/lib/catalogos";
import { MESES, diferenciaDias, listaEnteros, rangosDeMeses, sumarDias, type RangoFechas } from "@/lib/fechas";

const CANCELADA = 3;

export type ReservaR = {
  checkin: string;
  checkout: string;
  total: number;
  pagado: number;
  origen: string;
  origenColor: string; // hex del origen (gris por defecto)
  huesped: string;
};
export type GastoR = {
  fecha: string;
  monto: number;
  categoria: string;
  tipo: "casa" | "personal";
  socio: string | null; // solo personales; null = «Por confirmar»
  cuenta: string; // con qué se pagó
  descripcion: string | null;
};
export type Datos = { reservas: ReservaR[]; gastos: GastoR[] };
// Meses elegidos de un año como rangos de fechas sin traslapes (los meses seguidos van unidos).
export type Periodo = RangoFechas[];

export type Agregado = {
  reservas: ReservaR[];
  gastos: GastoR[]; // solo gastos de la casa
  personales: GastoR[]; // gastos, retiros y préstamos de socios
  todos: GastoR[];
  ingresos: number; // cobrado (monto_pagado) de reservas con check-in en el período
  gastosTotal: number; // gastos de la casa
  balance: number; // utilidad: ingresos cobrados − gastos de la casa
  porCobrar: number;
  noches: number;
  dias: number; // noches del período transcurridas hasta hoy
  ocupados: number;
  pct: number;
};

// meses (1-12) vacío = el año completo.
export const periodo = (anio: number, meses: number[]): Periodo => rangosDeMeses([anio], meses);

const enPeriodo = (p: Periodo, fecha: string) => p.some((r) => fecha >= r.desde && fecha <= r.hasta);

// Un mes -> el mes anterior (enero -> diciembre del año anterior).
// Año completo o varios meses -> los mismos meses del año anterior.
export function periodoAnterior(anio: number, meses: number[]) {
  const [py, pm]: [number, number[]] =
    meses.length === 1 ? (meses[0] === 1 ? [anio - 1, [12]] : [anio, [meses[0] - 1]]) : [anio - 1, meses];
  return { anio: py, meses: pm, rangos: periodo(py, pm) };
}

// «año 2026», «septiembre 2026», «junio–agosto 2026», «enero, marzo y mayo 2026».
export function etiquetaPeriodo(anio: number, meses: number[]) {
  if (!meses.length) return `año ${anio}`;
  const seguidos = meses.every((m, i) => i === 0 || m === meses[i - 1] + 1);
  if (meses.length === 1) return `${MESES[meses[0] - 1]} ${anio}`;
  if (seguidos) return `${MESES[meses[0] - 1]}–${MESES[meses[meses.length - 1] - 1]} ${anio}`;
  const nombres = meses.map((m) => (meses.length > 3 ? MESES[m - 1].slice(0, 3) : MESES[m - 1]));
  return `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]} ${anio}`;
}

export function agregar(d: Datos, p: Periodo, hoy: string): Agregado {
  const reservas = d.reservas.filter((r) => enPeriodo(p, r.checkin));
  const todos = d.gastos.filter((g) => enPeriodo(p, g.fecha));
  const gastos = todos.filter((g) => g.tipo === "casa");
  const personales = todos.filter((g) => g.tipo === "personal");
  const ingresos = reservas.reduce((a, r) => a + r.pagado, 0);
  const porCobrar = reservas.reduce((a, r) => a + (r.total - r.pagado), 0);
  const gastosTotal = gastos.reduce((a, g) => a + g.monto, 0);

  let dias = 0;
  const ocupados = new Set<string>();
  for (const rango of p) {
    const fin = rango.hasta < hoy ? rango.hasta : hoy;
    if (fin < rango.desde) continue;
    dias += diferenciaDias(rango.desde, fin) + 1;
    for (const r of d.reservas) {
      const ini = r.checkin > rango.desde ? r.checkin : rango.desde;
      // Noches [check-in, check-out): el día de check-out no cuenta.
      for (let x = ini; x <= fin && x < r.checkout; x = sumarDias(x, 1)) ocupados.add(x);
    }
  }

  return {
    reservas,
    gastos,
    personales,
    todos,
    ingresos,
    gastosTotal,
    balance: ingresos - gastosTotal,
    porCobrar,
    noches: reservas.reduce((a, r) => a + diferenciaDias(r.checkin, r.checkout), 0),
    dias,
    ocupados: ocupados.size,
    pct: dias ? Math.round((ocupados.size / dias) * 100) : 0,
  };
}

export function gastosPorCategoria(gs: GastoR[]) {
  const m = new Map<string, number>();
  for (const g of gs) m.set(g.categoria, (m.get(g.categoria) ?? 0) + g.monto);
  return [...m].map(([nombre, valor]) => ({ nombre, valor })).sort((a, b) => b.valor - a.valor);
}

export function ingresosPorOrigen(rs: ReservaR[]) {
  const m = new Map<string, { valor: number; n: number; color: string }>();
  for (const r of rs) {
    const x = m.get(r.origen) ?? { valor: 0, n: 0, color: r.origenColor };
    m.set(r.origen, { ...x, valor: x.valor + r.pagado, n: x.n + 1 });
  }
  return [...m].map(([nombre, x]) => ({ nombre, ...x })).sort((a, b) => b.valor - a.valor);
}

/* ---------- Cuadre por socio ---------- */
export type Socio = { id: number; nombre: string; porcentaje: number };

export async function cargarSocios(): Promise<Socio[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("socios").select("id, nombre, porcentaje").order("id");
  if (error) throw new Error("No se pudieron cargar los socios: " + error.message);
  return data.map((s) => ({ id: s.id, nombre: s.nombre, porcentaje: Number(s.porcentaje) }));
}

// Comisión de Ana sobre el valor bruto, según la fecha de check-in de cada reserva:
// Booking y Airbnb 7 % hasta septiembre de 2026 y 3 % desde el 1 de octubre de 2026;
// las demás reservas, 10 % siempre.
export const INICIO_TASA_ANA_3 = "2026-10-01";
export const tasaAna = (origen: string, checkin: string) =>
  origen === "Booking" || origen === "Airbnb" ? (checkin >= INICIO_TASA_ANA_3 ? 0.03 : 0.07) : 0.1;

export function calcularCuadre(d: Datos, p: Periodo, hoy: string, socios: Socio[]) {
  const A = agregar(d, p, hoy);
  const utilidad = A.ingresos - A.gastosTotal;

  const porSocio = socios.map((s) => {
    const movimientos = A.personales.filter((g) => g.socio === s.nombre).sort((a, b) => b.fecha.localeCompare(a.fecha));
    const descuentos = movimientos.reduce((a, g) => a + g.monto, 0);
    const parte = (utilidad * s.porcentaje) / 100;
    return { ...s, parte, descuentos, saldo: parte - descuentos, movimientos };
  });

  const sinSocio = A.personales.filter((g) => g.socio === null);
  // Retiros personales: todos los gastos personales del período, con socio o «Por confirmar».
  const retiros = A.personales.reduce((a, g) => a + g.monto, 0);

  const cuentas = new Map<string, number>();
  for (const g of A.todos) cuentas.set(g.cuenta, (cuentas.get(g.cuenta) ?? 0) + g.monto);
  const porCuenta = [...cuentas].map(([nombre, valor]) => ({ nombre, valor })).sort((a, b) => b.valor - a.valor);

  const comisionGenerada = A.reservas.reduce((a, r) => a + r.total * tasaAna(r.origen, r.checkin), 0);
  const comisionPagada = A.gastos.filter((g) => g.categoria === "Comisión Ana").reduce((a, g) => a + g.monto, 0);

  return {
    A,
    utilidad,
    porSocio,
    sinSocio,
    sinSocioTotal: sinSocio.reduce((a, g) => a + g.monto, 0),
    retiros,
    // Lo que queda en caja. Con retiros «Por confirmar» difiere de la suma de los saldos
    // de los socios justo en ese monto (esos retiros aún no se descuentan a nadie).
    saldoCaja: utilidad - retiros,
    porCuenta,
    porCategoria: gastosPorCategoria(A.gastos),
    comisionGenerada,
    comisionPagada,
  };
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

// Reservas no canceladas y gastos del año pedido y del anterior (para comparar).
export async function cargarDatos(anio: number): Promise<Datos> {
  const supabase = await createClient();
  const desde = `${anio - 1}-01-01`;
  const hasta = `${anio}-12-31`;

  const [rs, gs] = await Promise.all([
    supabase
      .from("reservas")
      .select("fecha_checkin, fecha_checkout, monto_total, monto_pagado, origenes_reserva(nombre, color), huespedes(nombre_completo)")
      .neq("estado_reserva_id", CANCELADA)
      .lte("fecha_checkin", hasta)
      .gte("fecha_checkout", desde)
      .limit(10000)
      .overrideTypes<
        {
          fecha_checkin: string;
          fecha_checkout: string;
          monto_total: number | string;
          monto_pagado: number | string;
          origenes_reserva: { nombre: string; color: string | null };
          huespedes: { nombre_completo: string };
        }[],
        { merge: false }
      >(),
    supabase
      .from("gastos")
      .select("fecha, monto, tipo, descripcion, categorias_gasto(nombre), metodos_pago(nombre), socios!socio_id(nombre)")
      .gte("fecha", desde)
      .lte("fecha", hasta)
      .limit(10000)
      .overrideTypes<
        {
          fecha: string;
          monto: number | string;
          tipo: "casa" | "personal";
          descripcion: string | null;
          categorias_gasto: { nombre: string };
          metodos_pago: { nombre: string };
          socios: { nombre: string } | null;
        }[],
        { merge: false }
      >(),
  ]);
  if (rs.error) throw new Error("No se pudieron cargar las reservas: " + rs.error.message);
  if (gs.error) throw new Error("No se pudieron cargar los gastos: " + gs.error.message);

  return {
    reservas: rs.data.map((r) => ({
      checkin: r.fecha_checkin,
      checkout: r.fecha_checkout,
      total: Number(r.monto_total),
      pagado: Number(r.monto_pagado),
      origen: r.origenes_reserva.nombre,
      origenColor: colorOrigen(r.origenes_reserva.color),
      huesped: r.huespedes.nombre_completo,
    })),
    gastos: gs.data.map((g) => ({
      fecha: g.fecha,
      monto: Number(g.monto),
      categoria: g.categorias_gasto.nombre,
      tipo: g.tipo,
      socio: g.socios?.nombre ?? null,
      cuenta: g.metodos_pago.nombre,
      descripcion: g.descripcion,
    })),
  };
}

// Primer año con datos (reservas o gastos), para el selector de año.
export async function primerAnioConDatos(): Promise<number | null> {
  const supabase = await createClient();
  const [r, g] = await Promise.all([
    supabase.from("reservas").select("fecha_checkin").order("fecha_checkin").limit(1),
    supabase.from("gastos").select("fecha").order("fecha").limit(1),
  ]);
  const anios = [r.data?.[0]?.fecha_checkin, g.data?.[0]?.fecha].filter(Boolean).map((f) => Number((f as string).slice(0, 4)));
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
    ["Gastos de la casa", A.gastosTotal],
    ["Utilidad (ingresos − gastos de la casa)", A.balance],
    ["Ocupación %", A.pct],
    ["Por cobrar", A.porCobrar],
    [],
    ["Gastos de la casa por categoría", "Monto"],
    ...gastosPorCategoria(A.gastos).map((x) => [x.nombre, x.valor]),
    [],
    ["Ingresos por origen", "Monto cobrado", "Reservas"],
    ...ingresosPorOrigen(A.reservas).map((x) => [x.nombre, x.valor, x.n]),
    [],
    ["Mes", "Reservas", "Noches", "Ocupación %", "Ingresos", "Gastos de la casa", "Utilidad"],
  ];
  for (let i = 1; i <= 12; i++) {
    const x = agregar(d, periodo(anio, [i]), hoy);
    if (x.dias) filas.push([capitalizar(MESES[i - 1]), x.reservas.length, x.noches, x.pct, x.ingresos, x.gastosTotal, x.balance]);
  }
  return aCsv(filas);
}

export function csvDetalle(d: Datos, anio: number, meses: number[]) {
  const p = periodo(anio, meses);
  const filas: (string | number)[][] = [["Tipo", "Fecha", "Descripción", "Origen / Categoría", "Monto", "Costo total", "Socio", "Se pagó con"]];
  d.reservas
    .filter((r) => enPeriodo(p, r.checkin))
    .sort((a, b) => a.checkin.localeCompare(b.checkin))
    .forEach((r) =>
      filas.push(["Reserva", r.checkin, `${r.huesped} · salida ${r.checkout} · ${diferenciaDias(r.checkin, r.checkout)} noches`, r.origen, r.pagado, r.total, "", ""]),
    );
  d.gastos
    .filter((g) => enPeriodo(p, g.fecha))
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .forEach((g) => filas.push([g.tipo === "casa" ? "Gasto de la casa" : "Gasto personal", g.fecha, g.descripcion ?? "", g.categoria, -g.monto, "", g.socio ?? (g.tipo === "personal" ? "Por confirmar" : ""), g.cuenta]));
  return aCsv(filas);
}
