"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Item } from "@/lib/catalogos";
import { MESES } from "@/lib/fechas";
import { SeleccionMultiple } from "@/components/seleccion-multiple";

const lista = (v: string | null) => (v ? v.split(",") : []);

// Año y mes filtran por el check-in; sin año elegido no hay filtro de fecha.
export function FiltrosReservas({ origenes, estados, anios }: { origenes: Item[]; estados: Item[]; anios: number[] }) {
  const router = useRouter();
  const ruta = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const primera = useRef(true);

  const ir = (cambio: Record<string, string>) => {
    const nuevo = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(cambio)) {
      if (v) nuevo.set(k, v);
      else nuevo.delete(k);
    }
    nuevo.delete("pagina");
    const s = nuevo.toString();
    router.replace(s ? `${ruta}?${s}` : ruta);
  };

  // La búsqueda por nombre espera a que dejes de escribir.
  useEffect(() => {
    if (primera.current) {
      primera.current = false;
      return;
    }
    const t = setTimeout(() => ir({ q: q.trim() }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const aniosSel = lista(params.get("anio"));
  const meses = lista(params.get("mes"));
  const hayFiltros = !!(q || params.get("origen") || params.get("estado") || aniosSel.length || meses.length);

  return (
    <div className="filtros alineados cols f5">
      <label className="ancho">
        Huésped
        <input type="search" placeholder="Buscar por nombre…" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <SeleccionMultiple
        etiqueta="Año"
        todos="Todos"
        plural="años"
        opciones={anios.map((a) => ({ valor: String(a), nombre: String(a) }))}
        valor={aniosSel}
        cambiar={(v) => ir(v.length ? { anio: v.join(",") } : { anio: "", mes: "" })}
      />
      <SeleccionMultiple
        etiqueta="Mes de check-in"
        clase="abre-izq"
        todos="Todos"
        plural="meses"
        opciones={MESES.map((m, i) => ({ valor: String(i + 1), nombre: m.charAt(0).toUpperCase() + m.slice(1), corto: m.charAt(0).toUpperCase() + m.slice(1, 3) }))}
        valor={meses}
        cambiar={(v) => ir({ mes: v.join(",") })}
        deshabilitado={aniosSel.length === 0}
      />
      <label>
        Origen
        <select value={params.get("origen") ?? ""} onChange={(e) => ir({ origen: e.target.value })}>
          <option value="">Todos</option>
          {origenes.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nombre}
            </option>
          ))}
        </select>
      </label>
      <label>
        Estado
        <select value={params.get("estado") ?? ""} onChange={(e) => ir({ estado: e.target.value })}>
          <option value="">Todos</option>
          {estados.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nombre}
            </option>
          ))}
        </select>
      </label>
      {hayFiltros && (
        <button
          className="btn ghost reiniciar"
          onClick={() => {
            setQ("");
            router.replace(ruta);
          }}
        >
          Limpiar
        </button>
      )}
    </div>
  );
}
