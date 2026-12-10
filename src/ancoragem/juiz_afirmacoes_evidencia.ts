/**
 * NOAA ANCORAGEM — juiz de AFIRMAÇÕES ATÔMICAS (correção 2, 20/11/2026): CONFERÊNCIA DETERMINÍSTICA DA EVIDÊNCIA (pendência N2 do avaliador).
 *
 * O juiz LLM super-aceita: "suportada" com uma evidência que ele inventou passa por verdade. O veredito `suportada` só vale quando o campo `evidencia` aponta para algo que
 * está de fato no contexto que o juiz recebeu (a FONTE): um item do catálogo CITADO ("catalogo:<slug>[.<campo>]"), uma regra numerada ("regra:<n>"), um fato já verificado
 * por código ("ja_verificado:<n>"), uma família do cardápio ("familias:<categoria>") ou um trecho da própria fonte entre aspas ou por extenso. Cortesia sem fato
 * ("sem_fato") só vale em tipo `outro`. Veredito que não é `suportada` (sem_base, contradita) não tem evidência a conferir: o problema dele é o contrário.
 *
 * O que NÃO prova: que a evidência sustenta A AFIRMAÇÃO (isso é julgamento, do modelo e da segunda opinião); prova só que a evidência EXISTE na fonte. Falso
 * positivo calculado: o juiz que cita o campo por outro nome ("catalogo:slug.precos" em vez de ".tamanhos") continua válido, porque só o slug é conferido, não o
 * nome do campo.
 *
 * Módulo PURO (sem I-O, sem LLM).
 */
import { normalize } from '../catalog/repository.ts'
import { singularizarPalavraPtBr } from '../catalog/match_tolerante.ts'
import type { AfirmacaoJulgada } from './juiz_afirmacoes_parser.ts'

/** O que o juiz recebeu: os itens citados, quantas regras e fatos verificados, as famílias e o texto inteiro da fonte. */
export interface ContextoDeEvidencia {
  readonly slugs: readonly string[]
  readonly regras: number
  readonly fatos: number
  /** categorias do catálogo no contexto (como o contexto as escreve: minúsculas, "_" como espaço). */
  readonly familias: readonly string[]
  readonly texto: string
}

/** Tamanho mínimo de um trecho da fonte para valer como evidência (uma palavra solta, como "preco", não prova nada). */
const MIN_CHARS_DO_TRECHO = 8

/** Linha de cabeçalho de seção do contexto (`montarContextoVerificacao`): não é conteúdo da fonte. */
const CABECALHO_DE_SECAO_RE = /^(?:FONTE \d|JA VERIFICADO)/

const REFERENCIA_RE = /(catalogo|regra|ja_verificado|familias)\s*:\s*([^\s,;]+)/gi

const forma = (s: string): string => normalize(s).split(' ').map(singularizarPalavraPtBr).join(' ')

/** "regra:2" -> 2; "regra:2." -> 2; "regra:x" -> NaN. */
const numeroDe = (v: string): number => (/^\d+/.test(v) ? Number(/^\d+/.exec(v)?.[0]) : Number.NaN)

export function evidenciaConfere(a: AfirmacaoJulgada, ctx: ContextoDeEvidencia): boolean {
  if (a.veredito !== 'suportada') return true
  const ev = a.evidencia.trim()
  if (ev === '') return false
  if (a.tipo === 'outro' && ev.toLowerCase() === 'sem_fato') return true
  const familias = new Set(ctx.familias.map(forma))
  for (const m of ev.matchAll(REFERENCIA_RE)) {
    const tipo = m[1].toLowerCase()
    const valor = m[2].replace(/[.,;:)]+$/, '')
    if (tipo === 'catalogo' && ctx.slugs.includes(valor.split('.')[0].toLowerCase())) return true
    if (tipo === 'regra' && numeroDe(valor) >= 1 && numeroDe(valor) <= ctx.regras) return true
    if (tipo === 'ja_verificado' && numeroDe(valor) >= 1 && numeroDe(valor) <= ctx.fatos) return true
    if (tipo === 'familias' && familias.has(forma(valor.replace(/[-_]/g, ' ')))) return true
  }
  // trecho da fonte (entre aspas ou por extenso): precisa aparecer no CORPO do contexto, nunca nos cabeçalhos de seção ("FONTE 1 - CATALOGO", "JA VERIFICADO POR CODIGO"), que
  // o juiz também vê e que fariam "catalogo" ou "ja verificado" parecerem citação.
  const trecho = normalize(ev.replace(/^["'“”]+|["'“”]+$/g, ''))
  if (trecho.length < MIN_CHARS_DO_TRECHO || !trecho.includes(' ')) return false
  const corpo = ctx.texto.split('\n').filter((l) => !CABECALHO_DE_SECAO_RE.test(l)).join('\n')
  return ` ${normalize(corpo)} `.includes(` ${trecho} `)
}
