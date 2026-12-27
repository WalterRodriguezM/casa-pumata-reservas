// Cálculos de reportes y cuadre, sin acceso a la base: funciones puras sobre datos en memoria.
// Las cargas desde Supabase y el CSV están en reportes.ts.
import { MESES, diferenciaDias, rangosDeMeses, sumarDias, type RangoFechas } from "@/lib/fechas";

/* ---------- Movimientos de caja (catálogo tipos_movimiento_caja, migración 008) ---------- */
// IMPORTANTE: ids fijos; la constraint movimientos_socio_segun_tipo usa 3 y 4.
export const MOV = { PRESTAMO_ANA: 1, ABONO_ANA: 2, DEVOLUCION: 3, APORTE: 4, INGRESO_EXTRA: 5 } as const;
export const movConSocio = (tipoId: number) => tipoId === MOV.DEVOLUCION || tipoId === MOV.APORTE;
// Entran a caja: abono de Ana, aporte de socio e ingreso extra. Salen: préstamo a Ana y devolución.
export const movEntra = (tipoId: number) => tipoId === MOV.ABONO_ANA || tipoId === MOV.APORTE || tipoId === MOV.INGRESO_EXTRA;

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
  pagadoPor: string | null; // solo casa: socio que lo pagó de su bolsillo; null = caja de la casa
  cuenta: string; // con qué se pagó
  descripcion: string | null;
};
export type MovimientoR = {
  fecha: string;
  monto: number; // siempre positivo; el tipo dice si entra o sale
  tipoId: number;
  tipo: string;
  socio: string | null; // solo devolución y aporte
  cuenta: string;
  nota: string | null;
};
export type Datos = { reservas: ReservaR[]; gastos: GastoR[]; movimientos: MovimientoR[] };
// Meses elegidos de un año como rangos de fechas sin traslapes (los meses seguidos van unidos).
export type Periodo = RangoFechas[];

export type Agregado = {
  reservas: ReservaR[];
  gastos: GastoR[]; // solo gastos de la casa (también los que pagó un socio)
  personales: GastoR[]; // gastos, retiros y préstamos de socios
  todos: GastoR[];
  movimientos: MovimientoR[];
  ingresos: number; // cobrado (monto_pagado) de reservas con check-in en el período
  extras: number; // ingresos extra (movimientos de caja) con fecha en el período
  gastosTotal: number; // gastos de la casa
  balance: number; // utilidad: ingresos cobrados + ingresos extra − gastos de la casa
  porCobrar: number;
  noches: number;
  dias: number; // noches del período transcurridas hasta hoy
  ocupados: number;
  pct: number;
};

// meses (1-12) vacío = el año completo.
export const periodo = (anio: number, meses: number[]): Periodo => rangosDeMeses([anio], meses);

export const enPeriodo = (p: Periodo, fecha: string) => p.some((r) => fecha >= r.desde && fecha <= r.hasta);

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

