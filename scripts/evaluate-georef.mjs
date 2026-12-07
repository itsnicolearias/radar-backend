const cases = [
  ["Rectorado UNR", "Maipú 1065", "Rosario"],
  ["Municipalidad de Rosario", "Buenos Aires 711", "Rosario"],
  ["Facultad de Ingeniería UNR", "Pellegrini 250", "Rosario"],
  ["Casa de Gobierno de Santa Fe", "3 de Febrero 2649", "Santa Fe"],
  ["Municipalidad de Santa Fe", "Salta 2951", "Santa Fe"],
  ["Municipalidad de Rafaela", "Moreno 8", "Rafaela"],
  ["Municipalidad de Reconquista", "San Martín 1077", "Reconquista"],
  ["Monumento Nacional a la Bandera", "Córdoba 581", "Rosario"],
  ["Parque de la Independencia (acceso)", "Oroño y Pellegrini", "Rosario"],
  ["Parque España (centro cultural)", "Sarmiento y el río Paraná", "Rosario"],
  ["Plaza 25 de Mayo (esquina)", "San Martín y General López", "Santa Fe"],
  ["Estación Belgrano", "Bulevar Gálvez 1150", "Santa Fe"],
  ["Teatro El Círculo", "Laprida 1223", "Rosario"],
  ["Plataforma Lavardén", "Mendoza 1085", "Rosario"],
  ["Museo Castagnino", "Pellegrini 2202", "Rosario"],
  ["Museo de Arte Contemporáneo de Rosario", "Bulevar Oroño 1", "Rosario"],
  ["Portal Rosario Shopping", "Nansen 255", "Rosario"],
  ["Teatro Municipal 1° de Mayo", "San Martín 2020", "Santa Fe"],
  ["Museo Etnográfico", "25 de Mayo 1470", "Santa Fe"],
  ["El Molino Fábrica Cultural", "Bulevar Gálvez 2350", "Santa Fe"],
  ["La Redonda Arte y Vida Cotidiana", "Salvador del Carril y Belgrano", "Santa Fe"],
  ["Estadio Brigadier López", "Juan José Paso 3535", "Santa Fe"],
]

let failures = 0
console.log(JSON.stringify({ evaluatedAt: new Date().toISOString(), cases: cases.length }))
for (const [name, address, city] of cases) {
  const query = new URLSearchParams({
    direccion: address,
    localidad_censal: city,
    provincia: "82",
    max: "5",
    campos: "completo",
  })
  try {
    const response = await fetch(`https://apis.datos.gob.ar/georef/api/v2.1/direcciones?${query}`, {
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      console.log(JSON.stringify({ name, address, city, status: response.status }))
      failures++
    } else {
      const { direcciones, total } = await response.json()
      console.log(
        JSON.stringify({
          name,
          address,
          city,
          total,
          results: direcciones.map((item) => ({
            label: item.nomenclatura,
            city: item.localidad_censal?.nombre,
            province: item.provincia?.nombre,
            streetId: item.calle?.id,
            height: item.altura?.valor,
            coordinates: item.ubicacion,
          })),
        })
      )
    }
  } catch (error) {
    failures++
    console.log(
      JSON.stringify({
        name,
        address,
        city,
        error: error.cause?.code || error.name,
        detail: error.cause?.message ?? error.message,
      })
    )
  }
  // The public API quota is shared. Pace the requests and leave automatic retries to the operator.
  await new Promise((resolve) => setTimeout(resolve, 500))
}
process.exitCode = failures ? 1 : 0
