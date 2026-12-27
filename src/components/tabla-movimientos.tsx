"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { actualizarMovimiento, eliminarMovimiento, type MovimientoInput } from "@/app/(app)/caja/actions";
import { useAviso } from "@/components/aviso";
import type { Item } from "@/lib/catalogos";
import { movConSocio, movEntra } from "@/lib/cuadre";
import { formatoFecha, formatoPesos } from "@/lib/fechas";
import type { Movimiento } from "@/lib/movimientos";

type Campo = "fecha" | "tipo" | "socio" | "cuenta" | "monto" | "nota";
const CAMPOS: Campo[] = ["fecha", "tipo", "socio", "cuenta", "monto", "nota"];

type Props = { filas: Movimiento[]; tipos: Item[]; cuentas: Item[]; socios: Item[] };

export function TablaMovimientos({ filas, tipos, cuentas, socios }: Props) {
  const [editando, setEditando] = useState<{ id: string; campo: Campo } | null>(null);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [aviso, mostrar] = useAviso();
  const [, iniciar] = useTransition();

  if (filas.length === 0) return <div className="vacio">No hay movimientos con estos filtros.</div>;

  const borrar = (id: string) =>
    iniciar(async () => {
      const r = await eliminarMovimiento(id);
      setConfirmando(null);
      mostrar(r.ok ? "Movimiento eliminado" : r.mensaje);
    });

  return (
    <>
      <div className="tabla">
        <table className="edit" style={{ minWidth: 900 }}>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Tipo</th>
              <th>Socio</th>
              <th>Cuenta</th>
              <th className="r">Monto</th>
              <th>Nota</th>
              <th aria-label="Acciones" />
            </tr>
          </thead>
          <tbody>
            {filas.map((m) => (
              <tr key={m.id}>
                {CAMPOS.map((campo) => (
                  <Celda
                    key={campo}
                    mov={m}
                    campo={campo}
                    tipos={tipos}
                    cuentas={cuentas}
                    socios={socios}
                    activa={editando?.id === m.id && editando.campo === campo}
                    editar={() => setEditando({ id: m.id, campo })}
                    salir={() => setEditando(null)}
                    guardado={() => mostrar("Movimiento actualizado")}
                  />
                ))}
                <td className="acciones">
                  {m.reservaId ? (
                    <Link className="btn ghost" href={`/reservas?abrir=${m.reservaId}`} title="Abre la reserva cancelada para corregir su reparto">
                      Ver reserva
                    </Link>
                  ) : confirmando === m.id ? (
                    <span className="confirma">
                      ¿Eliminar?
                      <button className="btn peligro" onClick={() => borrar(m.id)}>
                        Sí
                      </button>
                      <button className="btn" onClick={() => setConfirmando(null)}>
                        No
                      </button>
                    </span>
                  ) : (
                    <button className="btn ghost" onClick={() => setConfirmando(m.id)} aria-label={`Eliminar movimiento ${m.tipo}`}>
                      Eliminar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {aviso}
    </>
  );
}

function Celda({
  mov, campo, tipos, cuentas, socios, activa, editar, salir, guardado,
}: {
  mov: Movimiento;
  campo: Campo;
  tipos: Item[];
  cuentas: Item[];
  socios: Item[];
  activa: boolean;
  editar: () => void;
  salir: () => void;
  guardado: () => void;
}) {
  const [error, setError] = useState("");
  const [enviando, iniciar] = useTransition();
  const cancelado = useRef(false);
  const yaEnvio = useRef(false);
  const derecha = campo === "monto" ? "r" : "";
  const entra = movEntra(mov.tipoId);

  // El socio solo aplica a devolución y aporte.
  if (campo === "socio" && !movConSocio(mov.tipoId)) return <td className="tenue">No aplica</td>;

  // Ingreso de una cancelación: tipo y monto salen del reparto de la reserva y solo cambian con
  // «Corregir reparto» en ella (la base también lo impide). Fecha, cuenta y nota sí se editan aquí.
  if (mov.reservaId && (campo === "tipo" || campo === "monto")) {
    const fijo = "Sale del reparto de una reserva cancelada: cámbialo con «Corregir reparto» en la reserva.";
    return campo === "tipo" ? (
      <td title={fijo}>
        <span className={`tipo-chip ${entra ? "entra" : "sale"}`}>{mov.tipo}</span>
        <br />
        <Link className="lig-chip" href={`/reservas?abrir=${mov.reservaId}`}>
          🔗 Cancelación de reserva · Corregir reparto
        </Link>
      </td>
    ) : (
      <td className="r" title={fijo}>
        <b className="pos">+ {formatoPesos(mov.monto)}</b> <span aria-label="Monto fijo">🔒</span>
      </td>
    );
  }

  if (!activa) {
    let valor: React.ReactNode;
    if (campo === "fecha") valor = formatoFecha(mov.fecha);
    else if (campo === "tipo") valor = <span className={`tipo-chip ${entra ? "entra" : "sale"}`}>{mov.tipo}</span>;
    else if (campo === "socio") valor = mov.socio;
    else if (campo === "cuenta") valor = mov.cuenta;
    else if (campo === "monto") valor = <b className={entra ? "pos" : "neg"}>{entra ? "+ " : "− "}{formatoPesos(mov.monto)}</b>;
    else valor = mov.nota || <span className="tenue">Sin nota</span>;
    return (
      <td
        className={`editable ${derecha}`}
        tabIndex={0}
        onClick={editar}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), editar())}
      >
        {valor}
      </td>
    );
  }

  // Tipo: si la fila no tiene socio, los tipos que lo piden se ofrecen ya con cada socio
  // («Devolución a socio · Nelson»), para que el cambio nunca quede sin socio.
  const opcionesTipo = tipos.flatMap((t) =>
    movConSocio(t.id) && mov.socioId === null
      ? socios.map((s) => ({ valor: `${t.id}:${s.id}`, texto: `${t.nombre} · ${s.nombre}` }))
      : [{ valor: String(t.id), texto: t.nombre }],
  );

  const inicial =
    campo === "fecha" ? mov.fecha
    : campo === "tipo" ? String(mov.tipoId)
    : campo === "socio" ? String(mov.socioId ?? "")
    : campo === "cuenta" ? String(mov.cuentaId)
    : campo === "monto" ? String(mov.monto)
    : (mov.nota ?? "");

  const guardar = (crudo: string) => {
    if (cancelado.current || yaEnvio.current) return;
    let cambio: Partial<MovimientoInput>;
    if (campo === "fecha") {
      if (!crudo) return setError("Elige la fecha.");
      cambio = { fecha: crudo };
    } else if (campo === "tipo") {
      const [t, s] = crudo.split(":").map(Number);
      cambio = s ? { tipoId: t, socioId: s } : { tipoId: t };
    } else if (campo === "socio") {
      cambio = { socioId: Number(crudo) };
    } else if (campo === "cuenta") {
      cambio = { cuentaId: Number(crudo) };
    } else if (campo === "monto") {
      const n = Number(crudo.replace(/\D/g, ""));
      if (!(n > 0)) return setError("El monto debe ser mayor a 0.");
      cambio = { monto: n };
    } else {
      cambio = { nota: crudo };
    }
    if (crudo.trim() === inicial.trim()) return salir();
    yaEnvio.current = true;
    iniciar(async () => {
      const r = await actualizarMovimiento(mov.id, cambio);
      if (r.ok) {
        salir();
        guardado();
      } else {
        yaEnvio.current = false;
        setError(r.mensaje);
      }
    });
  };

  const alTeclear = (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      guardar(e.currentTarget.value);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      cancelado.current = true;
      salir();
    }
  };

  const comunes = {
    autoFocus: true,
    defaultValue: inicial,
    disabled: enviando,
    onKeyDown: alTeclear,
    onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLSelectElement>) => guardar(e.currentTarget.value),
    "aria-invalid": !!error,
    className: error ? "invalid" : "",
  };
  const conSelect = (opciones: { valor: string; texto: string }[], etiqueta: string) => (
    <select {...comunes} aria-label={etiqueta} onChange={(e) => guardar(e.currentTarget.value)}>
      {opciones.map((o) => (
        <option key={o.valor} value={o.valor}>
          {o.texto}
        </option>
      ))}
    </select>
  );

  return (
    <td className={`editando ${derecha}`}>
      {campo === "tipo" ? (
        <>
          {conSelect(opcionesTipo, "Tipo de movimiento")}
          {mov.socioId !== null && <small className="ayuda" style={{ margin: 0 }}>Si eliges un tipo sin socio, el socio se borra.</small>}
        </>
      ) : campo === "socio" ? (
        conSelect(socios.map((s) => ({ valor: String(s.id), texto: s.nombre })), "Socio")
      ) : campo === "cuenta" ? (
        conSelect(cuentas.map((c) => ({ valor: String(c.id), texto: c.nombre })), "Cuenta")
      ) : (
        <input
          {...comunes}
          aria-label={campo === "fecha" ? "Fecha" : campo === "monto" ? "Monto" : "Nota"}
          type={campo === "fecha" ? "date" : "text"}
          inputMode={campo === "monto" ? "numeric" : undefined}
          maxLength={campo === "nota" ? 200 : undefined}
          placeholder={campo === "nota" ? "Nota (opcional)" : undefined}
          style={campo === "monto" ? { textAlign: "right" } : undefined}
        />
      )}
      {error && <small className="err">{error}</small>}
    </td>
  );
}