const suma = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export function agregar(d: Datos, p: Periodo, hoy: string): Agregado {
  const reservas = d.reservas.filter((r) => enPeriodo(p, r.checkin));
  const todos = d.gastos.filter((g) => enPeriodo(p, g.fecha));
  const gastos = todos.filter((g) => g.tipo === "casa");
  const personales = todos.filter((g) => g.tipo === "personal");
  const movimientos = d.movimientos.filter((m) => enPeriodo(p, m.fecha));
  const ingresos = suma(reservas, (r) => r.pagado);
  const extras = suma(movimientos.filter((m) => m.tipoId === MOV.INGRESO_EXTRA), (m) => m.monto);
  const porCobrar = suma(reservas, (r) => r.total - r.pagado);
  const gastosTotal = suma(gastos, (g) => g.monto);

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
    movimientos,
    ingresos,
    extras,
    gastosTotal,
    balance: ingresos + extras - gastosTotal,
    porCobrar,
    noches: suma(reservas, (r) => diferenciaDias(r.checkin, r.checkout)),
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

// Comisión de Ana sobre el valor bruto, según la fecha de check-in de cada reserva:
// Booking y Airbnb 7 % hasta septiembre de 2026 y 3 % desde el 1 de octubre de 2026;
// las demás reservas, 10 % siempre. Los ingresos extra no generan comisión.
export const INICIO_TASA_ANA_3 = "2026-10-01";
export const tasaAna = (origen: string, checkin: string) =>
  origen === "Booking" || origen === "Airbnb" ? (checkin >= INICIO_TASA_ANA_3 ? 0.03 : 0.07) : 0.1;

// Una línea del detalle de un socio: positivo suma a su saldo, negativo resta.
export type LineaSocio = { fecha: string; texto: string; monto: number };

export function calcularCuadre(d: Datos, p: Periodo, hoy: string, socios: Socio[]) {
  const A = agregar(d, p, hoy);
  const utilidad = A.balance;
  const movs = (tipoId: number) => A.movimientos.filter((m) => m.tipoId === tipoId);

  const porSocio = socios.map((s) => {
    const retiros = A.personales.filter((g) => g.socio === s.nombre);
    const pagados = A.gastos.filter((g) => g.pagadoPor === s.nombre);
    const aportes = movs(MOV.APORTE).filter((m) => m.socio === s.nombre);
    const devoluciones = movs(MOV.DEVOLUCION).filter((m) => m.socio === s.nombre);
    const parte = (utilidad * s.porcentaje) / 100;
    const descuentos = suma(retiros, (g) => g.monto);
    const pagado = suma(pagados, (g) => g.monto);
    const aportado = suma(aportes, (m) => m.monto);
    const devuelto = suma(devoluciones, (m) => m.monto);
    const lineas: LineaSocio[] = [
      ...retiros.map((g) => ({ fecha: g.fecha, texto: g.descripcion || "Gasto personal", monto: -g.monto })),
      ...pagados.map((g) => ({ fecha: g.fecha, texto: `Pagó de su bolsillo: ${g.descripcion || g.categoria}`, monto: g.monto })),
      ...aportes.map((m) => ({ fecha: m.fecha, texto: `Aporte${m.nota ? `: ${m.nota}` : ""}`, monto: m.monto })),
      ...devoluciones.map((m) => ({ fecha: m.fecha, texto: `Devolución${m.nota ? `: ${m.nota}` : ""}`, monto: -m.monto })),
    ].sort((a, b) => b.fecha.localeCompare(a.fecha));
    return {
      ...s,
      parte,
      descuentos,
      pagado,
      aportado,
      devuelto,
      // Resultado del período para el socio (no es su saldo acumulado: ese va en «Saldos a hoy»).
      resultado: parte - descuentos + pagado + aportado - devuelto,
      lineas,
    };
  });

  const sinSocio = A.personales.filter((g) => g.socio === null);
  const sinSocioTotal = suma(sinSocio, (g) => g.monto);
  // Retiros personales: todos los gastos personales del período, con socio o «Por confirmar».
  const retiros = suma(A.personales, (g) => g.monto);
  const pagadoPorSocios = suma(A.gastos.filter((g) => g.pagadoPor !== null), (g) => g.monto);
  const aportes = suma(movs(MOV.APORTE), (m) => m.monto);
  const devoluciones = suma(movs(MOV.DEVOLUCION), (m) => m.monto);
  const prestado = suma(movs(MOV.PRESTAMO_ANA), (m) => m.monto);
  const abonado = suma(movs(MOV.ABONO_ANA), (m) => m.monto);
  const prestamoNeto = prestado - abonado; // del período, no el pendiente acumulado

  // Gastos por cuenta: los que pagó un socio van a «Bolsillo de …» (no salieron de la casa).
  const cuentas = new Map<string, number>();
  for (const g of A.todos) {
    const k = g.pagadoPor ? `Bolsillo de ${g.pagadoPor}` : g.cuenta;
    cuentas.set(k, (cuentas.get(k) ?? 0) + g.monto);
  }
  const porCuenta = [...cuentas].map(([nombre, valor]) => ({ nombre, valor })).sort((a, b) => b.valor - a.valor);

  const comisionGenerada = suma(A.reservas, (r) => r.total * tasaAna(r.origen, r.checkin));
  const comisionPagada = suma(A.gastos.filter((g) => g.categoria === "Comisión Ana"), (g) => g.monto);

  return {
    A,
    utilidad,
    porSocio,
    sinSocio,
    sinSocioTotal,
    retiros,
    pagadoPorSocios,
    aportes,
    devoluciones,
    prestado,
    abonado,
    prestamoNeto,
    // Cuánto subió (o bajó) la caja en el período. Es igual a
    // ingresos + extra + aportes + abonos − gastos pagados por caja − retiros − préstamos − devoluciones.
    resultado: suma(porSocio, (s) => s.resultado) - sinSocioTotal - prestamoNeto,
    porCuenta,
    porCategoria: gastosPorCategoria(A.gastos),
    comisionGenerada,
    comisionPagada,
  };
}

/* ---------- Saldos a hoy (todo el historial, vista saldos_historicos) ---------- */
export type FilaHistorica = {
  concepto: "cobrado" | "gastos_casa" | "pagado_por_socio" | "retiros" | "movimiento";
  socioId: number | null;
  tipoMovimientoId: number | null;
  total: number;
  n: number;
};

export function calcularSaldosAHoy(filas: FilaHistorica[], socios: Socio[]) {
  const total = (f: (x: FilaHistorica) => boolean) => suma(filas.filter(f), (x) => x.total);
  const mov = (tipoId: number, socioId?: number) =>
    total((x) => x.concepto === "movimiento" && x.tipoMovimientoId === tipoId && (socioId === undefined || x.socioId === socioId));

  const cobrado = total((x) => x.concepto === "cobrado");
  const extras = mov(MOV.INGRESO_EXTRA);
  const gastosCasa = total((x) => x.concepto === "gastos_casa");
  const utilidad = cobrado + extras - gastosCasa;
  const porConfirmar = total((x) => x.concepto === "retiros" && x.socioId === null);
  const prestado = mov(MOV.PRESTAMO_ANA);
  const abonado = mov(MOV.ABONO_ANA);
  const prestamoAna = prestado - abonado;

  const porSocio = socios.map((s) => {
    const retiros = total((x) => x.concepto === "retiros" && x.socioId === s.id);
    const pagado = total((x) => x.concepto === "pagado_por_socio" && x.socioId === s.id);
    const aportado = mov(MOV.APORTE, s.id);
    const devuelto = mov(MOV.DEVOLUCION, s.id);
    const parte = (utilidad * s.porcentaje) / 100;
    return {
      ...s,
      parte,
      retiros,
      pagado,
      aportado,
      devuelto,
      saldo: parte - retiros + pagado + aportado - devuelto,
      // Informativo (ya está dentro del saldo): lo que pagó de su bolsillo y aún no se le devuelve.
      bolsilloSinDevolver: pagado - devuelto,
    };
  });

  return {
    cobrado,
    extras,
    gastosCasa,
    utilidad,
    porConfirmar,
    prestado,
    abonado,
    prestamoAna,
    porSocio,
    caja: suma(porSocio, (s) => s.saldo) - porConfirmar - prestamoAna,
  };
}
