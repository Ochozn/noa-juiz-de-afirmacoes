/**
 * Resiliência das chamadas de modelos AUXILIARES (os que pensam atrás de quem responde):
 * nenhum 429, 5xx, timeout ou estouro de teto pode degradar o atendimento.
 *
 *  1. classifica a falha;
 *  2. disjuntor em memória POR MODELO: o modelo "frio" vai para o fim da fila, sem ser descartado;
 *  3. orçamento de tempo por tarefa e por tentativa: a 1ª não come o tempo das reservas;
 *  4. registra a degradação por turno, para o rastro de decisão.
 *
 * Puro em relação a rede e banco; o relógio é injetável.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

export type MotivoLlm = '429' | 'budget' | 'timeout' | '5xx' | 'param_rejeitado' | 'json_invalido' | 'vazio' | 'teto_de_custo' | 'outro'

/** Classifica a falha (mensagem de `callLLMWithMeta`, `Error` ou texto). Ordem importa: o mais específico primeiro. */
export function motivoDeFalha(falha: unknown): MotivoLlm {
  const nome = falha instanceof Error ? falha.name : ''
  const m = (falha instanceof Error ? falha.message : String(falha ?? '')).trim()
  if (/^budget_exhausted/i.test(m)) return 'budget'
  if (/^teto_de_custo/i.test(m)) return 'teto_de_custo'
  if (nome === 'TimeoutError' || /^timeout/i.test(m) || /excedeu \d+ms/i.test(m)) return 'timeout'
  if (/^429\b/.test(m) || /rate.?limit/i.test(m)) return '429'
  if (/^5\d\d\b/.test(m)) return '5xx'
  if (ehParametroRejeitado(m)) return 'param_rejeitado'
  if (/empty response|resposta vazia/i.test(m)) return 'vazio'
  if (/json|unexpected token|unexpected end|não é objeto|nao e objeto/i.test(m)) return 'json_invalido'
  return 'outro'
}

