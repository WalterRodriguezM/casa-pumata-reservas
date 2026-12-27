"use client";

import { useRef, useState, useTransition } from "react";
import { crearMovimiento } from "@/app/(app)/caja/actions";
import { useAviso } from "@/components/aviso";
import type { Item } from "@/lib/catalogos";
import { MOV, movConSocio, movEntra } from "@/lib/cuadre";
import { formatoPesos } from "@/lib/fechas";

type Props = { tipos: Item[]; cuentas: Item[]; socios: Item[]; hoy: string };

// Texto corto bajo cada tipo y qué pasa al guardarlo.
const RESUMEN: Record<number, string> = {
  [MOV.PRESTAMO_ANA]: "Sale de caja",
  [MOV.ABONO_ANA]: "Entra a caja",
  [MOV.DEVOLUCION]: "Sale de caja",
  [MOV.APORTE]: "Entra a caja",
  [MOV.INGRESO_EXTRA]: "Entra a caja y a la utilidad",
};
export const EFECTO: Record<number, string> = {
  [MOV.PRESTAMO_ANA]: "Sale de caja y suma a lo que Ana debe. No toca las comisiones.",
  [MOV.ABONO_ANA]: "Entra a caja y baja lo que Ana debe.",
  [MOV.DEVOLUCION]: "Sale de caja y baja el saldo del socio: la casa le debe menos.",
  [MOV.APORTE]: "Entra a caja y sube el saldo del socio: la casa le debe más.",
  [MOV.INGRESO_EXTRA]: "Entra a caja y a la utilidad, que se reparte entre los socios. No genera comisión de Ana.",
};
export const etiquetaCuenta = (tipoId: number | null) =>
  tipoId === null ? "Cuenta" : movEntra(tipoId) ? "¿A qué cuenta entró?" : "¿De qué cuenta salió?";

export function BotonNuevoMovimiento(props: Props) {
  const [abierto, setAbierto] = useState(false);
  const [aviso, mostrar] = useAviso();
  return (
    <>
      <button className="btn primary" onClick={() => setAbierto(true)}>
        + Registrar movimiento
      </button>
      {abierto && (
        <ModalMovimiento
          {...props}
          cerrar={() => setAbierto(false)}
          creado={(m, cerrar) => {
            if (cerrar) setAbierto(false);
            mostrar(m);
          }}
        />
      )}
      {aviso}
    </>
  );
}

