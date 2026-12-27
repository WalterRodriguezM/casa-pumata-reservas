"use client";

import { DIAS_SEMANA, aIso, diferenciaDias } from "@/lib/fechas";
import { tramosDia, type Ocupacion } from "@/lib/ocupacion";
import type { Reserva } from "@/lib/reservas";
import type { Origen } from "@/lib/catalogos";

// Hueco entre la reserva que sale y la que entra el mismo día: 3px a cada lado de la mitad.
const MEDIO_HUECO = "3px";

type Rango = { a: string; b: string };

type Props = {
  anio: number;
  mes: number; // 0-11
  hoy: string;
  ocupacion: Ocupacion;
  // Rango en selección: a == b marca solo el check-in.
  seleccion: Rango | null;
  seleccionValida: boolean;
  resaltado?: Rango | null; // reserva recién creada
  actual?: Rango | null; // fechas actuales de la reserva que se corrige (contorno punteado)
  permitePasadas?: boolean; // al corregir fechas los días pasados se pueden elegir
  nombres?: boolean; // nombre del huésped sobre sus noches
  compacto?: boolean; // celdas bajas (dentro de un modal)
  libreHover: boolean;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children">;

// Grilla mensual compartida por /calendario y el Paso 1 del wizard. Cada celda lleva
// data-d con su fecha; los eventos se manejan en la grilla y se ubican con closest("[data-d]").
export function GrillaMes({
  anio, mes, hoy, ocupacion, seleccion, seleccionValida, resaltado, actual, permitePasadas, nombres, compacto, libreHover, ...eventos
}: Props) {
  const relleno = (new Date(anio, mes, 1).getDay() + 6) % 7; // semana desde el lunes
  const diasMes = new Date(anio, mes + 1, 0).getDate();

  const celdas = [];
  for (let i = 0; i < relleno; i++) celdas.push(<div key={"b" + i} className="cell blank" />);
  for (let dia = 1; dia <= diasMes; dia++) {
    const d = aIso(new Date(anio, mes, dia));
    const dow = (relleno + dia - 1) % 7;
    const { sale, noche, entra } = tramosDia(ocupacion, d);
    let cls = "cell";
    if (d === hoy) cls += " hoy";
    if (d < hoy && !permitePasadas) cls += " pasada";
    else if (!noche && !sale && libreHover) cls += " libre-hover";
    if (seleccion) {
      if (seleccion.a < seleccion.b) {
        if (d >= seleccion.a && d < seleccion.b) cls += seleccionValida ? " sel" : " bad";
        if (d === seleccion.b) cls += seleccionValida ? " sel-end" : " bad";
      } else if (d === seleccion.a) cls += " sel-end";
    }
    if (resaltado && d >= resaltado.a && d <= resaltado.b) cls += " nueva";
    if (actual && d >= actual.a && d <= actual.b) cls += " actual";

    // El color de la barra es el del origen de la reserva (variable --c, ver .barra en globals.css).
    const color = (r: Reserva) => ({ "--c": r.origenColor }) as React.CSSProperties;
    // Las barras se extienden 1px sobre el borde entre celdas para verse continuas;
    // al inicio y al final de la fila se quedan dentro de la celda.
    const bordeIzq = dow === 0 ? "0" : "-1px";
    const bordeDer = dow === 6 ? "0" : "-1px";
    const inicioNoche = entra ? `calc(50% + ${MEDIO_HUECO})` : bordeIzq;

    // Nombre del huésped: al inicio de la reserva y al inicio de cada fila por la que sigue
    // (también si en esa fila solo queda la mañana de salida). Se oculta si el tramo
    // mide menos de 44px (ver .lbl en globals.css).
    let etiqueta = null;
    if (nombres && noche && (entra || dow === 0)) {
      // Llega hasta donde termina la barra en esta fila.
      const hastaFin = diferenciaDias(d, noche.checkout);
      const hastaFila = 7 - dow;
      const ancho =
        hastaFin < hastaFila
          ? entra
            ? `calc(${hastaFin * 100}% - ${MEDIO_HUECO} * 2)`
            : `calc(${hastaFin * 100}% + 50% - ${MEDIO_HUECO})`
          : entra
            ? `calc(${hastaFila * 100}% - 50% - ${MEDIO_HUECO})`
            : `${hastaFila * 100}%`;
      etiqueta = (
        <span className="lbl" style={{ left: inicioNoche, width: ancho }}>
          <span>{noche.huesped.nombre}</span>
        </span>
      );
    } else if (nombres && sale && dow === 0) {
      etiqueta = (
        <span className="lbl" style={{ left: 0, width: `calc(50% - ${MEDIO_HUECO})` }}>
          <span>{sale.huesped.nombre}</span>
        </span>
      );
    }

    celdas.push(
      <div key={d} className={cls} data-d={d}>
        <span className="n">{dia}</span>
        {sale && (
          <i
            className="barra fin"
            style={{ ...color(sale), left: bordeIzq, right: `calc(50% + ${MEDIO_HUECO})` }}
            title={sale.huesped.nombre}
          />
        )}
        {noche && (
          <i
            className={`barra${entra ? " ini" : ""}`}
            style={{ ...color(noche), left: inicioNoche, right: bordeDer }}
            title={noche.huesped.nombre}
          />
        )}
        {etiqueta}
      </div>,
    );
  }

  return (
    <div className={compacto ? "compacto" : undefined}>
      <div className="dow">
        {DIAS_SEMANA.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="grid" {...eventos}>
        {celdas}
      </div>
    </div>
  );
}

// Leyenda: un color por origen (de la base) más selección y fechas pasadas.
export function LeyendaCalendario({ origenes }: { origenes: Origen[] }) {
  return (
    <div className="legend">
      {origenes.map((o) => (
        <span key={o.id}>
          <i className="barra-muestra" style={{ "--c": o.color } as React.CSSProperties} />
          {o.nombre}
        </span>
      ))}
      <span><i style={{ background: "var(--sel)" }} />Selección</span>
      <span>
        <i style={{ background: "repeating-linear-gradient(135deg,transparent 0 4px,var(--line) 4px 5px)" }} />
        Fecha pasada (no reservable)
      </span>
    </div>
  );
}
