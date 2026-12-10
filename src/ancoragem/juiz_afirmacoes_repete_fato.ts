/**
 * NOAA ANCORAGEM — juiz de AFIRMAÇÕES ATÔMICAS, Correção 4 (20/11/2026): a afirmação só REPETE fato do turno?
 *
 * Rede determinística da PRIORIDADE DE ESCALADA (ver `juiz_afirmacoes.ts#decidirCascata`): `sem_base` ("nenhum campo cobre") sobre uma afirmação que só repete o que o código já
 * calculou ou validou neste turno (`juiz_afirmacoes_fatos.ts`: frete, total, data, hora, loja, antecedência) é REGISTRADA, nunca escalada. Arquivo separado do montador dos fatos para
 * que o juiz não carregue o grafo de módulos do pricing e da antecedência.
 *
 * Módulo PURO (sem I-O, sem LLM).
 */
import { palavrasDe } from './familias.ts'

// ── a afirmação só repete um fato do turno? ─────────────────────────────────────────────────────────────────────

/**
 * Palavras funcionais e verbos de enunciado ("é", "custa", "fica", "rola"): sozinhas não são conteúdo. A lista é a do idioma, não do domínio (nada do negócio entra aqui: o conteúdo
 * da afirmação é o que sobra, e é ele que precisa estar nos fatos). A negação ("não") e os restritivos ("só", "até") ficam FORA da lista: mudam o sentido e precisam estar nos fatos.
 * Passam por `palavrasDe`, como o resto da ancoragem.
 */
const NEUTRAS: ReadonlySet<string> = new Set(
  'a o as os um uma uns umas de da do das dos em na no nas nos ao aos e ou mas para pra por com que se entre sim ser sao sera serao foi era esta estao estar fica ficam ficar ficara vai vao ir custa custam custar vale valem sai saem sair rola rolar ocorre ocorrer acontece acontecer feita feito sera r feira dia tarde manha noite'
    .split(' ')
    .flatMap((v) => palavrasDe(v)),
)

/** "15:00" -> "15h", "14:30" -> "14h30", "14h00" -> "14h", "meio-dia" -> "12h": a hora do pedido e a da afirmação precisam ter a mesma forma para casar. */
export function horasCanonicas(texto: string): string {
  return texto
    .replace(/(\d{1,2}):(\d{2})/g, (_, h: string, m: string) => (m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`))
    .replace(/(\d{1,2})h00\b/g, '$1h')
    .replace(/(\d{1,2})\s*horas\b/g, '$1h')
    .replace(/meio[- ]dia/gi, '12h')
}

/** Fração mínima das palavras de conteúdo (não numéricas) da afirmação que precisa estar nos fatos. Os números e datas precisam estar TODOS. */
export const FRACAO_MINIMA_DE_CONTEUDO_NOS_FATOS = 1

/**
 * `true` quando a afirmação só REPETE fatos do turno: tem conteúdo, todos os seus números (valor, data, hora) aparecem nos fatos e ao menos `FRACAO_MINIMA_DE_CONTEUDO_NOS_FATOS` das
 * palavras de conteúdo também. Uma palavra nova ("grátis", "fazer", "personalizado", "sob encomenda") derruba a repetição: afirmação com conteúdo que o turno não sustenta continua
 * podendo escalar. Não prova que a afirmação é CERTA (isso é do juiz): prova que não há conteúdo além do que o código já escreveu ou validou.
 */
export function repeteFatoDoTurno(afirmacao: string, fatos: readonly string[]): boolean {
  if (fatos.length === 0) return false
  const dosFatos = new Set(palavrasDe(horasCanonicas(fatos.join('\n'))))
  const conteudo = palavrasDe(horasCanonicas(afirmacao)).filter((w) => !NEUTRAS.has(w))
  if (conteudo.length === 0) return false
  const numeros = conteudo.filter((w) => /\d/.test(w))
  if (!numeros.every((w) => dosFatos.has(w))) return false
  const palavras = conteudo.filter((w) => !/\d/.test(w))
  if (palavras.length === 0) return numeros.length > 0
  return palavras.filter((w) => dosFatos.has(w)).length / palavras.length >= FRACAO_MINIMA_DE_CONTEUDO_NOS_FATOS
}
