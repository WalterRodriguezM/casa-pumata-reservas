"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  cancelarReserva,
  corregirFechas,
  corregirReparto,
  ocupacionSin,
  reactivarReserva,
  retencionDe,
  type ResultadoAccion,
} from "@/app/(app)/reservas/actions";
import { ErrorConexion } from "@/components/error-conexion";
import { GrillaMes, LeyendaCalendario } from "@/components/grilla-mes";
import { cambioFechas, efectoReactivar, errorReparto, primerCruce, retenidoDe, type Reparto } from "@/lib/cancelacion";
import type { Catalogos } from "@/lib/catalogos";
import { MESES, desdeIso, diferenciaDias, formatoFecha, formatoPesos } from "@/lib/fechas";
import { crearOcupacion } from "@/lib/ocupacion";
import type { Reserva } from "@/lib/reservas";

type Base = { r: Reserva; volver: () => void; listo: (mensaje: string) => void };

const noches = (n: number) => `${n} ${n === 1 ? "noche" : "noches"}`;
const soloDigitos = (v: string) => v.replace(/\D/g, "");
const pct = (t: number) => `${Math.round(t * 100)} %`;

// Envío único: el botón queda bloqueado desde el clic hasta la respuesta, y si la conexión
// falla no se sabe si se guardó, así que tampoco deja reintentar sin recargar.
function useEnvio() {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorFatal, setErrorFatal] = useState(false);
  const enCurso = useRef(false);
  const enviar = async (accion: () => Promise<ResultadoAccion>, alTerminar: () => void) => {
    if (enCurso.current) return;
    enCurso.current = true;
    setEnviando(true);
    setError(null);
    let res: ResultadoAccion;
    try {
      res = await accion();
    } catch {
      setErrorFatal(true);
      setEnviando(false);
      return; // enCurso queda en true: no se reenvía sin recargar
    }
    enCurso.current = false;
    setEnviando(false);
    if (res.ok) alTerminar();
    else setError(res.mensaje);
  };
  return { enviando, error, errorFatal, enviar, bloqueado: enviando || errorFatal };
}

function Marco({
  titulo, volver, enviando, children, pie,
}: {
  titulo: string;
  volver: () => void;
  enviando: boolean;
  children: React.ReactNode;
  pie: React.ReactNode;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !enviando && volver();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [volver, enviando]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !enviando && volver()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="acc-titulo">
        <div className="mh">
          <h3 id="acc-titulo">{titulo}</h3>
          <button className="btn ghost" onClick={volver} disabled={enviando} aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div className="mb">{children}</div>
        <div className="mf entre">
          <button className="btn" onClick={volver} disabled={enviando}>
            Volver
          </button>
          {pie}
        </div>
      </div>
    </div>
  );
}

/* ================= Corregir fechas ================= */