/** Também 404 "No endpoints found matching your data policy" (nenhum provedor do slug aceita `data_collection:'deny'`, ver `openrouter_privacidade.ts`). */
export function ehParametroRejeitado(mensagem: string): boolean {
  const m = String(mensagem ?? '')
  if (!/^4\d\d\b/.test(m.trim()) || /^429\b/.test(m.trim())) return false
  return /no endpoints found|reasoning[^.]{0,80}(mandatory|cannot be disabled|required)|(not|n't) support[^.]{0,60}(response_format|json_schema|structured|reasoning|parameter)|unsupported[^.]{0,40}(parameter|response_format)|response_format[^.]{0,60}(not supported|unsupported)/i.test(m)
}

// ─── disjuntor por modelo ───────────────────────────────────────────────────────────────────────────────────────
export const COOLDOWN_429_S_PADRAO = 30
/** Recusa de parâmetro não passa sozinha: o modelo só volta depois de 10 min (ou de um novo deploy, que zera o isolate). */
export const COOLDOWN_PARAM_REJEITADO_S = 600
export const ENV_COOLDOWN_429_S = 'NOAA_AUX_CIRCUIT_COLD_S'

/** Cooldown do 429 em ms: env `NOAA_AUX_CIRCUIT_COLD_S` (segundos, >= 0; 0 desliga o disjuntor); inválido ou ausente = 30 s. */
export function cooldown429Ms(ler: (nome: string) => string | undefined = lerEnv): number {
  const bruto = ler(ENV_COOLDOWN_429_S)
  if (bruto === undefined || bruto.trim() === '') return COOLDOWN_429_S_PADRAO * 1000
  const n = Number(bruto)
  if (!Number.isFinite(n) || n < 0) return COOLDOWN_429_S_PADRAO * 1000
  return Math.round(n * 1000)
}

function lerEnv(nome: string): string | undefined {
  try {
    return Deno.env.get(nome)
  } catch {
    return undefined // sem permissão de env: usa o padrão
  }
}

interface EstadoFrio {
  ateMs: number
  motivo: MotivoLlm
}
const frios = new Map<string, EstadoFrio>()

/** Marca o modelo "frio" por `ms`. `ms <= 0` não marca (disjuntor desligado). Nunca encurta um cooldown mais longo já vigente. */
export function marcarModeloFrio(modelo: string, ms: number, motivo: MotivoLlm, agora: number = Date.now()): void {
  if (!(ms > 0)) return
  const ate = agora + ms
  const atual = frios.get(modelo)
  if (atual !== undefined && atual.ateMs >= ate) return
  frios.set(modelo, { ateMs: ate, motivo })
}

export function modeloEstaFrio(modelo: string, agora: number = Date.now()): { frio: boolean; ateMs: number; motivo: MotivoLlm | null } {
  const e = frios.get(modelo)
  if (e === undefined) return { frio: false, ateMs: 0, motivo: null }
  if (e.ateMs <= agora) {
    frios.delete(modelo)
    return { frio: false, ateMs: 0, motivo: null }
  }
  return { frio: true, ateMs: e.ateMs, motivo: e.motivo }
}

export function resetarDisjuntorAux(): void {
  frios.clear()
}

/**
 * Ordem de tentativa de uma tarefa auxiliar: os modelos QUENTES na ordem original e, depois, os FRIOS (também na ordem original).
 * O frio NÃO é descartado: se todos os quentes falharem ele ainda é a última chance, então o disjuntor nunca deixa a tarefa pior do que sem ele.
 */
export function modelosAuxDaVez(lista: readonly string[], agora: number = Date.now()): string[] {
  const quentes: string[] = []
  const gelados: string[] = []
  for (const m of lista) (modeloEstaFrio(m, agora).frio ? gelados : quentes).push(m)
  return [...quentes, ...gelados]
}

// ─── orçamento por tarefa e por tentativa ───────────────────────────────────────────────────────────────────────
/** Continua abaixo dos 15 s de `PRE_STEP_LLM_BUDGET_MS` (as tarefas rodam cada uma com o próprio teto). */
export const TETO_TAREFA_AUX_MS = 14_000
/** Máximo de UMA tentativa auxiliar. */
export const TETO_TENTATIVA_AUX_MS = 8_000
/** Piso de UMA tentativa: abaixo disto o modelo não teria como responder, então a tentativa pega pelo menos isto (limitado ao que resta). */
export const PISO_TENTATIVA_AUX_MS = 2_500

/**
 * `deadlineAtMs` (epoch ms) da PRÓXIMA tentativa de uma tarefa auxiliar. O que resta do orçamento (o menor entre o teto do turno/pré-passo e o teto da
 * tarefa) é repartido com PESO 2 para o modelo da vez e 1 para cada reserva que falta, dentro de [PISO, TETO_TENTATIVA]; assim um modelo que pendura NÃO
 * come o tempo das reservas e um 429 (que volta em ms) devolve o tempo que não usou. Esgotado o orçamento devolve o próprio fim: a `callLLMWithMeta` registra `budget_exhausted`.
 */
export function deadlineDaTentativaAux(o: { deadlineAtMs?: number; tarefaIniciouEm: number; modelosRestantes: number; agora?: number }): number {
  const agora = o.agora ?? Date.now()
  const fim = Math.min(o.deadlineAtMs ?? Number.POSITIVE_INFINITY, o.tarefaIniciouEm + TETO_TAREFA_AUX_MS)
  const restante = fim - agora
  if (restante <= 0) return fim
  // peso 2 para o modelo da vez e 1 para cada reserva: R * 2 / (k + 1). k=1 => tudo o que resta; k=2 => 2/3; k=3 => 1/2.
  const parte = Math.max(PISO_TENTATIVA_AUX_MS, Math.floor((restante * 2) / (Math.max(1, o.modelosRestantes) + 1)))
  return agora + Math.min(restante, parte, TETO_TENTATIVA_AUX_MS)
}

// ─── registro de degradação por turno ───────────────────────────────────────────────────────────────────────────
/** Ids de tarefa = os `stage` do ledger (`decision/ledger.ts`) para os pré-passos; os demais seguem o mesmo molde. */
export const TAREFA_INTENT = 'llm_classify_intent'
export const TAREFA_EXTRATOR = 'llm_extract_state'
export const TAREFA_GRUPO_B = 'llm_grupo_b'
export const TAREFA_CRITIC_SOFT = 'llm_critic_soft'
export const TAREFA_JUIZ = 'llm_juiz_afirmacoes'
export const TAREFA_RESUMO = 'llm_session_summary'
export const TAREFA_JUIZ_PAGAMENTO = 'llm_juiz_pagamento'
export const TAREFAS_AUX: readonly string[] = [TAREFA_INTENT, TAREFA_EXTRATOR, TAREFA_GRUPO_B, TAREFA_CRITIC_SOFT, TAREFA_JUIZ, TAREFA_RESUMO, TAREFA_JUIZ_PAGAMENTO]

export interface LlmDegradado {
  /** Tarefas auxiliares que caíram em modo seguro no turno (ids acima), sem repetição, ordenadas. */
  tarefas: string[]
  /** Motivos observados (união das falhas das tarefas degradadas), sem repetição, ordenados. */
  motivos: MotivoLlm[]
}

/**
 * COMPORTAMENTO ACEITO (17d, achado MINOR da revisão B; fixado em `llm_aux_isolate.test.ts`):
 *  - chamada SEM `sessionId` (null/undefined/NaN: eval, scripts, turnos sem sessão) cai na chave única `-1` do registro de falha/degradação: duas conversas sem sessão no mesmo isolate
 *    SE MISTURAM nesse registro (o `llm_degradado` de uma pode listar a tarefa da outra). Aceito: o turno de produção sempre tem `sessionId` (id da sessão Noaa), e o eval limpa o registro por turno;
 *  - o DISJUNTOR (`frios`) é por MODELO e por ISOLATE, nunca por sessão: um 429 de UMA conversa esfria o modelo para TODAS as conversas do isolate por `cooldown429Ms()` (30 s padrão,
 *    `NOAA_AUX_CIRCUIT_COLD_S`). É proposital: o 429 é do provedor/chave, não da conversa; o modelo frio vai para o FIM da lista (não é descartado), então o pior caso é uma reserva usada a mais.
 */
const SEM_SESSAO = -1
const LIMITE_SESSOES = 200
const falhasPorTarefa = new Map<number, Map<string, Set<MotivoLlm>>>()
const degradadas = new Map<number, Map<string, Set<MotivoLlm>>>()

const chaveDe = (sessionId: number | null | undefined): number => (typeof sessionId === 'number' && Number.isFinite(sessionId) ? sessionId : SEM_SESSAO)

function inserirComLimite<V>(mapa: Map<number, V>, chave: number, valor: V): void {
  mapa.set(chave, valor)
  while (mapa.size > LIMITE_SESSOES) {
    const velha = mapa.keys().next().value as number | undefined
    if (velha === undefined) break
    mapa.delete(velha)
  }
}

const doTurno = (mapa: Map<number, Map<string, Set<MotivoLlm>>>, chave: number): Map<string, Set<MotivoLlm>> => {
  const atual = mapa.get(chave)
  if (atual !== undefined) return atual
  const novo = new Map<string, Set<MotivoLlm>>()
  inserirComLimite(mapa, chave, novo)
  return novo
}

/** Uma tentativa de `tarefa` falhou (o turno ainda pode se recuperar na reserva). */
export function registrarFalhaAux(sessionId: number | null | undefined, tarefa: string, falha: unknown): void {
  const t = doTurno(falhasPorTarefa, chaveDe(sessionId))
  const s = t.get(tarefa) ?? new Set<MotivoLlm>()
  s.add(typeof falha === 'string' && /^(429|budget|timeout|5xx|param_rejeitado|json_invalido|vazio|teto_de_custo|outro)$/.test(falha) ? (falha as MotivoLlm) : motivoDeFalha(falha))
  t.set(tarefa, s)
}

/**
 * `tarefa` caiu em MODO SEGURO neste turno (todos os modelos falharam). `falhaFinal` entra como motivo quando nenhuma tentativa foi registrada
 * (ex.: JSON inválido com HTTP 200, que a `callLLMWithMeta` não vê como falha).
 */
export function registrarDegradacaoAux(sessionId: number | null | undefined, tarefa: string, falhaFinal?: unknown): void {
  const chave = chaveDe(sessionId)
  const motivos = new Set<MotivoLlm>(falhasPorTarefa.get(chave)?.get(tarefa) ?? [])
  const doFinal = motivoDeFalha(falhaFinal)
  // o motivo da falha final entra quando é específico; 'outro' só quando ninguém registrou nada (nunca some, mas também não polui um 429 já registrado)
  if (falhaFinal !== undefined && (doFinal !== 'outro' || motivos.size === 0)) motivos.add(doFinal)
  if (motivos.size === 0) motivos.add('outro')
  const t = doTurno(degradadas, chave)
  const s = t.get(tarefa) ?? new Set<MotivoLlm>()
  for (const m of motivos) s.add(m)
  t.set(tarefa, s)
}

/** `{ tarefas, motivos }` das tarefas degradadas do turno, ou `null` se nenhuma caiu em modo seguro. Não consome. */
export function lerDegradacaoAux(sessionId: number | null | undefined): LlmDegradado | null {
  const t = degradadas.get(chaveDe(sessionId))
  if (t === undefined || t.size === 0) return null
  const motivos = new Set<MotivoLlm>()
  for (const s of t.values()) for (const m of s) motivos.add(m)
  return { tarefas: [...t.keys()].sort(), motivos: [...motivos].sort() }
}

/** Funde o que o código do turno já sabe (`ids` de estágio degradados, ex.: `prePassos.degradados`) com o registrado aqui. `null` = nada degradou. */
export function montarLlmDegradado(sessionId: number | null | undefined, extras: readonly string[] = []): LlmDegradado | null {
  const lido = lerDegradacaoAux(sessionId)
  const tarefas = new Set<string>([...(lido?.tarefas ?? []), ...extras])
  if (tarefas.size === 0) return null
  const motivos = new Set<MotivoLlm>(lido?.motivos ?? [])
  if (motivos.size === 0) motivos.add('outro') // degradou mas ninguém registrou o motivo: nunca some, aparece como 'outro'
  return { tarefas: [...tarefas].sort(), motivos: [...motivos].sort() }
}

export function limparDegradacaoAux(sessionId: number | null | undefined): void {
  const chave = chaveDe(sessionId)
  falhasPorTarefa.delete(chave)
  degradadas.delete(chave)
  custoAuxPorTurno.delete(chave)
}

export function resetarRegistroAux(): void {
  falhasPorTarefa.clear()
  degradadas.clear()
  custoAuxPorTurno.clear()
  cacheCustoDia = null
}

/** Quando a soma do custo das chamadas auxiliares do turno passa do teto, as auxiliares SEGUINTES do mesmo turno nao disparam: viram `llm_degradado` com motivo `teto_de_custo` (modo seguro de cada tarefa) e o turno CONTINUA. */
export const AUX_COST_CAP_PER_TURN_USD = 0.002
export const AUX_COST_CAP_DAILY_USD = 2.0
export const CACHE_CUSTO_AUX_DIA_MS = 60_000
/** Depois de uma leitura que falhou, nao tenta de novo por este tempo (o banco ruim nao pode virar 1 consulta por chamada). */
export const RETENTATIVA_LEITURA_CUSTO_AUX_MS = 15_000

function positivoOuPadrao(bruto: string | undefined, padrao: number): number {
  const n = Number(bruto)
  return bruto !== undefined && bruto.trim() !== '' && Number.isFinite(n) && n > 0 ? n : padrao
}
function lerEnvSeguro(ler: () => string | undefined): string | undefined {
  try { return ler() } catch { return undefined }
}
export const tetoCustoAuxTurnoUsd = (): number => positivoOuPadrao(lerEnvSeguro(() => Deno.env.get('NOAA_AUX_COST_CAP_PER_TURN_USD')), AUX_COST_CAP_PER_TURN_USD)
export const tetoCustoAuxDiaUsd = (): number => positivoOuPadrao(lerEnvSeguro(() => Deno.env.get('NOAA_AUX_COST_CAP_DAILY_USD')), AUX_COST_CAP_DAILY_USD)

const custoAuxPorTurno = new Map<number, number>()

/** `executarNoEscopoDoTurno` abre um escopo (AsyncLocalStorage) com contador PROPRIO: dentro dele o custo soma no escopo e e lido dele; fora (eval, scripts, chamadas sem turno) cai no mapa por chat, como antes. */
interface EscopoDoTurno { usd: number }
const escopoDoTurno = new AsyncLocalStorage<EscopoDoTurno>()
export function executarNoEscopoDoTurno<T>(fn: () => Promise<T>): Promise<T> {
  return escopoDoTurno.run({ usd: 0 }, fn)
}

/** Soma o custo (USD) de uma chamada auxiliar que RESPONDEU ao total do turno. So sessao identificada conta. */
export function registrarCustoAux(sessionId: number | null | undefined, usd: number): void {
  const chave = chaveDe(sessionId)
  if (chave === SEM_SESSAO || !(usd > 0) || !Number.isFinite(usd)) return
  const escopo = escopoDoTurno.getStore()
  if (escopo !== undefined) {
    escopo.usd += usd
    return
  }
  inserirComLimite(custoAuxPorTurno, chave, (custoAuxPorTurno.get(chave) ?? 0) + usd)
}
export function custoAuxDoTurno(sessionId: number | null | undefined): number {
  const escopo = escopoDoTurno.getStore()
  if (escopo !== undefined) return escopo.usd
  return custoAuxPorTurno.get(chaveDe(sessionId)) ?? 0
}

/** A edge `noaa-shadow` chama `definirOrigemLlm('sombra')` ao subir; todas as linhas de `noaa_llm_calls` gravadas por ela levam `metadata.origem = 'sombra'` e o teto diario de PRODUCAO (`noaa_aux_custo_hoje()`) as exclui: a sombra tem teto proprio (`noaa_shadow_config.teto_usd_dia`, que soma TODAS as chamadas do clone, auxiliares incluidas) e nunca pode degradar a producao. */
export type OrigemLlm = 'producao' | 'sombra'
export const ENV_ORIGEM_LLM = 'NOAA_LLM_ORIGEM'
let origemDoIsolate: OrigemLlm = 'producao'
export function definirOrigemLlm(origem: OrigemLlm): void {
  origemDoIsolate = origem
}
export function origemLlmAtual(): OrigemLlm {
  if (origemDoIsolate === 'sombra') return 'sombra'
  return lerEnvSeguro(() => Deno.env.get(ENV_ORIGEM_LLM)) === 'sombra' ? 'sombra' : 'producao'
}

/** Inicio (ISO UTC) do dia de Brasilia (UTC-3, sem horario de verao) que contem `agoraMs`. */
export function inicioDoDiaBrasiliaISO(agoraMs: number): string {
  return `${new Date(agoraMs - 3 * 3_600_000).toISOString().slice(0, 10)}T03:00:00.000Z`
}

let cacheCustoDia: { dia: string; usd: number | null; ate: number } | null = null

export type BloqueioCustoAux = 'turno' | 'dia' | null

/**
 * A proxima chamada auxiliar do turno pode disparar? `null` = pode. `leitorDia(inicioDoDiaISO)` devolve o gasto auxiliar do dia em USD (injetado: este modulo nao conhece banco) e pode lancar.
 * Pura em relacao a rede; relogio injetavel. Nunca lanca.
 */
export async function bloqueioPorCustoAux(
  sessionId: number | null | undefined,
  leitorDia: (inicioDoDiaISO: string) => Promise<number>,
  agora: number = Date.now(),
): Promise<BloqueioCustoAux> {
  if (chaveDe(sessionId) !== SEM_SESSAO && custoAuxDoTurno(sessionId) > tetoCustoAuxTurnoUsd()) return 'turno'
  try {
    const inicio = inicioDoDiaBrasiliaISO(agora)
    if (cacheCustoDia === null || cacheCustoDia.dia !== inicio || agora >= cacheCustoDia.ate) {
      let usd: number | null = null
      try {
        const lido = await leitorDia(inicio)
        usd = typeof lido === 'number' && Number.isFinite(lido) && lido >= 0 ? lido : null
      } catch { usd = null }
      cacheCustoDia = { dia: inicio, usd, ate: agora + (usd === null ? RETENTATIVA_LEITURA_CUSTO_AUX_MS : CACHE_CUSTO_AUX_DIA_MS) }
    }
    if (cacheCustoDia.usd !== null && cacheCustoDia.usd > tetoCustoAuxDiaUsd()) return 'dia'
  } catch { /* fail-safe: o medidor nunca bloqueia a resposta */ }
  return null
}
