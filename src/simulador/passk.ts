/**
 * pass^k por persona: o cliente simulado e o agente não são determinísticos, então uma rodada
 * boa pode ser sorte. pass^k = TODAS as K repetições passam. Repetição com infraestrutura
 * degradada não vale como evidência; quem alterna entre passar e falhar é marcado instável.
 */

export interface RepeticaoPassK {
  persona: string
  rep: number
  executada: boolean
  desfecho_ok: boolean | null
  oraculo_ok: boolean | null
  /** A Noa escalou numa conversa cuja expectativa não aceitava handoff: falha, não fim normal. */
  handoff_indevido: boolean
  /** Algum turno rodou com infra degradada (`infra-llm.ts`): a repetição não vale como evidência. */
  infra_degradada?: boolean
  /** `desconhecida` = a leitura de `noaa_llm_calls` falhou em algum turno: não sabemos se degradou, então também não vale como evidência. */
  infra?: 'ok' | 'fallback_ok' | 'degradada' | 'desconhecida'
}

export interface AgregadoPassK {
  persona: string
  /** Repetições pedidas (executadas ou não). */
  k: number
  executadas: number
  desfechoOk: number
  oraculoOk: number
  /** Repetições em que o oráculo avaliou (oraculo_ok !== null). */
  oraculoAvaliadas: number
  handoffIndevido: number
  /** Repetições executadas em infra degradada (fora de passam/falhas). */
  degradadas: number
  /** Repetições executadas com infra DESCONHECIDA (leitura falhou; também fora de passam/falhas). */
  desconhecidas: number
  /** Passou em algumas repetições válidas e falhou em outras. */
  instavel: boolean
  passam: number
  /** desfechoOk / executadas; null sem executadas. */
  taxaDesfecho: number | null
  /** oraculoOk / oraculoAvaliadas; null sem avaliadas. */
  taxaOraculo: number | null
  /** true = as K passaram; false = alguma falhou; null = nenhuma falhou mas alguma não rodou (ou nada rodou). */
  passK: boolean | null
}

/** Repetição que vale como evidência do produto: rodou e a infra não degradou NEM ficou desconhecida (leitura falhou). */
export function repeticaoValida(r: RepeticaoPassK): boolean {
  return r.executada && r.infra_degradada !== true && r.infra !== 'desconhecida'
}

export function repeticaoPassou(r: RepeticaoPassK): boolean {
  return repeticaoValida(r) && r.desfecho_ok === true && r.oraculo_ok !== false
}

export function agregarPassK(reps: readonly RepeticaoPassK[]): AgregadoPassK[] {
  const porPersona = new Map<string, RepeticaoPassK[]>()
  for (const r of reps) porPersona.set(r.persona, [...(porPersona.get(r.persona) ?? []), r])
  const out: AgregadoPassK[] = []
  for (const [persona, rs] of porPersona) {
    const exec = rs.filter(repeticaoValida)
    const avaliadas = exec.filter((r) => r.oraculo_ok !== null)
    const passam = exec.filter(repeticaoPassou).length
    const algumaFalhou = exec.some((r) => !repeticaoPassou(r))
    out.push({
      persona,
      k: rs.length,
      executadas: exec.length,
      desfechoOk: exec.filter((r) => r.desfecho_ok === true).length,
      oraculoOk: avaliadas.filter((r) => r.oraculo_ok === true).length,
      oraculoAvaliadas: avaliadas.length,
      handoffIndevido: exec.filter((r) => r.handoff_indevido).length,
      degradadas: rs.filter((r) => r.executada && r.infra_degradada === true).length,
      desconhecidas: rs.filter((r) => r.executada && r.infra_degradada !== true && r.infra === 'desconhecida').length,
      // passam > 0 e passam < válidas implica 2 ou mais repetições válidas.
      instavel: passam > 0 && passam < exec.length,
      passam,
      taxaDesfecho: exec.length === 0 ? null : exec.filter((r) => r.desfecho_ok === true).length / exec.length,
      taxaOraculo: avaliadas.length === 0 ? null : avaliadas.filter((r) => r.oraculo_ok === true).length / avaliadas.length,
      passK: algumaFalhou ? false : exec.length === rs.length && exec.length > 0 ? true : null,
    })
  }
  return out
}

const pct = (x: number | null) => (x === null ? 'n/d' : `${(x * 100).toFixed(0)}%`)

/** Tabela markdown por persona + linha de total. `k` é o K pedido no lote. */
export function tabelaPassKMd(ags: readonly AgregadoPassK[]): string {
  const L = [
    '| persona | K | desfecho esperado | oráculo de redirecionamento | handoff indevido | degradadas (infra) | passou | pass^K | infra desconhecida |',
    '|---|---:|---:|---:|---:|---:|---:|:-:|---:|',
  ]
  for (const a of ags) {
    const pk = a.passK === null ? 'n/d' : a.passK ? 'SIM' : 'NÃO'
    L.push(
      `| ${a.persona} | ${a.k} | ${a.desfechoOk}/${a.executadas} (${pct(a.taxaDesfecho)}) | ${a.oraculoAvaliadas === 0 ? 'n/d' : `${a.oraculoOk}/${a.oraculoAvaliadas} (${pct(a.taxaOraculo)})`} | ${a.handoffIndevido} | ${a.degradadas} | ${a.passam}/${a.executadas} | ${pk} | ${a.desconhecidas} |`,
    )
  }
  const comResultado = ags.filter((a) => a.passK !== null)
  const sim = comResultado.filter((a) => a.passK === true).length
  L.push('', `pass^K global: ${sim} de ${comResultado.length} persona(s) com todas as repetições aprovadas (${ags.length - comResultado.length} indeterminada(s)).`)
  const instaveis = ags.filter((a) => a.instavel).map((a) => a.persona)
  L.push(
    '',
    instaveis.length > 0
      ? `**Cartões INSTÁVEIS** (passaram em algumas repetições e falharam em outras): ${instaveis.join(', ')}. O resultado de uma execução só desses cartões é sorte, não medida do modelo.`
      : 'Cartões INSTÁVEIS (passaram em algumas repetições e falharam em outras): nenhum.',
  )
  return L.join('\n')
}
