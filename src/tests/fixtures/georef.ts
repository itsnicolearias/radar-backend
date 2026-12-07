export const georefAddress = (fields: Record<string, unknown> = {}) => ({
  nomenclatura: "URQUIZA 400, Rosario, Santa Fe",
  calle: { id: "8208416001280", nombre: "URQUIZA" },
  calle_cruce_1: { id: null, nombre: null, categoria: null },
  calle_cruce_2: { id: null, nombre: null, categoria: null },
  altura: { valor: 400, unidad: "nro" },
  localidad_censal: { id: "82084160", nombre: "Rosario" },
  provincia: { id: "82", nombre: "Santa Fe" },
  ubicacion: { lat: -32.932417, lon: -60.688217 },
  ...fields,
})
