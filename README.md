# Juiz de afirmações: quem confere o que o LLM disse, e quem confere o juiz

Código do **Noa**, um agente de vendas no WhatsApp que construí (TypeScript + Deno).

## O problema
Regra determinística cobre o erro que já se conhece. O cliente real puxa frases que regra nenhuma
previu, e o modelo responde com confiança: composição, alérgeno, preço, prazo.

## A cascata

```
resposta do agente
   │ frases já cobertas por regra ou escritas pelo código? ──► não vão ao juiz (custo zero)
   ▼
juiz LLM: quebra em afirmações atômicas ──► parser estrito (JSON torto = troca de modelo)
   ▼
"suportada"? a evidência citada precisa EXISTIR na fonte, conferida por código
   ▼
quer escalar? ──► segunda opinião de OUTRO modelo ──► concordou: chama uma pessoa
                                                  └─► discordou: só registra
```

## Decisões que valem a leitura
| Decisão | Por quê |
|---|---|
| O juiz nunca é a única barreira | juiz LLM tende a aprovar demais |
| Evidência conferida por código | evidência inventada não pode virar aprovação |
| Lista vazia não é "tudo certo" | é o jeito mais fácil de um juiz distraído deixar passar |
| Orçamento de tempo com piso por modelo | um modelo pendurado não pode comer a reserva |
| `off`, `medir`, `on`, `on_estrito` | mede antes de agir; falha aberta ou fechada é escolha explícita |
| Afirmação que só repete cálculo do código não escala | evita chamar gente à toa |

Base: decomposição em fatos atômicos (FActScore, VeriScore) e verificação em cascata.

## Rodar
    deno task test

Não precisa de chave: o modelo é injetado.

## O que está aqui
`src/ancoragem/juiz_afirmacoes*.ts` (orquestração, parser, evidência, modos e repetição de fato) é o código do
agente, sem a nota interna de integração. `juiz_afirmacoes_contexto.ts`, `familias.ts` e `catalog/` são
**substitutos mínimos** das partes que dependem do catálogo real. Produtos nos testes são fictícios.

Desenvolvido com agentes de código sob meu desenho, critérios e verificação.
