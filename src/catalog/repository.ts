// Substituto mínimo do repositório de catálogo (o real lê o banco).
export interface CatalogoItem {
  slug: string
  nome: string
  categoria: string
  descricao: string
}

export function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(.)\1{2,}/g, '$1')
}
