// Versão reduzida do tokenizador.
import { normalize } from '../catalog/repository.ts'
import { singularizarPalavraPtBr } from '../catalog/match_tolerante.ts'
export const palavrasDe = (t: string): string[] =>
  normalize(t).split(' ').filter(Boolean).map(singularizarPalavraPtBr)
