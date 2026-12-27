"use client";

import { useState, useTransition } from "react";
import { registrarAbono } from "@/app/(app)/reservas/actions";
import { ErrorConexion } from "@/components/error-conexion";
import { ChipEstado } from "@/components/chip-estado";
import { EditarReserva } from "@/components/editar-reserva";
import { CancelarReserva, CorregirFechas, CorregirReparto, ReactivarReserva } from "@/components/acciones-reserva";
import { ESTADO_CANCELADA, retenidoDe } from "@/lib/cancelacion";
import type { Catalogos } from "@/lib/catalogos";
import { diferenciaDias, formatoFecha, formatoPesos, hoyColombia } from "@/lib/fechas";
import type { Reserva } from "@/lib/reservas";

type Props = {
  reserva: Reserva;
  catalogos: Catalogos;
  cerrar: () => void;
  guardada: (mensaje: string) => void;
};

type Vista = "detalle" | "editar" | "fechas" | "cancelar" | "reparto" | "reactivar";

// Detalle de solo lectura con paso a las acciones; lo usan el calendario, el Home y el listado.
// Tras corregir fechas, cancelar, corregir el reparto o reactivar, el modal se cierra y el
// servidor revalida todas las pantallas (calendario, Home, Reservas, Caja y Reportes).
export function ReservaModal({ reserva, catalogos, cerrar, guardada }: Props) {
  const [vista, setVista] = useState<Vista>("detalle");
  const volver = () => setVista("detalle");
  const listo = (m: string) => {
    guardada(m);
    cerrar();
  };
  const comunes = { r: reserva, volver, listo, hoy: hoyColombia(), catalogos };
  if (vista === "editar") {
    return (
      <EditarReserva
        reserva={reserva}
        catalogos={catalogos}
        volver={volver}
        guardada={(m) => {
          setVista("detalle");
          guardada(m);
        }}
      />
    );
  }
  if (vista === "fechas") return <CorregirFechas {...comunes} />;
  if (vista === "cancelar") return <CancelarReserva {...comunes} />;
  if (vista === "reparto") return <CorregirReparto {...comunes} />;
  if (vista === "reactivar") return <ReactivarReserva {...comunes} />;
  return <DetalleReserva r={reserva} cerrar={cerrar} ir={setVista} abonado={guardada} />;
}

function DetalleReserva({ r, cerrar, ir, abonado }: { r: Reserva; cerrar: () => void; ir: (v: Vista) => void; abonado: (mensaje: string) => void }) {
  const noches = diferenciaDias(r.checkin, r.checkout);
  const saldo = r.montoTotal - r.montoPagado;
  const cancelada = r.estadoId === ESTADO_CANCELADA;
  const retenido = retenidoDe(r.montoPagado, r.montoDevuelto);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && cerrar()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="det-titulo">
        <div className="mh">
          <h3 id="det-titulo">Reserva de {r.huesped.nombre}</h3>
          <button className="btn ghost" onClick={cerrar} aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div className="mb">
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div className="chip">
              {formatoFecha(r.checkin)} → {formatoFecha(r.checkout)} · <b>{noches} {noches === 1 ? "noche" : "noches"}</b> · {r.numeroHuespedes} huésp.
            </div>
            <ChipEstado estado={r.estado} />
          </div>
          <div className="guest">
            <b>{r.huesped.nombre}</b>
            <small>{r.huesped.documento}</small>
            <small>{[r.huesped.telefono, r.huesped.correo].filter(Boolean).join(" · ") || "Sin contacto"}</small>
          </div>
          <dl>
            <dt>Origen</dt>
            <dd>{r.origen}</dd>
            <dt>Método de pago</dt>
            <dd>{r.metodoPago}</dd>
            {r.notas && (
              <>
                <dt>Notas</dt>
                <dd>{r.notas}</dd>
              </>
            )}
          </dl>
          <dl className="total">
            <dt>Total</dt>
            <dd>{formatoPesos(r.montoTotal)}</dd>
            <dt>Pagado</dt>
            <dd>{formatoPesos(r.montoPagado)}</dd>
            {cancelada ? (
              retenido !== null ? (
                <>
                  <dt>Devuelto al huésped</dt>
                  <dd>{formatoPesos(r.montoDevuelto ?? 0)}</dd>
                  <dt>Se quedó la casa</dt>
                  <dd>{formatoPesos(retenido)}</dd>
                </>
              ) : (
                r.montoPagado > 0 && (
                  <>
                    <dt>Reparto</dt>
                    <dd>Sin registrar</dd>
                  </>
                )
              )
            ) : (
              <>
                <dt>Saldo pendiente</dt>
                <dd style={{ color: saldo > 0 ? "var(--accent)" : "var(--ok)" }}>{formatoPesos(saldo)}</dd>
              </>
            )}
          </dl>
          {cancelada && retenido !== null && retenido > 0 && (
            <small className="reparto-info">
              Lo que se quedó la casa está en Caja como «Ingreso extra», ligado a esta reserva.
            </small>
          )}
          {saldo > 0 && r.estado !== "Cancelada" && <FormularioAbono r={r} saldo={saldo} abonado={abonado} />}
        </div>
        <div className="mf entre">
          {cancelada ? (
            <button className="btn" onClick={() => ir("reactivar")}>
              Reactivar reserva
            </button>
          ) : (
            <button className="btn borde-peligro" onClick={() => ir("cancelar")}>
              Cancelar reserva
            </button>
          )}
          <span className="acciones-res">
            {cancelada
              ? r.montoDevuelto !== null &&
                r.montoPagado > 0 && (
                  <button className="btn" onClick={() => ir("reparto")}>
                    Corregir reparto
                  </button>
                )
              : (
                  <button className="btn" onClick={() => ir("fechas")}>
                    Corregir fechas
                  </button>
                )}
            <button className="btn primary" onClick={() => ir("editar")}>
              Editar reserva
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}

