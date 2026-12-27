# Sinal

Envie avisos personalizados por WhatsApp a partir de uma planilha: escolha um modelo de mensagem, traga a lista, confira o que cada pessoa vai receber e acompanhe a entrega.

**[Ver a demonstração](https://victorschiavo.com.br/sinal)**. As pessoas são fictícias e nada é enviado.

## O que faz

- Confere a lista antes do envio: telefones inválidos, repetidos e de quem pediu para não receber.
- Envia aos poucos, com limite por dia, e deixa pausar e continuar.
- Mostra quem recebeu, quem leu e o que falhou.
- Tem um assistente de IA opcional, que prepara o envio, mas nunca envia sozinho.

## Duas formas de enviar

| | Evolution Go | Meta (API oficial) |
|---|---|---|
| Como conecta | Celular pareado, como no WhatsApp Web | Conta comercial da Meta |
| Custo por mensagem | Não tem | Cobrado pela Meta |
| Risco | **O WhatsApp pode restringir ou banir o número** | Segue as regras do WhatsApp |

O Evolution Go não é oficial: use um número que você possa perder. O modo Meta ainda não foi testado com uma conta real.

A IA pode ser do Google, da OpenAI, da Anthropic ou de um servidor compatível, como o Ollama.

## Como rodar

Você precisa do Node.js 22.

```bash
corepack enable
pnpm install
```

**Só a demonstração**, sem banco de dados e sem chaves: crie um arquivo `.env.local` com a linha `NEXT_PUBLIC_DEMO=1`, rode `pnpm run dev` e abra <http://localhost:3000>.

**O sistema completo**, com Docker:

1. Copie `.env.example` para `.env` e preencha. O arquivo explica cada opção.
2. Rode `pnpm run db:up` e depois `pnpm run db:init:dev`.
3. Se for usar o Evolution Go, rode `pnpm run evolution:start` e ative a licença em <http://localhost:8080/manager/login>.
4. Rode `pnpm run local:up` e abra <http://localhost:3000>.

Mais detalhes, em inglês: [publicação](docs/deploy.md), [arquitetura](docs/architecture.md) e [demonstração](docs/demo.md).

## Licença

[MIT](LICENSE), exceto os [componentes do React Bits](THIRD_PARTY_NOTICES.md). Projeto independente, sem ligação com o WhatsApp, a Meta ou o Evolution.
