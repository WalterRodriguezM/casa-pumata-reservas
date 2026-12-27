"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Item } from "@/lib/catalogos";
import { MESES } from "@/lib/fechas";
import { SeleccionMultiple } from "@/components/seleccion-multiple";

type Props = { tipos: Item[]; cuentas: Item[]; anios: number[]; anioActual: number };

// Sin parámetros = el año actual completo. `anio=todos` quita el filtro de fecha.
// Año y mes admiten varios valores separados por coma, como en Gastos.
export function FiltrosCaja({ tipos, cuentas, anios, anioActual }: Props) {
  const router = useRouter();
  const ruta = usePathname();
  const params = useSearchParams();

  const anioParam = params.get("anio");
  const lista = (v: string | null) => (!v || v === "todos" ? [] : v.split(","));
  const aniosSel = anioParam === null ? [String(anioActual)] : lista(anioParam);
  const meses = lista(params.get("mes"));

  const ir = (cambio: Record<string, string>) => {
    const nuevo = new URLSearchParams(params.toString());
    nuevo.set("anio", aniosSel.join(",") || "todos");
    for (const [k, v] of Object.entries(cambio)) {
      if (v) nuevo.set(k, v);
      else nuevo.delete(k);
    }
    nuevo.delete("pagina");
    router.replace(`${ruta}?${nuevo.toString()}`);
  };

  const hayFiltros = ["anio", "mes", "tipo", "cuenta"].some((k) => params.get(k));

  return (
    <div className="filtros alineados cols f4">
      <SeleccionMultiple
        etiqueta="Año"
        todos="Todos"
        plural="años"
        opciones={anios.map((a) => ({ valor: String(a), nombre: String(a) }))}
        valor={aniosSel}
        cambiar={(v) => ir({ anio: v.join(",") || "todos" })}
      />
      <SeleccionMultiple
        etiqueta="Mes"
        clase="abre-izq"
        todos="Todos"
        plural="meses"
        opciones={MESES.map((m, i) => ({ valor: String(i + 1), nombre: m.charAt(0).toUpperCase() + m.slice(1), corto: m.charAt(0).toUpperCase() + m.slice(1, 3) }))}
        valor={meses}
        cambiar={(v) => ir({ mes: v.join(",") })}
        deshabilitado={aniosSel.length === 0}
      />
      <label>
        Tipo
        <select value={params.get("tipo") ?? ""} onChange={(e) => ir({ tipo: e.target.value })}>
          <option value="">Todos</option>
          {tipos.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nombre}
            </option>
          ))}
        </select>
      </label>
      <label>
        Cuenta
        <select value={params.get("cuenta") ?? ""} onChange={(e) => ir({ cuenta: e.target.value })}>
          <option value="">Todas</option>
          {cuentas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>
      </label>
      {hayFiltros && (
        <button className="btn ghost reiniciar" onClick={() => router.replace(ruta)}>
          Año actual
        </button>
      )}
    </div>
  );
}
