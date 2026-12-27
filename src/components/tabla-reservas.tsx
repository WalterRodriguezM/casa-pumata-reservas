"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAviso } from "@/components/aviso";
import { ChipEstado } from "@/components/chip-estado";
import { ReservaModal } from "@/components/detalle-reserva";
import type { Catalogos } from "@/lib/catalogos";
import { formatoFecha, formatoPesos } from "@/lib/fechas";
import type { Reserva } from "@/lib/reservas";

// `inicial`: reserva que se abre al cargar (aunque no esté en esta página del listado).
export function TablaReservas({ filas, catalogos, inicial = null }: { filas: Reserva[]; catalogos: Catalogos; inicial?: Reserva | null }) {
  const [abiertaId, setAbiertaId] = useState<string | null>(inicial?.id ?? null);
  const [aviso, mostrar] = useAviso();
  const router = useRouter();
  const abierta = filas.find((f) => f.id === abiertaId) ?? (inicial?.id === abiertaId ? inicial : null);
  const cerrar = () => {
    setAbiertaId(null);
    // Quita ?abrir= de la dirección para que recargar no vuelva a abrirla.
    if (inicial && abiertaId === inicial.id) {
      const u = new URL(window.location.href);
      u.searchParams.delete("abrir");
      router.replace(u.pathname + u.search, { scroll: false });
    }
  };

  const modal = abierta && (
    <ReservaModal key={abierta.id} reserva={abierta} catalogos={catalogos} cerrar={cerrar} guardada={mostrar} />
  );
  if (filas.length === 0)
    return (
      <>
        <div className="vacio">Ninguna reserva coincide con los filtros.</div>
        {modal}
        {aviso}
      </>
    );

  return (
    <>
      <div className="tabla">
        <table>
          <thead>
            <tr>
              <th>Huésped</th>
              <th>Entrada</th>
              <th>Salida</th>
              <th className="r">Personas</th>
              <th className="r">Costo</th>
              <th>Estado</th>
              <th>Origen</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((r) => (
              <tr
                key={r.id}
                className="fila-click"
                tabIndex={0}
                onClick={() => setAbiertaId(r.id)}
                onKeyDown={(e) => e.key === "Enter" && setAbiertaId(r.id)}
              >
                <td className="nom">{r.huesped.nombre}</td>
                <td>{formatoFecha(r.checkin)}</td>
                <td>{formatoFecha(r.checkout)}</td>
                <td className="r">{r.numeroHuespedes}</td>
                <td className="r">{formatoPesos(r.montoTotal)}</td>
                <td>
                  <ChipEstado estado={r.estado} />
                </td>
                <td>{r.origen}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal}
      {aviso}
    </>
  );
}
