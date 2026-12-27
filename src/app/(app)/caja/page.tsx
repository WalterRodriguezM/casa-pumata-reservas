import { Suspense } from "react";
import { FiltrosCaja } from "@/components/filtros-caja";
import { BotonNuevoMovimiento } from "@/components/modal-movimiento";
import { Paginacion } from "@/components/paginacion";
import { TablaMovimientos } from "@/components/tabla-movimientos";
import { formatoPesos, formatoPesosSigno, hoyColombia, listaEnteros, rangosDeMeses } from "@/lib/fechas";
import { anioMasAntiguoMovimientos, catalogosMovimientos, listarMovimientos, prestamoPendienteAna } from "@/lib/movimientos";

type Busqueda = Promise<Record<string, string | string[] | undefined>>;

const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const entero = (v: string) => (/^\d+$/.test(v) ? Number(v) : null);

export default async function CajaPage({ searchParams }: { searchParams: Busqueda }) {
  const sp = await searchParams;
  const hoy = hoyColombia();
  const anioActual = Number(hoy.slice(0, 4));
  const anioParam = uno(sp.anio);
  const mesParam = uno(sp.mes);

  // Sin parámetros: el año actual completo. anio=todos: sin filtro de fecha.
  const aniosParam = anioParam === "todos" ? null : listaEnteros(anioParam, 1900, 2999);
  const aniosSel = aniosParam === null ? null : aniosParam.length ? aniosParam : [anioActual];
  const meses = listaEnteros(mesParam, 1, 12);
  const rangos = aniosSel === null ? null : rangosDeMeses(aniosSel, meses);
  const tipoId = entero(uno(sp.tipo));
  const cuentaId = entero(uno(sp.cuenta));
  const pagina = Math.max(1, entero(uno(sp.pagina)) ?? 1);

  const [cats, primerAnio, pendienteAna, { filas, total, entradas, salidas, extras, paginas }] = await Promise.all([
    catalogosMovimientos(),
    anioMasAntiguoMovimientos(),
    prestamoPendienteAna(),
    listarMovimientos({ rangos, tipoId, cuentaId, pagina }),
  ]);
  const anios: number[] = [];
  for (let a = anioActual + 1; a >= Math.min(primerAnio ?? anioActual, anioActual - 1); a--) anios.push(a);

  const params: Record<string, string | undefined> = {
    anio: anioParam || undefined,
    mes: mesParam || undefined,
    tipo: tipoId ? String(tipoId) : undefined,
    cuenta: cuentaId ? String(cuentaId) : undefined,
  };

  return (
    <div className="wrap estrecho">
      <header className="topbar">
        <h1>
          <small>Registro</small>Caja
        </h1>
        <BotonNuevoMovimiento tipos={cats.tipos} cuentas={cats.cuentas} socios={cats.socios} hoy={hoy} />
      </header>
      <section className="panel">
        <p className="ayuda" style={{ marginTop: 0 }}>
          Entradas y salidas de caja que no son reservas ni gastos: préstamos y abonos de Ana, devoluciones y aportes de
          socios, e ingresos extra.
        </p>
        <Suspense>
          <FiltrosCaja tipos={cats.tipos} cuentas={cats.cuentas} anios={anios} anioActual={anioActual} />
        </Suspense>
        <div className="chips-info">
          <span>
            Préstamo pendiente de Ana a hoy: <b>{formatoPesos(pendienteAna)}</b>
          </span>
          <span>
            Ingresos extra del filtro: <b>{formatoPesos(extras)}</b>
          </span>
        </div>
        <p className="ayuda" style={{ marginTop: 14 }}>
          <b>Edita directo en la tabla:</b> haz clic en una celda, cambia el valor y presiona <kbd>Enter</kbd> (o elige una
          opción de la lista). <kbd>Esc</kbd> cancela.
        </p>
        <TablaMovimientos filas={filas} tipos={cats.tipos} cuentas={cats.cuentas} socios={cats.socios} />
        <div className="pie">
          <span>
            {total} {total === 1 ? "movimiento" : "movimientos"} · más recientes primero
          </span>
          <span className="total-gastos">
            Entradas <b className="pos">{formatoPesos(entradas)}</b> · Salidas <b className="neg">{formatoPesos(salidas)}</b> · Neto{" "}
            <b>{formatoPesosSigno(entradas - salidas)}</b>
          </span>
        </div>
        <Paginacion ruta="/caja" params={params} pagina={pagina} paginas={paginas} />
      </section>
    </div>
  );
}
