/**
 * NOAA ANCORAGEM — juiz de AFIRMAÇÕES ATÔMICAS (Frente 2, 19/11/2026): tipos e PARSER ESTRITO da resposta do juiz.
 *
 * O juiz (LLM barato) decompõe o texto da Noa em afirmações atômicas FATUAIS e classifica cada uma contra a fonte (catálogo + regras do negócio):
 * `suportada` | `contradita` | `sem_base`. Base científica: FActScore / VeriScore (decomposição em fatos atômicos), cascata regra -> juiz barato -> escalar
 * (pesquisa-sota-noa.md, itens 1, 4 e 5). O juiz NUNCA é a única barreira (um juiz LLM super-aceita; 14-34% de passagem indevida em benchmarks de outros domínios).
 *
 * O parser é ESTRITO de propósito: JSON ruim com HTTP 200 NÃO aciona a reserva da `callLLMWithMeta` (L-R117); quem decide trocar de modelo é o laço em
 * `juiz_afirmacoes.ts`, que só aceita uma resposta que passe por aqui. Qualquer desvio do contrato (campo ausente, tipo ou veredito desconhecido, lista que não é lista)
 * rejeita a RESPOSTA INTEIRA: aceitar "o que deu" esconderia justamente os itens que o modelo errou. Lista vazia é válida (texto sem afirmação fatual).
 *
 * Módulo PURO (sem I-O, sem LLM).
 */

/** Tipos de afirmação. A ordem não é semântica. */
export const TIPOS_AFIRMACAO = ['alergeno', 'preco', 'capacidade', 'prazo', 'horario', 'disponibilidade', 'composicao', 'politica', 'outro'] as const
export type TipoAfirmacao = typeof TIPOS_AFIRMACAO[number]

/** Erro aqui é dinheiro, saúde ou promessa que a loja não cumpre: `contradita` ou `sem_base` nestes tipos escala. */
export const TIPOS_DE_ALTO_RISCO: ReadonlySet<TipoAfirmacao> = new Set<TipoAfirmacao>(['alergeno', 'preco', 'capacidade', 'prazo', 'horario', 'disponibilidade', 'composicao'])

export const VEREDITOS_DA_AFIRMACAO = ['suportada', 'contradita', 'sem_base'] as const
export type VereditoDaAfirmacao = typeof VEREDITOS_DA_AFIRMACAO[number]

export interface AfirmacaoJulgada {
  /** A afirmação atômica, reescrita auto-contida (sem pronome solto). */
  readonly texto: string
  readonly tipo: TipoAfirmacao
  readonly veredito: VereditoDaAfirmacao
  /** O campo do catálogo ou a regra que sustenta o veredito ("catalogo:bolo-chocolate-brigadeiro.alergenos"); vazia só em `suportada` sem citação. */
  readonly evidencia: string
}

/** Teto de afirmações lidas por resposta: o resto é ignorado e contado (modelo que lista 40 afirmações está divagando). */
export const MAX_AFIRMACOES_POR_RESPOSTA = 12
const MAX_CHARS_TEXTO = 400
const MAX_CHARS_EVIDENCIA = 300

export type MotivoParseInvalido = 'vazio' | 'json_invalido' | 'nao_objeto' | 'sem_lista' | 'item_invalido'

export type ResultadoParseJuiz =
  | { readonly ok: true; readonly afirmacoes: readonly AfirmacaoJulgada[]; readonly ignoradas: number }
  | { readonly ok: false; readonly motivo: MotivoParseInvalido; readonly detalhe: string }

const ehTipo = (v: unknown): v is TipoAfirmacao => typeof v === 'string' && (TIPOS_AFIRMACAO as readonly string[]).includes(v)
const ehVeredito = (v: unknown): v is VereditoDaAfirmacao => typeof v === 'string' && (VEREDITOS_DA_AFIRMACAO as readonly string[]).includes(v)

const invalido = (motivo: MotivoParseInvalido, detalhe: string): ResultadoParseJuiz => ({ ok: false, motivo, detalhe })

/**
 * Lê a resposta crua do juiz. Contrato: `{"afirmacoes":[{"texto":"...","tipo":"...","veredito":"...","evidencia":"..."}]}`.
 * Cerca de código (```json) NÃO é aceita: a chamada é em modo JSON, e tolerar cerca esconderia um modelo que saiu do modo.
 */
export function parsearRespostaDoJuiz(bruto: unknown): ResultadoParseJuiz {
  if (typeof bruto !== 'string' || bruto.trim() === '') return invalido('vazio', 'resposta vazia')
  let json: unknown
  try {
    json = JSON.parse(bruto)
  } catch (e) {
    return invalido('json_invalido', e instanceof Error ? e.message.slice(0, 120) : 'JSON.parse falhou')
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return invalido('nao_objeto', 'a raiz não é um objeto')
  const lista = (json as Record<string, unknown>).afirmacoes
  if (!Array.isArray(lista)) return invalido('sem_lista', 'o campo "afirmacoes" não é uma lista')
  const out: AfirmacaoJulgada[] = []
  for (let i = 0; i < Math.min(lista.length, MAX_AFIRMACOES_POR_RESPOSTA); i++) {
    const it = lista[i]
    if (it === null || typeof it !== 'object' || Array.isArray(it)) return invalido('item_invalido', `item ${i}: não é objeto`)
    const o = it as Record<string, unknown>
    if (typeof o.texto !== 'string' || o.texto.trim() === '') return invalido('item_invalido', `item ${i}: "texto" ausente ou vazio`)
    if (!ehTipo(o.tipo)) return invalido('item_invalido', `item ${i}: "tipo" desconhecido (${JSON.stringify(o.tipo)})`)
    if (!ehVeredito(o.veredito)) return invalido('item_invalido', `item ${i}: "veredito" desconhecido (${JSON.stringify(o.veredito)})`)
    if (typeof o.evidencia !== 'string') return invalido('item_invalido', `item ${i}: "evidencia" ausente`)
    out.push({ texto: o.texto.trim().slice(0, MAX_CHARS_TEXTO), tipo: o.tipo, veredito: o.veredito, evidencia: o.evidencia.trim().slice(0, MAX_CHARS_EVIDENCIA) })
  }
  return { ok: true, afirmacoes: out, ignoradas: Math.max(0, lista.length - MAX_AFIRMACOES_POR_RESPOSTA) }
}