export function CorregirFechas({ r, volver, listo, hoy, catalogos }: Base & { hoy: string; catalogos: Catalogos }) {
  const [otras, setOtras] = useState<Reserva[] | null>(null);
  const [errorCarga, setErrorCarga] = useState(false);
  const [rango, setRango] = useState<{ a: string; b: string } | null>({ a: r.checkin, b: r.checkout });
  const [pick, setPick] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [entiendo, setEntiendo] = useState(false);
  const ref = desdeIso(r.checkin);
  const [vista, setVista] = useState({ y: ref.getFullYear(), m: ref.getMonth() });
  const envio = useEnvio();

  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let vigente = true;
    ocupacionSin(r.id).then(
      (o) => vigente && (setOtras(o), setErrorCarga(false)),
      () => vigente && setErrorCarga(true),
    );
    return () => {
      vigente = false;
    };
  }, [r.id, intento]);
  const cargar = () => setIntento((n) => n + 1);

  const ocup = useMemo(() => crearOcupacion(otras ?? []), [otras]);
  // Al corregir se permiten fechas pasadas: solo cuenta que las noches estén libres.
  const libre = (d: string) => !ocup.nocheOcupada(d);
  const valido = (a: string, b: string) => a < b && !primerCruce(otras ?? [], r.id, a, b);

  const clic = (d: string) => {
    if (envio.bloqueado || !otras) return;
    setEntiendo(false);
    if (!pick) {
      if (!libre(d)) return;
      setRango(null);
      setPick(d);
      return;
    }
    if (d <= pick) {
      if (libre(d)) setPick(d);
      return;
    }
    if (!valido(pick, d)) return;
    setRango({ a: pick, b: d });
    setPick(null);
    setHover(null);
  };

  const prev = pick ? { a: pick, b: hover && hover > pick ? hover : pick } : rango;
  const prevValido = prev && prev.a < prev.b ? valido(prev.a, prev.b) : true;
  const cambio = rango ? cambioFechas(r, rango.a, rango.b, hoy) : null;
  const puede = !!rango && !!cambio && !cambio.sinCambios && (!cambio.pideConfirmar || entiendo) && !envio.bloqueado;

  const mover = (n: number) =>
    setVista((v) => {
      const d = new Date(v.y, v.m + n, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  const dia = (e: React.MouseEvent) => (e.target as HTMLElement).closest<HTMLElement>("[data-d]")?.dataset.d ?? null;

  const guardar = () => {
    if (!rango) return;
    envio.enviar(
      () => corregirFechas(r.id, rango.a, rango.b),
      () => listo(`Fechas corregidas: ${formatoFecha(rango.a)} → ${formatoFecha(rango.b)}`),
    );
  };

  return (
    <Marco
      titulo={`Corregir fechas · ${r.huesped.nombre}`}
      volver={volver}
      enviando={envio.enviando}
      pie={
        <button className="btn primary" onClick={guardar} disabled={!puede}>
          {envio.enviando ? "Guardando…" : "Guardar fechas"}
        </button>
      }
    >
      {envio.error && (
        <div className="alert" role="alert">
          {envio.error}
        </div>
      )}
      {envio.errorFatal && <ErrorConexion que="las fechas se guardaron" />}
      {errorCarga ? (
        <div className="alert" role="alert">
          No se pudo cargar el calendario.{" "}
          <button className="btn" onClick={cargar}>
            Reintentar
          </button>
        </div>
      ) : (
        <>
          <div className="calhead" style={{ margin: 0 }}>
            <b style={{ textTransform: "capitalize" }}>
              {MESES[vista.m]} {vista.y}
            </b>
            <div className="nav">
              <button className="btn" onClick={() => mover(-1)} aria-label="Mes anterior">←</button>
              <button className="btn" onClick={() => setVista({ y: ref.getFullYear(), m: ref.getMonth() })}>Actual</button>
              <button className="btn" onClick={() => mover(1)} aria-label="Mes siguiente">→</button>
            </div>
          </div>
          <LeyendaCalendario origenes={catalogos.origenes} />
          <div aria-busy={!otras}>
            <GrillaMes
              anio={vista.y}
              mes={vista.m}
              hoy={hoy}
              ocupacion={ocup}
              seleccion={prev}
              seleccionValida={prevValido}
              actual={{ a: r.checkin, b: r.checkout }}
              permitePasadas
              compacto
              libreHover
              onClick={(e) => {
                const d = dia(e);
                if (d) clic(d);
              }}
              onPointerOver={(e) => {
                const d = dia(e);
                if (pick && d) setHover(d);
              }}
            />
          </div>
          <small className="ayuda" style={{ margin: 0 }}>
            {!otras
              ? "Cargando reservas…"
              : pick
                ? `Entrada ${formatoFecha(pick)}. Ahora elige la salida.`
                : "Contorno punteado: fechas actuales. La salida puede ser el día en que entra otra reserva."}
          </small>
        </>
      )}

      <div className="cmp">
        <div>
          <small>Antes</small>
          <b>{formatoFecha(r.checkin)} → {formatoFecha(r.checkout)}</b>
          <span>{noches(diferenciaDias(r.checkin, r.checkout))}</span>
        </div>
        <div className={rango && !cambio?.sinCambios ? "nv" : ""}>
          <small>Después</small>
          {rango ? (
            <>
              <b>{formatoFecha(rango.a)} → {formatoFecha(rango.b)}</b>
              <span>{noches(diferenciaDias(rango.a, rango.b))}</span>
            </>
          ) : (
            <span>Elige la entrada y la salida</span>
          )}
        </div>
      </div>

      {cambio && !cambio.sinCambios && (cambio.cambianNoches || cambio.pideConfirmar) && (
        <div className="aviso" role="status">
          {cambio.cambianNoches && (
            <span>
              ⚠ <b>Cambian las noches ({cambio.nochesAntes} → {cambio.nochesDespues}).</b> El total sigue en{" "}
              {formatoPesos(r.montoTotal)}: ajústalo en «Editar reserva» si corresponde.
            </span>
          )}
          {cambio.mes && (
            <span>
              ⚠ <b>Cambia el mes del reporte:</b> pasa de {cambio.mes.antes} a {cambio.mes.despues} (los reportes
              usan el mes de entrada).
            </span>
          )}
          {cambio.tasa && (
            <span>
              ⚠ <b>Cambia la comisión de Ana:</b> {pct(cambio.tasa.antes)} → {pct(cambio.tasa.despues)} (
              {formatoPesos(cambio.tasa.comisionAntes)} → {formatoPesos(cambio.tasa.comisionDespues)}).
            </span>
          )}
          {cambio.pasadas && (
            <span>
              ⚠ <b>La entrada nueva es una fecha pasada.</b>
            </span>
          )}
          {cambio.pideConfirmar && (
            <label className="check">
              <input type="checkbox" checked={entiendo} onChange={(e) => setEntiendo(e.target.checked)} disabled={envio.bloqueado} />
              Entiendo estos cambios
            </label>
          )}
        </div>
      )}
      <small className="ayuda" style={{ margin: 0 }}>Huésped, montos, pagos y origen no cambian.</small>
    </Marco>
  );
}

/* ================= Reparto (cancelar y corregir) ================= */

type EstadoReparto = { devuelto: string; retenido: string; cuentaId: number; fecha: string };

function aReparto(e: EstadoReparto): Reparto {
  const retenido = Number(e.retenido || 0);
  return {
    devuelto: Number(e.devuelto || 0),
    retenido,
    cuentaId: retenido > 0 && e.cuentaId > 0 ? e.cuentaId : null,
    fecha: retenido > 0 ? e.fecha || null : null,
  };
}

function CamposReparto({
  pagado, v, set, catalogos, bloqueado,
}: {
  pagado: number;
  v: EstadoReparto;
  set: (v: EstadoReparto) => void;
  catalogos: Catalogos;
  bloqueado: boolean;
}) {
  const rep = aReparto(v);
  const suma = rep.devuelto + rep.retenido;
  const cuadra = suma === pagado;
  const error = v.devuelto !== "" || v.retenido !== "" ? errorReparto(pagado, rep) : null;
  return (
    <>
      <div className="row">
        <label>
          Devuelto al huésped *
          <input
            inputMode="numeric"
            placeholder="Solo números"
            value={v.devuelto}
            disabled={bloqueado}
            onChange={(e) => set({ ...v, devuelto: soloDigitos(e.target.value) })}
          />
        </label>
        <label>
          Se quedó la casa *
          <input
            inputMode="numeric"
            placeholder="Solo números"
            value={v.retenido}
            disabled={bloqueado}
            onChange={(e) => set({ ...v, retenido: soloDigitos(e.target.value) })}
          />
        </label>
      </div>
      <div className={`suma ${cuadra ? "ok" : "mal"}`}>
        <span>Suma</span>
        <b>
          {formatoPesos(suma)} de {formatoPesos(pagado)}
          {cuadra ? " ✓" : ""}
        </b>
      </div>
      {error && !error.startsWith("Elige") && <small className="err">{error}</small>}
      {rep.retenido > 0 && (
        <div className="retencion">
          <span>
            <b>Ingreso extra de {formatoPesos(rep.retenido)}</b> en Caja, ligado a esta reserva
          </span>
          <div className="row">
            <label>
              Fecha *
              <input type="date" value={v.fecha} disabled={bloqueado} onChange={(e) => set({ ...v, fecha: e.target.value })} />
            </label>
            <label>
              ¿A qué cuenta entró? *
              <select
                value={v.cuentaId}
                disabled={bloqueado}
                onChange={(e) => set({ ...v, cuentaId: Number(e.target.value) })}
                className={v.cuentaId ? "" : "invalid"}
              >
                <option value={0}>Elige una cuenta…</option>
                {catalogos.metodos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nombre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <small className="ayuda" style={{ margin: 0 }}>
            Cuenta en la utilidad del mes de esa fecha y se reparte 40/60. No genera comisión de Ana.
          </small>
        </div>
      )}
    </>
  );
}

export function CancelarReserva({ r, volver, listo, hoy, catalogos }: Base & { hoy: string; catalogos: Catalogos }) {
  const [v, set] = useState<EstadoReparto>({ devuelto: "", retenido: "", cuentaId: 0, fecha: hoy });
  const envio = useEnvio();
  const conPagos = r.montoPagado > 0;
  const rep = aReparto(v);
  const puede = !envio.bloqueado && (!conPagos || errorReparto(r.montoPagado, rep) === null);

  const cancelar = () =>
    envio.enviar(
      () => cancelarReserva(r.id, conPagos ? rep : { devuelto: 0, retenido: 0, cuentaId: null, fecha: null }),
      () => listo("Reserva cancelada: las fechas quedaron libres"),
    );

  return (
    <Marco
      titulo={`Cancelar reserva · ${r.huesped.nombre}`}
      volver={volver}
      enviando={envio.enviando}
      pie={
        <button className="btn peligro" onClick={cancelar} disabled={!puede}>
          {envio.enviando ? "Cancelando…" : conPagos ? "Cancelar reserva" : "Sí, cancelar"}
        </button>
      }
    >
      {envio.error && (
        <div className="alert" role="alert">
          {envio.error}
        </div>
      )}
      {envio.errorFatal && <ErrorConexion que="la reserva se canceló" />}
      <div className="chip" style={{ width: "fit-content" }}>
        <span>
          {formatoFecha(r.checkin)} → {formatoFecha(r.checkout)} · Pagado <b>{formatoPesos(r.montoPagado)}</b>
        </span>
      </div>
      {conPagos ? (
        <>
          <b>¿Qué pasó con lo pagado?</b>
          <CamposReparto pagado={r.montoPagado} v={v} set={set} catalogos={catalogos} bloqueado={envio.bloqueado} />
          <small className="ayuda" style={{ margin: 0 }}>
            Lo devuelto no entra a caja. La reserva conserva su pagado ({formatoPesos(r.montoPagado)}) y deja de contar
            en los reportes. Las fechas quedan libres.
          </small>
        </>
      ) : (
        <>
          <span>¿Cancelar la reserva de <b>{r.huesped.nombre}</b>?</span>
          <div className="nota-ok">No tiene pagos registrados: no hay nada que devolver ni registrar en Caja.</div>
          <small className="ayuda" style={{ margin: 0 }}>
            Las fechas quedan libres. Podrás reactivarla después si siguen libres.
          </small>
        </>
      )}
    </Marco>
  );
}

export function CorregirReparto({ r, volver, listo, hoy, catalogos }: Base & { hoy: string; catalogos: Catalogos }) {
  const retenidoAntes = retenidoDe(r.montoPagado, r.montoDevuelto) ?? 0;
  const [v, set] = useState<EstadoReparto>({
    devuelto: String(r.montoDevuelto ?? 0),
    retenido: String(retenidoAntes),
    cuentaId: 0,
    fecha: hoy,
  });
  const [cargado, setCargado] = useState(retenidoAntes === 0);
  const envio = useEnvio();

  // Fecha y cuenta actuales del ingreso ligado, para no cambiarlas sin querer.
  useEffect(() => {
    if (retenidoAntes === 0) return;
    retencionDe(r.id).then(
      (m) => {
        if (m) set((x) => ({ ...x, cuentaId: m.cuentaId, fecha: m.fecha }));
        setCargado(true);
      },
      () => setCargado(true),
    );
  }, [r.id, retenidoAntes]);

  const rep = aReparto(v);
  const sinCambios = rep.devuelto === (r.montoDevuelto ?? 0) && rep.retenido === retenidoAntes;
  const puede = cargado && !envio.bloqueado && !sinCambios && errorReparto(r.montoPagado, rep) === null;

  const guardar = () =>
    envio.enviar(
      () => corregirReparto(r.id, rep),
      () => listo("Reparto corregido"),
    );

  return (
    <Marco
      titulo={`Corregir reparto · ${r.huesped.nombre}`}
      volver={volver}
      enviando={envio.enviando}
      pie={
        <button className="btn primary" onClick={guardar} disabled={!puede}>
          {envio.enviando ? "Guardando…" : "Guardar reparto"}
        </button>
      }
    >
      {envio.error && (
        <div className="alert" role="alert">
          {envio.error}
        </div>
      )}
      {envio.errorFatal && <ErrorConexion que="el reparto se corrigió" />}
      <div className="cmp">
        <div>
          <small>Registrado</small>
          <span>Devuelto <b>{formatoPesos(r.montoDevuelto ?? 0)}</b></span>
          <span>Se quedó la casa <b>{formatoPesos(retenidoAntes)}</b></span>
        </div>
        <div>
          <small>Pagado</small>
          <b>{formatoPesos(r.montoPagado)}</b>
          <span>no cambia</span>
        </div>
      </div>
      <CamposReparto pagado={r.montoPagado} v={v} set={set} catalogos={catalogos} bloqueado={envio.bloqueado || !cargado} />
      <small className="ayuda" style={{ margin: 0 }}>
        El ingreso extra en Caja se ajusta al nuevo monto; si lo que se quedó la casa queda en $0, se borra.
      </small>
    </Marco>
  );
}

export function ReactivarReserva({ r, volver, listo }: Base) {
  const [estadoId, setEstadoId] = useState(2);
  const envio = useEnvio();
  const { pagadoNuevo, ingresoQueSeBorra } = efectoReactivar(r.montoPagado, r.montoDevuelto);

  const reactivar = () =>
    envio.enviar(
      () => reactivarReserva(r.id, estadoId),
      () => listo("Reserva reactivada"),
    );

  return (
    <Marco
      titulo={`Reactivar reserva · ${r.huesped.nombre}`}
      volver={volver}
      enviando={envio.enviando}
      pie={
        <button className="btn primary" onClick={reactivar} disabled={envio.bloqueado}>
          {envio.enviando ? "Reactivando…" : "Reactivar"}
        </button>
      }
    >
      {envio.error && (
        <div className="alert" role="alert">
          {envio.error}
        </div>
      )}
      {envio.errorFatal && <ErrorConexion que="la reserva se reactivó" />}
      <div className="chip" style={{ width: "fit-content" }}>
        {formatoFecha(r.checkin)} → {formatoFecha(r.checkout)}
      </div>
      {r.montoDevuelto !== null ? (
        <div className="aviso" role="status">
          <span>
            Al cancelar: pagó {formatoPesos(r.montoPagado)}, se devolvieron {formatoPesos(r.montoDevuelto)} y la casa se
            quedó {formatoPesos(ingresoQueSeBorra)}.
          </span>
          {ingresoQueSeBorra > 0 && (
            <span>
              ⚠ Se <b>borra el ingreso extra de {formatoPesos(ingresoQueSeBorra)}</b> en Caja.
            </span>
          )}
          <span>
            El pagado de la reserva queda en <b>{formatoPesos(pagadoNuevo)}</b>. Así ese dinero no cuenta dos veces.
          </span>
        </div>
      ) : (
        <div className="aviso" role="status">
          <span>
            Esta cancelación no tiene reparto registrado. El pagado sigue en <b>{formatoPesos(pagadoNuevo)}</b>.
          </span>
        </div>
      )}
      <div style={{ display: "grid", gap: 6 }}>
        <b>Queda como *</b>
        <div className="seg" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          {[
            { id: 1, nombre: "Pendiente" },
            { id: 2, nombre: "Confirmada" },
          ].map((e) => (
            <button
              key={e.id}
              type="button"
              aria-pressed={estadoId === e.id}
              disabled={envio.bloqueado}
              onClick={() => setEstadoId(e.id)}
            >
              {e.nombre}
            </button>
          ))}
        </div>
      </div>
      <small className="ayuda" style={{ margin: 0 }}>
        Si otra reserva ya tomó esas fechas, no se reactiva y no cambia nada.
      </small>
    </Marco>
  );
}
