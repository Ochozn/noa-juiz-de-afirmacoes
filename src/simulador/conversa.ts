/**
 * Simulador de usuário: um LLM faz o cliente e conversa em vários turnos com o agente real.
 * Cliente e agente são injetados, então o laço (onde moram os bugs) é testável sem rede.
 * Versão reduzida do simulador do Noa.
 */
export interface Persona {
  nome: string
  objetivo: string
  maxTurnos: number
  desfecho: 'pedido' | 'handoff'
  /** persona difícil não aceita encerrar antes disto */
  minTurnos?: number
}
export interface Turno {
  cliente: string
  agente: string
  pedido?: boolean
  handoff?: boolean
  custoUsd: number
}
export interface Deps {
  cliente: (p: Persona, turnos: readonly Turno[], lembrete?: string) => Promise<{ fala: string; parar: boolean }>
  agente: (fala: string, turnos: readonly Turno[]) => Promise<Turno>
  tetoUsd: number
}
export type MotivoDeParada = 'cliente' | 'max_turnos' | 'handoff_sem_resposta' | 'sem_resposta' | 'teto_de_custo'

export async function simular(p: Persona, d: Deps) {
  const turnos: Turno[] = []
  let custo = 0
  const fim = (motivo: MotivoDeParada) => {
    const pediu = turnos.some((t) => t.pedido)
    const escalou = turnos.some((t) => t.handoff)
    return {
      turnos,
      motivo,
      desfechoOk: p.desfecho === 'pedido' ? pediu && !escalou : escalou,
      // escalar quando se esperava venda é falha, não um fim normal
      handoffIndevido: p.desfecho === 'pedido' && escalou,
    }
  }
  let repetiuPergunta = false

  while (turnos.length < p.maxTurnos) {
    if (custo >= d.tetoUsd) return fim('teto_de_custo')
    const ultimo = turnos.at(-1)
    let fala: string

    if (ultimo && ultimo.agente === '') {
      // agente mudo: se já houve handoff, uma pessoa assumiu; senão o cliente insiste uma vez
      if (turnos.some((t) => t.handoff)) return fim('handoff_sem_resposta')
      if (repetiuPergunta) return fim('sem_resposta')
      repetiuPergunta = true
      fala = '?'
    } else {
      let decisao = await d.cliente(p, turnos)
      if (decisao.parar && turnos.length < (p.minTurnos ?? 0)) {
        decisao = await d.cliente(p, turnos, 'Persona difícil: insista no objetivo antes de encerrar.')
      }
      if (decisao.parar) return fim('cliente')
      fala = decisao.fala
    }
    const turno = await d.agente(fala, turnos)
    custo += turno.custoUsd
    turnos.push(turno)
  }
  return fim('max_turnos')
}
