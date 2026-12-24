# Novidades do NiteGR

O que mudou em cada versão, da mais nova para a mais antiga.

| Versão | Data | Em uma frase |
|---|---|---|
| [**1.0 beta**](#10-beta) | 24/12/2026 | Primeira versão pública do NiteGR |
| [NiteGR 4](#nitegr-4) | 24/12/2026 | Nome e visual novos, app de celular |
| [Zênite GR beta](#zênite-gr-beta) | 23/11/2026 | Mais segurança, planos e Pix |
| [DiscordGR](#discordgr) | 17/11/2026 | O começo de tudo |

A numeração recomeçou em 1.0 na primeira versão aberta para todo mundo. Por isso o NiteGR 4 é mais antigo que o 1.0 beta.

---

# Em teste

Ainda não faz parte de uma versão lançada.

- **Câmera nas chamadas:** mostre o rosto nas salas de voz e nas ligações, pelo celular ou pela webcam do PC. No celular dá para virar entre a câmera da frente e a de trás.
- **Sons novos e os seus:** os sons da chamada foram trocados por 14 novos (grilos, suspense, torcida, batidão…). Agora dá para colocar o seu próprio som ou música em MP3, WAV, OGG ou M4A: até 20 sons de 15 MB, salvos na conta. Quem já tinha comprado um som antigo ficou com o novo que entrou no lugar.
- **Assistente (IA) no suporte:** escreva sua dúvida em **dúvidas** ou **ajuda-com-erros** e ele responde na hora. Funciona de graça com as respostas do próprio NiteGR. Com uma chave da Anthropic, o Claude escreve as respostas ([como ligar](docs/DETALHES.md#assistente-ia)).
- **Visual mais limpo:** uma cor de destaque só, fundos calmos e menos coisa disputando atenção. Os efeitos continuam, e há novos: a luz que se espalha no clique, a mensagem que chega deslizando e os cartões que entram em sequência.
- **Transmitir a tela do iPhone:** entre em uma chamada e toque em **Tela**. Mostra qualquer aplicativo, com o som dele, em até 60 quadros por segundo na resolução do próprio iPhone. Esse é o máximo que a Apple permite.
- Precisa do `NiteGR-iPhone.ipa` novo, da pasta [`download`](download), e do servidor atualizado.
- Se as vozes da chamada entrarem no som da transmissão, o NiteGR desliga esse som e avisa, para ninguém ouvir a própria voz.

---

# 1.0 beta

**24 de dezembro de 2026** · [Baixar](https://github.com/gabrimarugabriel/DiscordGR/releases/tag/v1.0-beta)

### Novo

- **Servidor de suporte:** canais de dúvidas, erros, ideias e reclamações, com regras que a pessoa aceita antes de falar.
- **Falar com a equipe:** pedido particular, que só a pessoa e a equipe veem.
- **Mural de ideias:** todo mundo sugere e vota no que vem a seguir.
- **25 idiomas:** com árabe, persa e urdu da direita para a esquerda.
- **Ligação privada:** toca para o amigo, mostra a duração e avisa a chamada perdida.
- **Combinados:** marque dia e hora na conversa, veja quem vai e coloque no calendário.
- **Ligue Quatro:** desafie alguém sem sair da conversa.
- **Pergunta do dia:** responda para ver o que os seus amigos responderam.
- **Figurinhas, busca de emojis e fotos em mosaico.**
- **Convites com página própria** e prévia para mandar nas conversas.
- **Modelos de servidor**, para começar com os canais prontos.
- **Silenciar conversas** e escolher quem pode te mandar mensagem.
- **Seus dados são seus:** baixe uma cópia ou apague a conta.
- **Baixar pelo app:** os programas do Windows e do iPhone ficam em **Configurações › Sobre**.

### iPhone

- Telas próprias para iPhone, no lugar da versão do computador encolhida.
- Zoom com dois dedos nas fotos.
- Ligação em tela cheia, que diminui ao arrastar para baixo.
- Ligações e fotos funcionam com o aparelho deitado.
- Botões maiores e gestos que respondem mesmo com o aparelho ocupado.

### Melhorou

- As ligações voltam sozinhas quando a internet cai.
- As mensagens não somem quando a conexão volta.
- As conversas abrem mais rápido, com arquivos guardados no aparelho.
- A busca encontra mensagens com filtros e também acha ajustes nas configurações.
- Quem perdeu o acesso consegue pedir ajuda na tela de entrada.

### Para quem cuida do servidor

- Tela **Hoje**, com pagamentos, denúncias, pedidos e saúde do servidor.
- Backup com fotos e anexos em um arquivo só, e restauração pelo próprio app.
- Aviso quando a hospedagem apaga o disco ao reiniciar.
- Chave Pix configurável por `NITEGR_PIX_CHAVE`.
- Mais proteção contra abuso, com limites de uso e permissões revisadas.

### Corrigido

- Quem fechava o app no meio de uma ligação ficava até 25 segundos sem poder ligar de novo.
- Uma atualização forçada derrubava a ligação que estava tocando.
- A marca de mensagens novas sumia ao tocar duas vezes no canal.
- Editar uma mensagem podia perder o texto.

### Ainda falta

- As ligações só tocam com o app aberto e podem falhar entre algumas redes.
- As traduções foram feitas por computador e podem ter erros.
- O programa do Windows não tem assinatura digital.

---

# NiteGR 4

**24 de dezembro de 2026** · versão de preparação

- Nome e marca novos: o DiscordGR virou **NiteGR**.
- Visual refeito do zero, com cores próprias e efeitos nos botões.
- Programa do Windows mais leve, feito em Rust.
- Primeiro app para iPhone e projeto para Android.
- Visita automática que ajuda a manter o servidor acordado no plano grátis do Render.

---

# Zênite GR beta

**23 de novembro de 2026** · versão de testes

- Verificação em duas etapas, com códigos de recuperação.
- Aviso quando alguém entra na conta por um aparelho novo.
- Quatro planos em reais e pagamento por Pix, conferido por uma pessoa.
- Transmissão de tela em até 4K, com qualidade que se ajusta à internet.
- Volume das transmissões no painel de voz.
- Busca em todo o histórico de mensagens.
- Backups automáticos e conferidos.
- Melhorias de acessibilidade e opção de instalar pelo navegador.

---

# DiscordGR

**17 de novembro de 2026** · primeira versão guardada aqui

- Conversas, servidores com canais, voz e transmissão de tela.
- Loja com cristais, perfis e itens para personalizar.
- Painel de administração.
