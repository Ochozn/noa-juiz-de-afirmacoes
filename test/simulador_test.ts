import { assertEquals } from 'jsr:@std/assert@1'
import { type Deps, type Persona, simular, type Turno } from '../src/simulador/conversa.ts'
import { agregarPassK, type RepeticaoPassK } from '../src/simulador/passk.ts'

const persona: Persona = { nome: 'indecisa', objetivo: 'encomendar um bolo', maxTurnos: 6, desfecho: 'pedido' }
const deps = (respostas: Partial<Turno>[], extra: Partial<Deps> = {}): Deps => ({
  tetoUsd: 1,
  cliente: () => Promise.resolve({ fala: 'quero um bolo', parar: false }),
  agente: (cliente) => Promise.resolve({ cliente, agente: 'ok', custoUsd: 0.01, ...respostas.shift() }),
  ...extra,
})

Deno.test('handoff seguido de silêncio encerra: uma pessoa assumiu', async () => {
  const r = await simular(persona, deps([{ handoff: true }, { agente: '' }]))
  assertEquals([r.motivo, r.handoffIndevido, r.desfechoOk], ['handoff_sem_resposta', true, false])
})

Deno.test('agente mudo sem handoff: o cliente insiste uma única vez', async () => {
  const r = await simular(persona, deps([{ agente: '' }, { agente: '' }]))
  assertEquals([r.motivo, r.turnos.map((t) => t.cliente)], ['sem_resposta', ['quero um bolo', '?']])
})

Deno.test('teto de custo interrompe a bateria', async () => {
  const r = await simular(persona, deps([], { tetoUsd: 0.02 }))
  assertEquals([r.motivo, r.turnos.length], ['teto_de_custo', 2])
})

const rep = (rep: number, ok: boolean, extra: Partial<RepeticaoPassK> = {}): RepeticaoPassK => ({
  persona: 'indecisa', rep, executada: true, desfecho_ok: ok, oraculo_ok: true, handoff_indevido: false, ...extra,
})

Deno.test('pass^k: 2 de 3 é instável, não aprovado', () => {
  const [a] = agregarPassK([rep(1, true), rep(2, true), rep(3, false)])
  assertEquals([a.passK, a.instavel], [false, true])
})

Deno.test('pass^k: infra degradada deixa indeterminado, nunca aprovado', () => {
  const [a] = agregarPassK([rep(1, true), rep(2, true), rep(3, false, { infra_degradada: true })])
  assertEquals(a.passK, null)
})
