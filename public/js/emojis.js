// Emojis do seletor. Cada linha: o emoji e as palavras que encontram ele na busca.
// As palavras não aparecem na tela (não precisam de tradução) e não levam acento.
const EMOJI_LISTA = {
  'Rostos': `😀 sorriso feliz alegre
😃 sorriso feliz contente
😄 sorriso feliz alegria
😁 sorriso dentes feliz
😆 rindo risada feliz
😅 alivio suor nervoso rindo
🤣 rolando rindo risada kkk gargalhada
😂 chorando rindo risada kkk lagrimas
🙂 sorriso leve ok
🙃 cabeca baixo ironia
😉 piscadinha piscar
😊 feliz timido corado fofo
😇 anjo santo inocente
🥰 apaixonado amor carinho coracoes
😍 apaixonado amor olhos coracao lindo
🤩 estrelas uau fa incrivel
😘 beijo amor beijinho
😗 beijo assobio
😋 delicia gostoso comida lingua
😛 lingua brincadeira
😜 lingua piscadinha brincadeira doido
🤪 maluco doido louco
🤑 dinheiro rico grana
🤗 abraco carinho
🤭 ops riso escondido vergonha
🤫 silencio segredo quieto shh
🤔 pensando duvida hmm
🫡 continencia sim senhor respeito
🤐 ziper calado segredo
🤨 desconfiado sobrancelha serio
😐 neutro serio normal
😑 sem expressao tedio
😶 sem palavras mudo
🫥 invisivel sumindo
😏 malicioso safado sorrisinho
😒 chateado entediado saco
🙄 revirando olhos ah ta
😬 nervoso careta tenso
😮‍💨 suspiro alivio cansado
🤥 mentira mentiroso pinoquio
😌 aliviado calmo paz
😔 triste pensativo chateado
😪 sono cansado
🤤 baba delicia vontade
😴 dormindo sono zzz
😷 mascara doente
🤒 febre doente termometro
🤕 machucado doente dor
🤢 enjoo nojo
🤮 vomito nojo
🤧 espirro gripe resfriado
🥵 calor quente
🥶 frio gelado congelado
🥴 tonto bebado zonzo
😵 tonto desmaiado
🤯 cabeca explodindo chocado uau
🤠 cowboy chapeu
🥳 festa aniversario parabens comemorar
🥸 disfarce bigode
😎 oculos legal estiloso top
🤓 nerd estudo oculos
🧐 monoculo analisando chique
😕 confuso duvida
😟 preocupado
🙁 triste chateado
☹️ triste
😮 surpreso uau boca aberta
😯 surpreso
😲 chocado espantado surpreso
😳 vergonha corado envergonhado
🥺 pidao por favor implorando fofo
🥹 emocionado quase chorando feliz
😦 assustado surpreso
😧 angustia assustado
😨 medo assustado
😰 ansioso medo suor
😥 triste alivio decepcionado
😢 chorando triste lagrima
😭 chorando muito triste choro
😱 grito medo panico susto
😖 frustrado dor
😣 esforco dor
😞 decepcionado triste
😓 suor cansado
😩 exausto cansado
😫 cansado exausto
🥱 bocejo sono tedio
😤 bufando raiva orgulho
😡 raiva bravo furioso
😠 bravo raiva irritado
🤬 xingando palavrao raiva
😈 diabo capeta travesso
👿 diabo raiva
💀 caveira morri morto kkk
☠️ caveira perigo veneno
💩 coco cocozinho
🤡 palhaco
👹 monstro ogro
👻 fantasma halloween susto
👽 alien et extraterrestre
👾 monstro jogo pixel
🤖 robo bot`,
  'Gestos': `👍 joinha legal sim ok curtir positivo
👎 nao gostei ruim negativo
👊 soco punho toca aqui
✊ punho forca luta
🤛 soco punho esquerda
🤜 soco punho direita
👏 palmas parabens aplauso
🙌 maos pra cima gloria comemorar aleluia
🫶 coracao maos amor
👐 maos abertas abraco
🤲 maos juntas pedir
🤝 aperto de mao acordo fechado parceria
🙏 obrigado por favor reza orar amem
✌️ paz vitoria dois
🤞 dedos cruzados sorte torcer
🫰 dedos coracao dinheiro
🤟 te amo rock
🤘 rock metal chifre
👌 ok perfeito certo
🤌 italiano que isso
🤏 pouquinho pequeno
👈 esquerda apontar
👉 direita apontar
👆 cima apontar
👇 baixo apontar
☝️ um dedo cima atencao
✋ mao pare toca aqui
🤚 mao parada
🖐️ mao cinco dedos
🖖 vulcano saudacao
👋 oi tchau ola acenando
🤙 me liga hang loose suave
💪 forca musculo braco academia treino
👀 olhos olhando vendo curioso
🧠 cerebro inteligente mente
👄 boca labios
👂 orelha ouvir
🤷 sei la tanto faz dar de ombros
🤦 mao na cara vergonha facepalm
🙋 eu mao levantada pergunta
🙅 nao proibido
💃 danca dancando festa mulher
🕺 danca dancando festa homem
🏃 correndo pressa correr`,
  'Amor e festa': `❤️ coracao amor vermelho
🧡 coracao laranja amor
💛 coracao amarelo amor
💚 coracao verde amor
💙 coracao azul amor
🩵 coracao azul claro amor
💜 coracao roxo amor
🩷 coracao rosa amor
🖤 coracao preto
🤍 coracao branco
🤎 coracao marrom
💔 coracao partido triste termino
❤️‍🔥 coracao fogo paixao
💕 coracoes amor
💖 coracao brilho amor
💘 coracao flecha cupido
💌 carta amor
💋 beijo boca batom
🌹 rosa flor romance
💍 anel casamento noivado
🎉 festa parabens comemorar confete
🎊 festa confete comemorar
🎁 presente aniversario natal
🎂 bolo aniversario parabens
🎈 balao aniversario festa
🎄 natal arvore
🎅 papai noel natal
🎃 halloween abobora
🎆 fogos ano novo reveillon
🥂 brinde comemorar champanhe
💯 cem perfeito nota total
💥 explosao boom batida
💫 estrela tonto brilho
⭐ estrela favorito
🌟 estrela brilhante
✨ brilho brilhos magia novo
🔥 fogo quente top brabo
💤 sono dormir zzz`,
  'Bichos e natureza': `🐶 cachorro cao dog
🐱 gato gatinho
🐭 rato
🐹 hamster
🐰 coelho pascoa
🦊 raposa
🐻 urso
🐼 panda
🐨 coala
🐯 tigre
🦁 leao
🐮 vaca boi
🐷 porco
🐸 sapo
🐵 macaco
🙈 macaco nao vejo vergonha
🙉 macaco nao ouco
🙊 macaco nao falo segredo
🐔 galinha frango
🐧 pinguim
🐦 passaro
🦆 pato
🦅 aguia
🦉 coruja
🐺 lobo
🐴 cavalo
🦄 unicornio
🐝 abelha
🦋 borboleta
🐢 tartaruga devagar
🐍 cobra
🦖 dinossauro
🐙 polvo
🐬 golfinho
🐳 baleia
🦈 tubarao
🐊 jacare crocodilo
🦥 preguica
🐾 patas pegadas
🌵 cacto
🌴 palmeira coqueiro praia
🌱 planta broto
🍀 trevo sorte
🌻 girassol flor
🌸 flor cerejeira
🌈 arco iris
☀️ sol dia calor
🌙 lua noite boa noite
🌎 mundo terra planeta
☁️ nuvem
🌧️ chuva
⛈️ tempestade raio chuva
⚡ raio energia rapido
❄️ neve frio gelo
🌊 onda mar praia
💧 gota agua`,
  'Comida': `🍕 pizza
🍔 hamburguer lanche
🍟 batata frita
🌭 cachorro quente
🌮 taco
🍿 pipoca filme cinema
🥓 bacon
🍖 carne churrasco
🍗 frango coxa
🥩 carne bife churrasco
🍝 macarrao massa espaguete
🍜 lamen macarrao sopa
🍣 sushi japones
🍚 arroz
🍳 ovo frito cafe da manha
🥐 croissant pao
🍞 pao
🧀 queijo
🥪 sanduiche lanche
🥗 salada
🍩 rosquinha donut
🍪 biscoito bolacha cookie
🍫 chocolate
🍦 sorvete
🍰 bolo torta
🍭 pirulito doce
🍎 maca fruta
🍌 banana fruta
🍉 melancia fruta
🍇 uva fruta
🍓 morango fruta
🥭 manga fruta
🍍 abacaxi fruta
🥑 abacate
🥥 coco fruta
🌶️ pimenta ardido
☕ cafe bom dia
🧉 chimarrao mate terere
🧃 suco caixinha
🥤 refrigerante refri copo
🍺 cerveja
🍻 cerveja brinde`,
  'Jogos e coisas': `🎮 jogo videogame controle game jogar
🕹️ jogo fliperama controle
🎯 alvo mira acertar
🎲 dado jogo sorte
🧩 quebra cabeca
♟️ xadrez
⚽ futebol bola gol
🏀 basquete bola
🏐 volei bola
🏆 trofeu campeao vitoria
🥇 medalha ouro primeiro
🥈 medalha prata segundo
🥉 medalha bronze terceiro
🎧 fone musica ouvir
🎤 microfone cantar karaoke
🎸 guitarra violao musica
🥁 bateria musica
🎵 musica nota
🎶 musica notas
🎬 filme cinema gravar
📺 televisao tv serie
📸 foto camera
📱 celular telefone
💻 computador notebook
🖥️ computador pc tela
⌨️ teclado
🖱️ mouse
🔋 bateria carga
💡 ideia lampada
📚 livros estudo escola
✏️ lapis escrever
📌 fixar alfinete
📎 clipe anexo
🔗 link corrente
📅 calendario data
⏰ despertador hora alarme
⏳ ampulheta tempo esperar
💰 dinheiro saco grana
💸 dinheiro voando gastar
💎 diamante cristal joia
👑 coroa rei rainha
🗿 pedra moai serio
🚀 foguete lancamento rapido
🛸 disco voador et
🚗 carro
🏍️ moto
🚌 onibus
✈️ aviao viagem
🏠 casa lar
🏖️ praia ferias viagem
🏫 escola
🇧🇷 brasil bandeira
🧨 bomba fogos
💣 bomba
🔫 arma agua
⚔️ espadas luta batalha
🛡️ escudo defesa
🔨 martelo ban construir
🧹 vassoura limpar
🛒 carrinho compras`,
  'Símbolos': `✅ certo sim feito ok verificado
❌ errado nao xis
⚠️ aviso cuidado atencao
🚫 proibido
❓ pergunta duvida interrogacao
❗ exclamacao atencao importante
‼️ exclamacao importante
🆗 ok
🆒 legal cool
🆕 novo novidade
🆘 socorro ajuda sos
🔴 vermelho bola gravando
🟠 laranja bola
🟡 amarelo bola
🟢 verde bola online
🔵 azul bola
🟣 roxo bola
⚫ preto bola
⚪ branco bola
➕ mais somar
➖ menos
➗ dividir
✖️ vezes xis
➡️ seta direita
⬅️ seta esquerda
⬆️ seta cima
⬇️ seta baixo
🔄 atualizar recarregar trocar
♻️ reciclar
♾️ infinito sempre
💲 dinheiro cifrao
🔒 cadeado fechado trancado
🔓 cadeado aberto
🔑 chave senha
🔔 sino notificacao
🔕 sino silencio mudo
🔇 mudo sem som
🔊 som alto volume
💬 balao conversa mensagem
💭 pensamento balao`
};
