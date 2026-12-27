// Reglas puras (sin base de datos) para corregir fechas y para cancelar, corregir el reparto
// o reactivar una reserva. Las usan las pantallas y las acciones del servidor; las mismas
// reglas las hace cumplir la base (migración 009), que es la última barrera.
import { MESES, diferenciaDias } from "@/lib/fechas";
import { tasaAna } from "@/lib/cuadre";

export const ESTADO_CANCELADA = 3;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/* ---------------- Reparto de lo pagado al cancelar ---------------- */

export type Reparto = {
  devuelto: number; // se le devolvió al huésped
  retenido: number; // se quedó la casa → «Ingreso extra» ligado
  cuentaId: number | null; // obligatoria si retenido > 0
  fecha: string | null; // obligatoria si retenido > 0
};

const entero = (n: number) => Number.isInteger(n) && n >= 0 && n < 1e10;

// null = reparto válido. Devuelve el primer problema, en el orden en que se lee el formulario.
export function errorReparto(pagado: number, r: Reparto): string | null {
  if (!entero(r.devuelto) || !entero(r.retenido)) return "Los montos deben ser números enteros, sin negativos.";
  const falta = pagado - (r.devuelto + r.retenido);
  if (falta > 0) return `Faltan ${pesos(falta)} para cuadrar con lo pagado (${pesos(pagado)}).`;
  if (falta < 0) return `Sobran ${pesos(-falta)}: la suma no puede superar lo pagado (${pesos(pagado)}).`;
  if (r.retenido > 0) {
    if (!r.fecha || !RE_FECHA.test(r.fecha)) return "Elige la fecha en que la casa recibió ese dinero.";
    if (!r.cuentaId) return "Elige a qué cuenta entró lo que se quedó la casa.";
  }
  return null;
}

// Lo que se quedó la casa según la reserva cancelada (pagado − devuelto); null sin reparto registrado.
export const retenidoDe = (pagado: number, devuelto: number | null) => (devuelto === null ? null : pagado - devuelto);

// Reactivar: se borra el ingreso ligado y el pagado queda en lo que conservó la casa.
export function efectoReactivar(pagado: number, devuelto: number | null) {
  const retenido = retenidoDe(pagado, devuelto);
  return {
    pagadoNuevo: retenido ?? pagado, // sin reparto registrado, el pagado no cambia
    ingresoQueSeBorra: retenido ?? 0,
  };
}

/* ---------------- Corregir fechas ---------------- */

type ConFechas = { id: string; checkin: string; checkout: string };

// Otra reserva activa que comparta alguna noche con [a, b). La salida de una puede ser la
// entrada de otra (rango semiabierto, igual que el exclusion constraint de la base).
export function primerCruce<T extends ConFechas>(activas: T[], excluirId: string, a: string, b: string): T | null {
  return activas.find((r) => r.id !== excluirId && r.checkin < b && r.checkout > a) ?? null;
}

export function errorFechas(a: string, b: string): string | null {
  if (!RE_FECHA.test(a) || !RE_FECHA.test(b)) return "Fechas inválidas.";
  if (b <= a) return "La salida debe ser posterior a la entrada.";
  return null;
}

export type ReservaParaCorregir = ConFechas & { origen: string; montoTotal: number };

export type CambioFechas = {
  nochesAntes: number;
  nochesDespues: number;
  cambianNoches: boolean;
  mes: { antes: string; despues: string } | null; // mes del reporte (el del check-in)
  tasa: { antes: number; despues: number; comisionAntes: number; comisionDespues: number } | null;
  pasadas: boolean; // la entrada nueva es anterior a hoy
  sinCambios: boolean;
  pideConfirmar: boolean; // mes, tasa o fechas pasadas: hay que marcar «Entiendo»
};

const nombreMes = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

export function cambioFechas(r: ReservaParaCorregir, a: string, b: string, hoy: string): CambioFechas {
  const nochesAntes = diferenciaDias(r.checkin, r.checkout);
  const nochesDespues = diferenciaDias(a, b);
  const mesCambia = r.checkin.slice(0, 7) !== a.slice(0, 7);
  const tAntes = tasaAna(r.origen, r.checkin);
  const tDespues = tasaAna(r.origen, a);
  const sinCambios = a === r.checkin && b === r.checkout;
  const mes = mesCambia ? { antes: nombreMes(r.checkin), despues: nombreMes(a) } : null;
  const tasa =
    tAntes !== tDespues
      ? {
          antes: tAntes,
          despues: tDespues,
          comisionAntes: Math.round(r.montoTotal * tAntes),
          comisionDespues: Math.round(r.montoTotal * tDespues),
        }
      : null;
  const pasadas = !sinCambios && a < hoy;
  return {
    nochesAntes,
    nochesDespues,
    cambianNoches: nochesAntes !== nochesDespues,
    mes,
    tasa,
    pasadas,
    sinCambios,
    pideConfirmar: !sinCambios && (!!mes || !!tasa || pasadas),
  };
}

/* ---------------- Errores de la base ---------------- */

// P0001 = mensaje propio de la 009 (se muestra tal cual); 23P01 = fechas ocupadas.
// Cualquier otro error se reemplaza por un texto claro, sin detalles técnicos.
export function mensajeDeError(error: { code?: string; message?: string } | null, generico: string, ocupadas?: string) {
  if (!error) return generico;
  if (error.code === "P0001" && error.message) return error.message;
  if (error.code === "23P01" && ocupadas) return ocupadas;
  return generico;
}

function pesos(n: number) {
  return "$" + n.toLocaleString("es-CO");
}
