const aliases: Record<string, string> = {
  música: "music",
  musica: "music",
  music: "music",
  deportes: "sports",
  sports: "sports",
  viajes: "travel",
  travel: "travel",
  arte: "art",
  art: "art",
  cine: "movies",
  movies: "movies",
  lectura: "reading",
  reading: "reading",
  tecnología: "technology",
  technology: "technology",
  gastronomía: "food",
  food: "food",
  naturaleza: "nature",
  nature: "nature",
  videojuegos: "gaming",
  gaming: "gaming",
  fotografía: "photography",
  photography: "photography",
}
export const normalizeInterests = (values: string[]) => [
  ...new Set(
    values.map((value) => {
      if (typeof value !== "string") return value
      const key = value.trim().toLowerCase()
      return Object.prototype.hasOwnProperty.call(aliases, key) ? aliases[key] : value
    })
  ),
]
