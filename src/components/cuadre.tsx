import Link from "next/link";
import { formatoFecha, formatoPesosSigno as pesos } from "@/lib/fechas";
import { MOV, type MovimientoR, type calcularCuadre, type calcularSaldosAHoy } from "@/lib/cuadre";

type Cuadre = ReturnType<typeof calcularCuadre>;
type SaldosHoy = ReturnType<typeof calcularSaldosAHoy>;

function Barras({ filas, total }: { filas: { nombre: string; valor: number }[]; total: number }) {
  if (filas.length === 0) return <div className="vacio">Sin datos en este período.</div>;
  const max = filas[0].valor || 1;
  return (
    <div className="hb">
      {filas.map((f) => (
        <div key={f.nombre} className="hb-i">
          <span className="l" title={f.nombre}>{f.nombre}</span>
          <div className="b">
            <i style={{ width: `${(f.valor / max) * 100}%`, background: f.nombre.startsWith("Bolsillo de ") ? "var(--ing)" : "var(--gas)" }} />
          </div>
          <span className="n">
            {pesos(f.valor)}
            <small>{total ? Math.round((f.valor / total) * 100) : 0}%</small>
          </span>
        </div>
      ))}
    </div>
  );
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function VistaCuadre({ c, hoy, ana, etq }: { c: Cuadre; hoy: SaldosHoy; ana: MovimientoR[]; etq: string }) {
  const { A } = c;
  const totalCuentas = c.porCuenta.reduce((a, x) => a + x.valor, 0);
  const dif = c.comisionGenerada - c.comisionPagada;
  const porcentajes = c.porSocio.map((s) => `${Math.round(s.porcentaje)} % ${s.nombre}`).join(" · ");
  const nExtras = A.movimientos.filter((m) => m.tipoId === MOV.INGRESO_EXTRA).length;
  const nPagados = A.gastos.filter((g) => g.pagadoPor !== null).length;
  const netoSocios = c.aportes - c.devoluciones;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {/* Saldos a hoy: todo el historial, no depende del filtro */}
      <section className="hoy" aria-labelledby="hoy-titulo">
        <div className="hoy-h">
          <h2 id="hoy-titulo">Saldos a hoy</h2>
          <span className="hoy-etq">Todo el historial · no depende del filtro de año y mes</span>
        </div>
        <div className="hoy-grid">
          <div className="hoy-caja">
            <span className="t">Caja a hoy</span>
            <span className={`v ${hoy.caja < 0 ? "neg" : "pos"}`}>{pesos(hoy.caja)}</span>
            <span className="n">Lo que debería haber en caja</span>
          </div>
          {hoy.porSocio.map((s) => (
            <div key={s.id}>
              <span className="t">
                {s.nombre} · {Math.round(s.porcentaje)} %
              </span>
              <span className="v">{pesos(s.saldo)}</span>
              <span className="n">{s.saldo >= 0 ? "A favor: la casa le debe" : "Debe a la casa"}</span>
            </div>
          ))}
          <div>
            <span className="t">Préstamo de Ana</span>
            <span className="v">{pesos(hoy.prestamoAna)}</span>
            <span className="n">Pendiente: préstamos − abonos</span>
          </div>
          <div>
            <span className="t">Retiros por confirmar</span>
            <span className="v">{pesos(hoy.porConfirmar)}</span>
            <span className="n">Sin socio asignado</span>
          </div>
        </div>
        <p className="hoy-nota">
          Incluye anticipos de reservas futuras. Caja = saldos de los socios − retiros por confirmar − préstamo pendiente
          de Ana. Las reservas canceladas no cuentan.
        </p>
      </section>

      {/* Resultado del período */}
      <section className="panel">
        <div className="panel-h">
          <h2>Resultado de {etq}</h2>
          <span className="sub-h">Solo lo que pasó en el período</span>
        </div>
        <div className="flujo">
          <div className="paso">
            <span className="t">Ingresos cobrados</span>
            <span className="v">{pesos(A.ingresos)}</span>
            <span className="n">Monto pagado de las reservas</span>
          </div>
          <div className="paso">
            <span className="t">+ Ingresos extra</span>
            <span className="v">{pesos(A.extras)}</span>
            <span className="n">{plural(nExtras, "movimiento", "movimientos")} · no genera comisión</span>
          </div>
          <div className="paso">
            <span className="t">− Gastos de la casa</span>
            <span className="v">{pesos(A.gastosTotal)}</span>
            <span className="n">
              {plural(A.gastos.length, "gasto", "gastos")}
              {c.pagadoPorSocios > 0 && ` · incluye ${pesos(c.pagadoPorSocios)} que pagó un socio`}
            </span>
          </div>
          <div className="paso utilidad">
            <span className="t">= Utilidad a repartir</span>
            <span className="v">{pesos(c.utilidad)}</span>
            <span className="n">{porcentajes}</span>
          </div>
        </div>
        <div className="flujo" style={{ marginTop: 12 }}>
          <div className="paso">
            <span className="t">− Retiros personales</span>
            <span className="v">{pesos(c.retiros)}</span>
            <span className="n">
              {plural(A.personales.length, "gasto", "gastos")}
              {c.sinSocio.length > 0 && ` · incluye ${c.sinSocio.length} por confirmar`}
            </span>
          </div>
          <div className="paso">
            <span className="t">+ Pagado por socios</span>
            <span className="v">{pesos(c.pagadoPorSocios)}</span>
            <span className="n">
              {nPagados ? `${plural(nPagados, "gasto", "gastos")} de la casa que no salieron de caja` : "Gastos de la casa que no salieron de caja"}
            </span>
          </div>
          <div className="paso">
            <span className="t">± Aportes y devoluciones</span>
            <span className="v">{pesos(netoSocios)}</span>
            <span className="n">
              Aportes {pesos(c.aportes)} · devoluciones {pesos(c.devoluciones)}
            </span>
          </div>
          <div className="paso">
            <span className="t">− Préstamo neto a Ana</span>
            <span className="v">{pesos(c.prestamoNeto)}</span>
            <span className="n">
              Prestado {pesos(c.prestado)} · abonado {pesos(c.abonado)}
            </span>
          </div>
          <div className={`paso res ${c.resultado >= 0 ? "pos" : "neg"}`}>
            <span className="t">= Resultado del período</span>
            <span className="v">{pesos(c.resultado)}</span>
            <span className="n">{c.resultado >= 0 ? "Cuánto subió la caja en el período" : "Cuánto bajó la caja en el período"}</span>
          </div>
        </div>
        <p className="fechas-nota">
          <b>Con qué fecha cuenta cada cosa:</b> una reserva cuenta en el mes de su <b>check-in</b> con lo que se ha
          cobrado de ella, aunque el pago se haya hecho antes o después. Los gastos y los movimientos de caja cuentan en
          su propia fecha.
        </p>
      </section>

      <div className="socios">
        {c.porSocio.map((s) => {
          const h = hoy.porSocio.find((x) => x.id === s.id);
          return (
            <section key={s.id} className="panel socio">
              <div className="panel-h">
                <h2>
                  {s.nombre}
                  <small>
                    {Math.round(s.porcentaje)} % · {etq}
                  </small>
                </h2>
                <span className={`estado ${s.resultado >= 0 ? "favor" : "debe"}`}>
                  {s.resultado >= 0 ? "+ " : "− "}
                  {pesos(Math.abs(s.resultado))} en el período
                </span>
              </div>
              <div className="linea">
                <span>Le corresponde ({Math.round(s.porcentaje)} % de la utilidad)</span>
                <span>{pesos(s.parte)}</span>
              </div>
              <div className="linea">
                <span>− Gastos personales, retiros y préstamos</span>
                <span className="menos">{pesos(s.descuentos)}</span>
              </div>
              <div className="linea">
                <span>+ Gastos de la casa que pagó</span>
                <span className="mas">{pesos(s.pagado)}</span>
              </div>
              <div className="linea">
                <span>+ Aportes a la caja</span>
                <span className="mas">{pesos(s.aportado)}</span>
              </div>
              <div className="linea">
                <span>− Devoluciones que recibió</span>
                <span className="menos">{pesos(s.devuelto)}</span>
              </div>
              <div className="linea total">
                <span>Resultado del período</span>
                <span>{pesos(s.resultado)}</span>
              </div>
              {h && (
                <>
                  <div className="bolsillo">
                    <span>
                      <b>De su bolsillo, sin devolver</b>
                      <small>
                        Acumulado a hoy: gastos de la casa que pagó ({pesos(h.pagado)}) − devoluciones ({pesos(h.devuelto)}). Ya
                        incluido en su saldo.
                      </small>
                    </span>
                    <b>{pesos(h.bolsilloSinDevolver)}</b>
                  </div>
                  <p className="nota" style={{ margin: "8px 0 0" }}>
                    Saldo a hoy: <b>{pesos(Math.abs(h.saldo))} {h.saldo >= 0 ? "a favor" : "en contra"}</b> (arriba, en «Saldos a hoy»)
                  </p>
                </>
              )}
              <details className="movs">
                <summary>Ver {plural(s.lineas.length, "movimiento", "movimientos")}</summary>
                {s.lineas.length === 0 ? (
                  <div><span>Sin movimientos</span></div>
                ) : (
                  s.lineas.map((l, i) => (
                    <div key={i}>
                      <span>
                        {formatoFecha(l.fecha)} · {l.texto}
                      </span>
                      <span>
                        {l.monto >= 0 ? "+ " : "− "}
                        {pesos(Math.abs(l.monto))}
                      </span>
                    </div>
                  ))
                )}
              </details>
            </section>
          );
        })}
      </div>

      {c.sinSocio.length > 0 && (
        <div className="aviso-pend">
          <span>
            <b>
              {c.sinSocio.length} gasto{c.sinSocio.length > 1 ? "s" : ""} personal{c.sinSocio.length > 1 ? "es" : ""} sin socio
            </b>{" "}
            por {pesos(c.sinSocioTotal)}: no está descontado de nadie todavía.
          </span>
          <Link className="btn" href="/gastos?anio=todos&tipo=personal&socio=pendiente">
            Asignarlos en Gastos
          </Link>
        </div>
      )}

      <div className="dos">
        <section className="panel">
          <div className="panel-h">
            <h2>Gastos por cuenta</h2>
            <span className="sub-h">Con qué se pagó · casa y personales · {etq}</span>
          </div>
          <Barras filas={c.porCuenta} total={totalCuentas} />
          {c.pagadoPorSocios > 0 && (
            <p className="nota">
              Los gastos de la casa que pagó un socio van en «Bolsillo de…», no en la cuenta con que pagó: esa plata no
              salió de las cuentas de la casa.
            </p>
          )}
        </section>
        <section className="panel">
          <div className="panel-h">
            <h2>Cuenta de Ana</h2>
          </div>
          <div className="t-sec">Comisiones · {etq}</div>
          <div className="linea">
            <span>Comisión generada por reservas</span>
            <span>{pesos(c.comisionGenerada)}</span>
          </div>
          <div className="linea">
            <span>− Pagado a Ana (gastos «Comisión Ana»)</span>
            <span className="menos">{pesos(c.comisionPagada)}</span>
          </div>
          <div className="linea total">
            <span>{dif > 0 ? "Se le debe a Ana" : dif < 0 ? "Ana ha recibido de más" : "Al día"}</span>
            <span>{pesos(Math.abs(dif))}</span>
          </div>

          <div className="prestamo">
            <div className="t-sec">
              Préstamo · acumulado a hoy <span className="tenue">· no depende del filtro</span>
            </div>
            <div className="linea">
              <span>Préstamos</span>
              <span>{pesos(hoy.prestado)}</span>
            </div>
            <div className="linea">
              <span>− Abonos</span>
              <span className="mas">{pesos(hoy.abonado)}</span>
            </div>
            <div className="linea total">
              <span>{hoy.prestamoAna > 0 ? "Ana debe" : hoy.prestamoAna < 0 ? "Ana abonó de más" : "Sin préstamo pendiente"}</span>
              <span className={hoy.prestamoAna > 0 ? "menos" : ""}>{pesos(Math.abs(hoy.prestamoAna))}</span>
            </div>
            {ana.length > 0 && (
              <div className="movs-ana">
                {ana.map((m, i) => (
                  <div key={i}>
                    <span>
                      {formatoFecha(m.fecha)} · {m.tipo}
                      {m.nota ? ` · «${m.nota}»` : ""}
                    </span>
                    <span>{pesos(m.monto)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="nota">
            Comisión sobre el valor de la reserva, según su fecha de check-in: Booking y Airbnb pagan 3 % desde el 1 de
            octubre de 2026 (7 % en las reservas anteriores); las demás reservas, 10 %. Un período que cruce ese cambio
            usa la tasa de cada reserva. Los ingresos extra no generan comisión. Los pagos incluyen su celular, mercado y
            predial cuando se registran como «Comisión Ana».
          </p>
        </section>
      </div>

      <section className="panel">
        <div className="panel-h">
          <h2>Gastos de la casa por categoría</h2>
          <span className="sub-h">{etq}</span>
        </div>
        <Barras filas={c.porCategoria.map((x) => ({ nombre: x.nombre, valor: x.valor }))} total={A.gastosTotal} />
      </section>
      <p className="nota" style={{ margin: 0 }}>
        Los ingresos son lo cobrado por las reservas con check-in en el período, más los ingresos extra. Los gastos de la
        casa (también los que pagó un socio) se restan antes de repartir; lo personal (gastos, retiros y préstamos) se
        descuenta solo de la parte del socio que lo hizo.
      </p>
    </div>
  );
}