function FormularioAbono({ r, saldo, abonado }: { r: Reserva; saldo: number; abonado: (mensaje: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [monto, setMonto] = useState("");
  const [error, setError] = useState("");
  const [enviando, iniciar] = useTransition();
  const [errorFatal, setErrorFatal] = useState(false);
  const n = Number(monto) || 0;

  if (!abierto) {
    return (
      <div>
        <button className="btn" onClick={() => setAbierto(true)}>
          + Registrar abono
        </button>
      </div>
    );
  }

  const guardar = () => {
    if (!(n > 0)) return setError("El abono debe ser mayor a 0.");
    if (n > saldo) return setError("El abono no puede superar el saldo pendiente.");
    setError("");
    iniciar(async () => {
      let res;
      try {
        res = await registrarAbono(r.id, n);
      } catch {
        setErrorFatal(true);
        return;
      }
      if (res.ok) {
        setAbierto(false);
        setMonto("");
        abonado(`Abono registrado: ${formatoPesos(n)}`);
      } else setError(res.mensaje);
    });
  };

  return (
    <div className="abono">
      <label>
        Monto del abono
        <input
          inputMode="numeric"
          placeholder="Solo números"
          value={monto}
          autoFocus
          onChange={(e) => {
            setMonto(e.target.value.replace(/\D/g, ""));
            setError("");
          }}
          onKeyDown={(e) => e.key === "Enter" && !enviando && !errorFatal && guardar()}
          className={error ? "invalid" : ""}
        />
        {error && <small className="err">{error}</small>}
      </label>
      {errorFatal && <ErrorConexion que="el abono se registró" />}
      <div className="abono-info">
        <button type="button" className="btn" onClick={() => (setMonto(String(saldo)), setError(""))}>
          Pagó el saldo ({formatoPesos(saldo)})
        </button>
        {n > 0 && n <= saldo && <span>Nuevo saldo: <b>{formatoPesos(saldo - n)}</b></span>}
      </div>
      <div className="abono-acciones">
        <button className="btn" onClick={() => (setAbierto(false), setMonto(""), setError(""))} disabled={enviando}>
          Cancelar
        </button>
        <button className="btn primary" onClick={guardar} disabled={enviando || errorFatal}>
          {enviando ? "Guardando…" : "Guardar abono"}
        </button>
      </div>
    </div>
  );
}
