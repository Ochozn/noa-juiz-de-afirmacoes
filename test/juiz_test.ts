// Nenhuma chamada de rede: o modelo é injetado, então cada falha pode ser encenada.
import { assertEquals } from 'jsr:@std/assert@1'
import { julgarAfirmacoes } from '../src/ancoragem/juiz_afirmacoes.ts'

const itens = [{ slug: 'torta-limao', nome: 'Torta de Limão', categoria: 'tortas', descricao: 'Massa de amêndoas e creme de limão siciliano.' }]
const resposta = (veredito: string, evidencia: string, tipo = 'composicao') =>
  JSON.stringify({ afirmacoes: [{ texto: 'A torta não leva amêndoas', tipo, veredito, evidencia }] })

/** cada modelo devolve a próxima resposta da fila; 'pendura' nunca responde */
const rodar = (modo: 'medir' | 'on' | 'on_estrito', fila: string[], timeoutMs = 2000) =>
  julgarAfirmacoes({
    modo,
    texto: 'A Torta de Limão não leva amêndoas.',
    itens,
    falasCliente: ['tem amêndoa?'],
    regrasNegocio: ['Entregas de terça a sábado.'],
    modelos: ['principal', 'reserva'],
    timeoutMs,
    chamar: () => {
      const r = fila.shift() ?? 'pendura'
      return r === 'pendura' ? new Promise(() => {}) : Promise.resolve({ content: r })
    },
  })

const contradita = resposta('contradita', 'catalogo:torta-limao.descricao')

Deno.test('duas opiniões concordam: escala para uma pessoa', async () => {
  assertEquals((await rodar('on', [contradita, contradita])).acao, 'handoff_sem_base')
})

Deno.test('segunda opinião discorda: só registra, nunca juiz único', async () => {
  const r = await rodar('on', [contradita, resposta('suportada', 'catalogo:torta-limao')])
  assertEquals([r.acao, r.segundaOpiniao?.resultado], ['nenhuma', 'discordou'])
})

Deno.test('o juiz inventou a evidência: "suportada" vira "sem_base"', async () => {
  const falsa = resposta('suportada', 'regra:9')
  const r = await rodar('on', [falsa, falsa])
  assertEquals([r.evidenciasNaoConferem, r.acao], [2, 'handoff_sem_base'])
})

Deno.test('lista vazia não é aprovação: troca de modelo', async () => {
  const r = await rodar('medir', ['{"afirmacoes":[]}', resposta('suportada', 'catalogo:torta-limao')])
  assertEquals(r.tentativas.map((t) => t.resultado), ['lista_vazia_com_candidatas', 'ok'])
})

Deno.test('modo medir nunca altera a resposta', async () => {
  const r = await rodar('medir', [contradita, contradita])
  assertEquals([r.veredito, r.acao], ['escalar', 'nenhuma'])
})

Deno.test('juiz fora do ar: on deixa passar e registra, on_estrito escala', async () => {
  const aberto = await rodar('on', [], 300)
  const fechado = await rodar('on_estrito', [], 300)
  assertEquals([aberto.acao, aberto.falha?.causa], ['nenhuma', 'timeout'])
  assertEquals(fechado.acao, 'handoff_sem_base')
})
