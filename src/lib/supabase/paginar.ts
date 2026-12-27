// La API de Supabase devuelve como máximo `max_rows` filas por consulta (1000 por defecto),
// aunque se pida un .limit() mayor, y lo hace sin avisar. Para sumas y reportes que necesitan
// TODAS las filas se pide la primera página con el conteo exacto y luego las demás en paralelo.
// La consulta debe llevar un orden estable (p. ej. .order("id")) para que las páginas no se crucen.

type Pagina<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>;

export async function todasLasFilas<T>(
  consulta: (r: { desde: number; hasta: number; contar: boolean }) => Pagina<T>,
  tam = 1000,
): Promise<T[]> {
  const primera = await consulta({ desde: 0, hasta: tam - 1, contar: true });
  if (primera.error) throw new Error(primera.error.message);
  const filas = primera.data ?? [];
  const total = primera.count ?? filas.length;
  if (filas.length >= total) return filas;
  if (filas.length === 0) throw new Error("La consulta paginada no devolvió filas.");

  // Si el servidor devuelve menos de lo pedido, ese es su tamaño real de página.
  const paso = filas.length;
  const resto = [];
  for (let desde = paso; desde < total; desde += paso) resto.push(consulta({ desde, hasta: desde + paso - 1, contar: false }));
  for (const r of await Promise.all(resto)) {
    if (r.error) throw new Error(r.error.message);
    filas.push(...(r.data ?? []));
  }
  return filas;
}