function ModalMovimiento({
  tipos, cuentas, socios, hoy, cerrar, creado,
}: Props & { cerrar: () => void; creado: (mensaje: string, cerrar: boolean) => void }) {
  const [tipoId, setTipoId] = useState<number | null>(null);
  const [fecha, setFecha] = useState(hoy);
  const [monto, setMonto] = useState("");
  const [socioId, setSocioId] = useState("");
  const [cuentaId, setCuentaId] = useState("");
  const [nota, setNota] = useState("");
  const [errores, setErrores] = useState<{ tipo?: string; fecha?: string; monto?: string; socio?: string; cuenta?: string; envio?: string }>({});
  const [enviando, iniciar] = useTransition();
  const [ultimo, setUltimo] = useState<string | null>(null);
  const primero = useRef<HTMLButtonElement>(null);
  const conSocio = tipoId !== null && movConSocio(tipoId);

  const guardar = (nuevo: boolean) => {
    setUltimo(null);
    const e = {
      tipo: tipoId === null ? "Elige el tipo de movimiento." : undefined,
      fecha: fecha ? undefined : "Elige la fecha.",
      monto: Number(monto) > 0 ? undefined : "El monto debe ser mayor a 0.",
      socio: !conSocio || socioId ? undefined : "Elige el socio.",
      cuenta: cuentaId ? undefined : tipoId !== null && movEntra(tipoId) ? "Elige a qué cuenta entró la plata." : "Elige de qué cuenta salió la plata.",
    };
    setErrores(e);
    if (tipoId === null || e.fecha || e.monto || e.socio || e.cuenta) return;
    iniciar(async () => {
      const r = await crearMovimiento({
        fecha,
        tipoId,
        socioId: conSocio ? Number(socioId) : null,
        cuentaId: Number(cuentaId),
        monto: Number(monto),
        nota,
      });
      if (r.ok) {
        const tipo = tipos.find((t) => t.id === tipoId)?.nombre ?? "";
        const quien = conSocio ? ` · ${socios.find((s) => s.id === Number(socioId))?.nombre ?? ""}` : "";
        const mensaje = `Movimiento registrado: ${tipo}${quien} · ${formatoPesos(Number(monto))}`;
        if (!nuevo) return creado(mensaje, true);
        // Conserva tipo, fecha, socio y cuenta; limpia lo que cambia de un movimiento a otro.
        setMonto("");
        setNota("");
        setErrores({});
        setUltimo(mensaje);
        creado(mensaje, false);
        primero.current?.focus();
      } else setErrores({ envio: r.mensaje });
    });
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && cerrar()}>
      <div className="modal modal-chico" role="dialog" aria-modal="true" aria-labelledby="mov-titulo" onKeyDown={(e) => e.key === "Escape" && cerrar()}>
        <div className="mh">
          <h3 id="mov-titulo">Registrar movimiento</h3>
          <button className="btn ghost" onClick={cerrar} aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div className="mb">
          {errores.envio && <div className="alert" role="alert">{errores.envio}</div>}
          {ultimo && !errores.envio && <div className="ok-msg" role="status">✔ {ultimo}. Puedes registrar otro.</div>}
          <div>
            <span className="ayuda" style={{ fontWeight: 500 }}>Tipo *</span>
            <div className={`seg seg-mov ${errores.tipo ? "invalid" : ""}`}>
              {tipos.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  ref={i === 0 ? primero : undefined}
                  autoFocus={i === 0}
                  aria-pressed={tipoId === t.id}
                  onClick={() => {
                    setTipoId(t.id);
                    if (!movConSocio(t.id)) setSocioId("");
                  }}
                >
                  {t.nombre}
                  <small>{RESUMEN[t.id] ?? ""}</small>
                </button>
              ))}
            </div>
            {errores.tipo && <small className="err">{errores.tipo}</small>}
          </div>
          <div className="row">
            <label>
              Fecha *
              <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={errores.fecha ? "invalid" : ""} />
              {errores.fecha ? <small className="err">{errores.fecha}</small> : <small className="ayuda" style={{ margin: 0 }}>Puede ser una fecha pasada.</small>}
            </label>
            <label>
              Monto *
              <input
                inputMode="numeric"
                placeholder="Solo números"
                value={monto}
                onChange={(e) => setMonto(e.target.value.replace(/\D/g, ""))}
                className={errores.monto ? "invalid" : ""}
              />
              {errores.monto && <small className="err">{errores.monto}</small>}
            </label>
          </div>
          {conSocio ? (
            <label>
              Socio *
              <select value={socioId} onChange={(e) => setSocioId(e.target.value)} className={errores.socio ? "invalid" : ""}>
                <option value="">Elige un socio…</option>
                {socios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
              {errores.socio && <small className="err">{errores.socio}</small>}
            </label>
          ) : (
            tipoId !== null && <div className="nota-campo">Socio: no aplica para este tipo.</div>
          )}
          <label>
            {etiquetaCuenta(tipoId)} *
            <select value={cuentaId} onChange={(e) => setCuentaId(e.target.value)} className={errores.cuenta ? "invalid" : ""}>
              <option value="">Elige una cuenta…</option>
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
            {errores.cuenta && <small className="err">{errores.cuenta}</small>}
          </label>
          <label>
            Nota (opcional)
            <textarea rows={2} maxLength={200} placeholder="Ej.: primer abono, saldo inicial…" value={nota} onChange={(e) => setNota(e.target.value)} />
          </label>
          {tipoId !== null && <small className="ayuda" style={{ margin: 0 }}>{EFECTO[tipoId]}</small>}
        </div>
        <div className="mf">
          <button className="btn" onClick={cerrar} disabled={enviando}>
            Cancelar
          </button>
          <button className="btn" onClick={() => guardar(true)} disabled={enviando}>
            Guardar y nuevo
          </button>
          <button className="btn primary" onClick={() => guardar(false)} disabled={enviando}>
            {enviando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}
