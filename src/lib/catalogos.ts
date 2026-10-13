import { createClient } from "@/lib/supabase/server";

export type Item = { id: number; nombre: string };
export type Origen = Item & { color: string }; // color ya resuelto (gris si en la base es null)
export type Catalogos = {
  origenes: Origen[];
  metodos: Item[];
  estados: Item[]; // sin Cancelada: no se ofrece al crear
  estadosTodos: Item[]; // con Cancelada: solo al editar
  tiposDocumento: Item[];
  generos: Item[];
};

const CANCELADA = 3;

// Color de un origen sin color en la base (columna origenes_reserva.color, migración 007).
export const COLOR_ORIGEN_DEFECTO = "#8a989b";
export const colorOrigen = (c: string | null | undefined) => c || COLOR_ORIGEN_DEFECTO;

export async function cargarCatalogos(): Promise<Catalogos> {
  const supabase = await createClient();
  const leer = async (tabla: string) => {
    const { data, error } = await supabase.from(tabla).select("id, nombre").order("id");
    if (error) throw new Error(`No se pudo cargar ${tabla}: ${error.message}`);
    return data as Item[];
  };
  const leerOrigenes = async () => {
    const { data, error } = await supabase.from("origenes_reserva").select("id, nombre, color").order("id");
    if (error) throw new Error(`No se pudo cargar origenes_reserva: ${error.message}`);
    return data.map((o) => ({ id: o.id, nombre: o.nombre, color: colorOrigen(o.color) }));
  };
  const [origenes, metodos, estados, tiposDocumento, generos] = await Promise.all([
    leerOrigenes(),
    leer("metodos_pago"),
    leer("estados_reserva"),
    leer("tipos_documento"),
    leer("generos"),
  ]);
  return {
    origenes,
    metodos,
    estadosTodos: estados,
    estados: estados.filter((e) => e.id !== CANCELADA),
    tiposDocumento,
    generos,
  };
}
