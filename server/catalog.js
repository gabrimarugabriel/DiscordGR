// Catálogo da Loja e planos GR do NiteGR.
// Todos os itens são renderizados por CSS no cliente (classes com o mesmo id do item).

const RARITIES = {
  common: { label: 'Comum', color: '#cfd6c4' },
  rare: { label: 'Raro', color: '#8cc4ef' },
  epic: { label: 'Épico', color: '#f7b9b0' },
  legendary: { label: 'Lendário', color: '#f5b82e' }
};

const CATEGORIES = {
  frame: { label: 'Molduras', desc: 'Anéis e auras ao redor do seu avatar' },
  theme: { label: 'Temas de perfil', desc: 'O fundo do seu cartão de perfil' },
  effect: { label: 'Efeitos', desc: 'Animações sobre o seu cartão de perfil' },
  nameColor: { label: 'Estilos de nome', desc: 'Como o seu nome aparece no chat' },
  badge: { label: 'Insígnias', desc: 'Pequenos selos ao lado do seu nome' },
  bubble: { label: 'Realces', desc: 'Um toque discreto nas suas mensagens' },
  nameplate: { label: 'Plaquinhas', desc: 'Um fundo para o seu nome na lista de membros e nas conversas' },
  sound: { label: 'Sons', desc: 'Efeitos para a soundboard das calls' }
};

// Categorias que ocupam um "slot" equipável (sons não ocupam slot)
const EQUIP_SLOTS = ['frame', 'theme', 'effect', 'nameColor', 'badge', 'bubble', 'nameplate'];

const SHOP_ITEMS = [
  // Molduras
  { id: 'frame-mint', name: 'Halo Menta', category: 'frame', rarity: 'common', price: 1500, icon: 'circle', desc: 'Um anel fino e limpo em verde-menta.' },
  { id: 'frame-orbit', name: 'Órbita', category: 'frame', rarity: 'rare', price: 4000, icon: 'orbit', desc: 'Anel tracejado que gira devagar.' },
  { id: 'frame-aurora', name: 'Aurora', category: 'frame', rarity: 'epic', price: 9000, icon: 'sparkles', desc: 'Gradiente cônico que muda de cor.' },
  { id: 'frame-eclipse', name: 'Eclipse', category: 'frame', rarity: 'legendary', price: 16000, icon: 'moon', desc: 'Brilho que pulsa como uma coroa solar.' },
  { id: 'frame-stellar', name: 'Coroa Estelar', category: 'frame', rarity: 'legendary', price: 14000, icon: 'crown', grOnly: true, desc: 'Exclusivo GR. Pontos de luz orbitando o avatar.' },

  // Temas de perfil
  { id: 'theme-dusk', name: 'Crepúsculo', category: 'theme', rarity: 'common', price: 2000, icon: 'sunset', desc: 'Lilás que desce para o pêssego.' },
  { id: 'theme-ocean', name: 'Oceano Fundo', category: 'theme', rarity: 'rare', price: 3500, icon: 'waves', desc: 'Azuis profundos com reflexo verde.' },
  { id: 'theme-forest', name: 'Musgo', category: 'theme', rarity: 'rare', price: 3500, icon: 'trees', desc: 'Verdes calmos de floresta úmida.' },
  { id: 'theme-graphite', name: 'Grafite', category: 'theme', rarity: 'common', price: 1800, icon: 'square', desc: 'Neutro, sóbrio e elegante.' },
  { id: 'theme-holo', name: 'Holográfico', category: 'theme', rarity: 'epic', price: 10000, icon: 'gem', desc: 'Um brilho iridescente que se move.' },

  // Efeitos
  { id: 'effect-snow', name: 'Neve Suave', category: 'effect', rarity: 'rare', price: 5000, icon: 'snowflake', desc: 'Flocos caindo devagar no seu perfil.' },
  { id: 'effect-fireflies', name: 'Vagalumes', category: 'effect', rarity: 'epic', price: 8500, icon: 'sparkle', desc: 'Pontos de luz flutuando.' },
  { id: 'effect-stars', name: 'Chuva de Estrelas', category: 'effect', rarity: 'legendary', price: 15000, icon: 'star', desc: 'Estrelas cadentes cruzando o cartão.' },
  { id: 'effect-ripple', name: 'Ondas', category: 'effect', rarity: 'epic', price: 9000, icon: 'radio', grOnly: true, desc: 'Exclusivo GR. Ondas concêntricas e suaves.' },

  // Estilos de nome
  { id: 'name-coral', name: 'Coral', category: 'nameColor', rarity: 'common', price: 1200, icon: 'type', desc: 'Nome em coral quente.' },
  { id: 'name-mint', name: 'Menta', category: 'nameColor', rarity: 'common', price: 1200, icon: 'type', desc: 'Nome em verde-menta.' },
  { id: 'name-sunset', name: 'Pôr do Sol', category: 'nameColor', rarity: 'rare', price: 4500, icon: 'sunset', desc: 'Gradiente rosa e laranja.' },
  { id: 'name-aurora', name: 'Aurora Viva', category: 'nameColor', rarity: 'epic', price: 9500, icon: 'sparkles', desc: 'Gradiente animado em várias cores.' },
  { id: 'name-gold', name: 'Ouro Polido', category: 'nameColor', rarity: 'legendary', price: 13000, icon: 'crown', desc: 'Dourado com um reflexo que passa.' },

  // Insígnias
  { id: 'badge-rocket', name: 'Pioneiro', category: 'badge', rarity: 'common', price: 1000, icon: 'rocket', desc: 'Para quem chegou cedo.' },
  { id: 'badge-headphones', name: 'Vive em Call', category: 'badge', rarity: 'rare', price: 3000, icon: 'headphones', desc: 'Para quem nunca sai da call.' },
  { id: 'badge-leaf', name: 'Tranquilo', category: 'badge', rarity: 'common', price: 1000, icon: 'leaf', desc: 'Paz, calma e boas conversas.' },
  { id: 'badge-bolt', name: 'Relâmpago', category: 'badge', rarity: 'rare', price: 3000, icon: 'zap', desc: 'Responde antes de você terminar de digitar.' },
  { id: 'badge-crown', name: 'Realeza', category: 'badge', rarity: 'legendary', price: 12000, icon: 'crown', desc: 'Uma coroa discreta e rara.' },

  // Destaques de mensagem
  { id: 'bubble-lavender', name: 'Lavanda', category: 'bubble', rarity: 'common', price: 1500, icon: 'message-square', desc: 'Uma barra lilás nas suas mensagens.' },
  { id: 'bubble-amber', name: 'Âmbar', category: 'bubble', rarity: 'rare', price: 3000, icon: 'message-square', desc: 'Tom âmbar suave no fundo das mensagens.' },
  { id: 'bubble-prism', name: 'Prisma', category: 'bubble', rarity: 'epic', price: 7000, icon: 'message-square', grOnly: true, desc: 'Exclusivo GR. Borda com gradiente de prisma.' },

  // Sons
  { id: 'sound-laser', name: 'Grilos', category: 'sound', rarity: 'common', price: 800, icon: 'moon', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/grilos.mp3' },
  { id: 'sound-alarm', name: 'Suspense', category: 'sound', rarity: 'rare', price: 1400, icon: 'siren', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/suspense.mp3' },
  { id: 'sound-laugh', name: 'Pum', category: 'sound', rarity: 'rare', price: 2000, icon: 'wind', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/pum.mp3' },
  { id: 'sound-drum', name: 'Rufar de tambor', category: 'sound', rarity: 'common', price: 1000, icon: 'drum', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/rufar.mp3' },
  { id: 'sound-chime', name: 'Caixa registradora', category: 'sound', rarity: 'common', price: 900, icon: 'coins', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/registradora.mp3' },
  // ---------- 3.2: coleção nova ----------
  // Molduras
  { id: 'frame-neon', name: 'Neon Rosa', category: 'frame', rarity: 'rare', price: 4500, icon: 'zap', desc: 'Anel duplo rosa e ciano que pisca como letreiro.' },
  { id: 'frame-ice', name: 'Cristal de Gelo', category: 'frame', rarity: 'rare', price: 5000, icon: 'snowflake', desc: 'Borda gelada com brilho azul.' },
  { id: 'frame-halo', name: 'Auréola', category: 'frame', rarity: 'rare', price: 5500, icon: 'circle', desc: 'Um anel dourado flutuando sobre a cabeça.' },
  { id: 'frame-pixel', name: 'Pixel Arcade', category: 'frame', rarity: 'rare', price: 4000, icon: 'gamepad-2', desc: 'Contorno quadriculado de fliperama.' },
  { id: 'frame-fire', name: 'Chamas', category: 'frame', rarity: 'epic', price: 9500, icon: 'flame', desc: 'Fogo girando em volta do avatar.' },
  { id: 'frame-sakura', name: 'Sakura', category: 'frame', rarity: 'epic', price: 8000, icon: 'flower-2', desc: 'Anel rosa com pétalas de cerejeira.' },
  { id: 'frame-rainbow', name: 'Arco-íris', category: 'frame', rarity: 'epic', price: 10000, icon: 'rainbow', desc: 'Todas as cores girando sem parar.' },
  { id: 'frame-cat', name: 'Orelhinhas de Gato', category: 'frame', rarity: 'epic', price: 8500, icon: 'cat', desc: 'Duas orelhas fofas em cima do avatar.' },
  { id: 'frame-horns', name: 'Chifres', category: 'frame', rarity: 'epic', price: 8500, icon: 'flame', desc: 'Dois chifres vermelhos para quem apronta.' },
  { id: 'frame-gold', name: 'Moldura de Ouro', category: 'frame', rarity: 'legendary', price: 15000, icon: 'crown', desc: 'Ouro polido com um reflexo que passa.' },
  { id: 'frame-galaxy', name: 'Galáxia', category: 'frame', rarity: 'legendary', price: 18000, icon: 'orbit', grOnly: true, desc: 'Exclusivo GR. Nebulosa roxa girando com estrelas.' },

  // Temas de perfil
  { id: 'theme-sunrise', name: 'Amanhecer', category: 'theme', rarity: 'common', price: 2000, icon: 'sun', desc: 'Amarelo quente indo para o rosa.' },
  { id: 'theme-desert', name: 'Deserto', category: 'theme', rarity: 'common', price: 2200, icon: 'mountain', desc: 'Areia, terracota e céu de fim de tarde.' },
  { id: 'theme-candy', name: 'Algodão-doce', category: 'theme', rarity: 'rare', price: 3500, icon: 'heart', desc: 'Rosa e azul bem clarinhos.' },
  { id: 'theme-sakura', name: 'Cerejeira', category: 'theme', rarity: 'rare', price: 4000, icon: 'flower-2', desc: 'Rosa suave de primavera japonesa.' },
  { id: 'theme-midnight', name: 'Meia-noite', category: 'theme', rarity: 'rare', price: 3800, icon: 'moon', desc: 'Azul-marinho com estrelinhas.' },
  { id: 'theme-matrix', name: 'Código', category: 'theme', rarity: 'epic', price: 7000, icon: 'code', desc: 'Preto com linhas verdes de terminal.' },
  { id: 'theme-lava', name: 'Vulcão', category: 'theme', rarity: 'epic', price: 7500, icon: 'flame', desc: 'Lava se mexendo devagar.' },
  { id: 'theme-synthwave', name: 'Synthwave', category: 'theme', rarity: 'epic', price: 9000, icon: 'music', desc: 'Pôr do sol roxo com grade neon dos anos 80.' },
  { id: 'theme-galaxy', name: 'Nebulosa', category: 'theme', rarity: 'legendary', price: 14000, icon: 'orbit', desc: 'Nuvens de galáxia que mudam devagar.' },
  { id: 'theme-gr', name: 'Cristal GR', category: 'theme', rarity: 'legendary', price: 12000, icon: 'gem', grOnly: true, desc: 'Exclusivo GR. Facetas de cristal rosa e lilás.' },

  // Efeitos
  { id: 'effect-rain', name: 'Chuva', category: 'effect', rarity: 'rare', price: 5000, icon: 'cloud-rain', desc: 'Garoa caindo na diagonal.' },
  { id: 'effect-bubbles', name: 'Bolhas', category: 'effect', rarity: 'rare', price: 5500, icon: 'circle', desc: 'Bolhas de sabão subindo.' },
  { id: 'effect-hearts', name: 'Corações', category: 'effect', rarity: 'epic', price: 8000, icon: 'heart', desc: 'Coraçõezinhos subindo pelo cartão.' },
  { id: 'effect-confetti', name: 'Confete', category: 'effect', rarity: 'epic', price: 8500, icon: 'party-popper', desc: 'Festa permanente no seu perfil.' },
  { id: 'effect-petals', name: 'Pétalas', category: 'effect', rarity: 'epic', price: 9000, icon: 'flower-2', desc: 'Pétalas de cerejeira caindo devagar.' },
  { id: 'effect-matrix', name: 'Chuva Digital', category: 'effect', rarity: 'epic', price: 9500, icon: 'code', desc: 'Linhas verdes descendo como num filme hacker.' },
  { id: 'effect-lightning', name: 'Tempestade', category: 'effect', rarity: 'legendary', price: 14000, icon: 'zap', desc: 'Raios iluminando o cartão de vez em quando.' },
  { id: 'effect-aurora', name: 'Aurora Boreal', category: 'effect', rarity: 'legendary', price: 16000, icon: 'sparkles', grOnly: true, desc: 'Exclusivo GR. Cortinas de luz verde e roxa.' },

  // Estilos de nome
  { id: 'name-ice', name: 'Gelo', category: 'nameColor', rarity: 'common', price: 1200, icon: 'snowflake', desc: 'Azul bem claro, quase branco.' },
  { id: 'name-cherry', name: 'Cereja', category: 'nameColor', rarity: 'common', price: 1200, icon: 'heart', desc: 'Vermelho-rosado.' },
  { id: 'name-ocean', name: 'Maré', category: 'nameColor', rarity: 'rare', price: 4000, icon: 'waves', desc: 'Gradiente azul e verde-água.' },
  { id: 'name-toxic', name: 'Tóxico', category: 'nameColor', rarity: 'rare', price: 4500, icon: 'flask-conical', desc: 'Verde-limão que brilha.' },
  { id: 'name-neon', name: 'Neon', category: 'nameColor', rarity: 'epic', price: 8000, icon: 'zap', desc: 'Rosa com brilho de letreiro.' },
  { id: 'name-lava', name: 'Lava', category: 'nameColor', rarity: 'epic', price: 8500, icon: 'flame', desc: 'Vermelho e laranja escorrendo.' },
  { id: 'name-galaxy', name: 'Galáctico', category: 'nameColor', rarity: 'epic', price: 9000, icon: 'orbit', desc: 'Roxo e azul que se movem.' },
  { id: 'name-glitch', name: 'Glitch', category: 'nameColor', rarity: 'epic', price: 9500, icon: 'monitor', desc: 'Tremidinha de tela com defeito.' },
  { id: 'name-chrome', name: 'Cromado', category: 'nameColor', rarity: 'legendary', price: 12000, icon: 'sparkle', desc: 'Prata metálica com reflexo.' },
  { id: 'name-rainbow', name: 'Arco-íris', category: 'nameColor', rarity: 'legendary', price: 14000, icon: 'rainbow', grOnly: true, desc: 'Exclusivo GR. Todas as cores passando pelo nome.' },

  // Insígnias
  { id: 'badge-heart', name: 'Coração', category: 'badge', rarity: 'common', price: 1000, icon: 'heart', desc: 'Para quem é só amor.' },
  { id: 'badge-coffee', name: 'Movido a Café', category: 'badge', rarity: 'common', price: 1000, icon: 'coffee', desc: 'Sem café, sem conversa.' },
  { id: 'badge-gamer', name: 'Gamer', category: 'badge', rarity: 'common', price: 1200, icon: 'gamepad-2', desc: 'Para quem vive jogando.' },
  { id: 'badge-cat', name: 'Gateiro', category: 'badge', rarity: 'common', price: 1200, icon: 'cat', desc: 'Time dos gatos.' },
  { id: 'badge-dog', name: 'Cachorreiro', category: 'badge', rarity: 'common', price: 1200, icon: 'dog', desc: 'Time dos cachorros.' },
  { id: 'badge-pizza', name: 'Pizzaiolo', category: 'badge', rarity: 'common', price: 1100, icon: 'pizza', desc: 'Sexta é dia de pizza.' },
  { id: 'badge-music', name: 'Músico', category: 'badge', rarity: 'rare', price: 2500, icon: 'music', desc: 'Sempre com uma música tocando.' },
  { id: 'badge-ghost', name: 'Fantasminha', category: 'badge', rarity: 'rare', price: 2500, icon: 'ghost', desc: 'Aparece, some, aparece de novo.' },
  { id: 'badge-code', name: 'Programador', category: 'badge', rarity: 'rare', price: 3000, icon: 'code', desc: 'Funciona na minha máquina.' },
  { id: 'badge-flame', name: 'Em Chamas', category: 'badge', rarity: 'rare', price: 3000, icon: 'flame', desc: 'Sequência de dias em alta.' },
  { id: 'badge-skull', name: 'Caveira', category: 'badge', rarity: 'rare', price: 3500, icon: 'skull', desc: 'Para os sem medo.' },
  { id: 'badge-bug', name: 'Caçador de Bugs', category: 'badge', rarity: 'epic', price: 5000, icon: 'bug', desc: 'Achou um bug? Leva a insígnia.' },
  { id: 'badge-trophy', name: 'Campeão', category: 'badge', rarity: 'epic', price: 6000, icon: 'trophy', desc: 'Ganhou alguma coisa, com certeza.' },
  { id: 'badge-clover', name: 'Sortudo', category: 'badge', rarity: 'epic', price: 7000, icon: 'clover', desc: 'Trevo de quatro folhas.' },
  { id: 'badge-diamond', name: 'Diamante', category: 'badge', rarity: 'legendary', price: 10000, icon: 'diamond', grOnly: true, desc: 'Exclusivo GR. O losango mais raro da loja.' },

  // Realces de mensagem
  { id: 'bubble-mint', name: 'Menta', category: 'bubble', rarity: 'common', price: 1500, icon: 'message-square', desc: 'Barra verde-menta nas suas mensagens.' },
  { id: 'bubble-rose', name: 'Rosa', category: 'bubble', rarity: 'common', price: 1500, icon: 'message-square', desc: 'Barra rosa nas suas mensagens.' },
  { id: 'bubble-ocean', name: 'Oceano', category: 'bubble', rarity: 'rare', price: 3000, icon: 'message-square', desc: 'Fundo azulado com barra turquesa.' },
  { id: 'bubble-fire', name: 'Brasa', category: 'bubble', rarity: 'epic', price: 6500, icon: 'flame', desc: 'Barra de fogo e fundo quentinho.' },
  { id: 'bubble-neon', name: 'Neon', category: 'bubble', rarity: 'epic', price: 7000, icon: 'zap', desc: 'Barra ciano com brilho.' },
  { id: 'bubble-gold', name: 'Dourado', category: 'bubble', rarity: 'legendary', price: 11000, icon: 'crown', desc: 'Barra de ouro com reflexo.' },

  // Plaquinhas (fundo do nome na lista de membros e nas conversas)
  { id: 'np-sunset', name: 'Pôr do Sol', category: 'nameplate', rarity: 'common', price: 2500, icon: 'sunset', desc: 'Laranja e rosa atrás do seu nome.' },
  { id: 'np-forest', name: 'Floresta', category: 'nameplate', rarity: 'common', price: 2500, icon: 'trees', desc: 'Verde de mata fechada.' },
  { id: 'np-ocean', name: 'Fundo do Mar', category: 'nameplate', rarity: 'rare', price: 4000, icon: 'waves', desc: 'Azul profundo com reflexos.' },
  { id: 'np-sakura', name: 'Sakura', category: 'nameplate', rarity: 'rare', price: 4500, icon: 'flower-2', desc: 'Rosa claro com pétalas.' },
  { id: 'np-pixel', name: 'Fliperama', category: 'nameplate', rarity: 'rare', price: 4500, icon: 'gamepad-2', desc: 'Quadriculado de jogo antigo.' },
  { id: 'np-neon', name: 'Letreiro Neon', category: 'nameplate', rarity: 'epic', price: 8000, icon: 'zap', desc: 'Roxo e rosa que pulsam.' },
  { id: 'np-galaxy', name: 'Via Láctea', category: 'nameplate', rarity: 'epic', price: 9000, icon: 'orbit', desc: 'Céu estrelado atrás do nome.' },
  { id: 'np-gold', name: 'Placa de Ouro', category: 'nameplate', rarity: 'legendary', price: 13000, icon: 'crown', desc: 'Dourado com um reflexo passando.' },
  { id: 'np-gr', name: 'Placa GR', category: 'nameplate', rarity: 'legendary', price: 11000, icon: 'gem', grOnly: true, desc: 'Exclusivo GR. Gradiente das cores do GR.' },

  // Sons
  { id: 'sound-coin', name: 'Errou', category: 'sound', rarity: 'common', price: 800, icon: 'x', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/errou.mp3' },
  { id: 'sound-boing', name: 'Pato', category: 'sound', rarity: 'common', price: 900, icon: 'smile', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/pato.mp3' },
  { id: 'sound-whoosh', name: 'Disco riscado', category: 'sound', rarity: 'common', price: 900, icon: 'music', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/disco.mp3' },
  { id: 'sound-tada', name: 'Vitória', category: 'sound', rarity: 'rare', price: 1500, icon: 'trophy', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/vitoria.mp3' },
  { id: 'sound-fail', name: 'Violino triste', category: 'sound', rarity: 'rare', price: 1500, icon: 'frown', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/violino.mp3' },
  { id: 'sound-powerup', name: 'Bum', category: 'sound', rarity: 'rare', price: 1600, icon: 'zap', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/bum.mp3' },
  { id: 'sound-applause', name: 'Torcida', category: 'sound', rarity: 'rare', price: 1800, icon: 'users', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/torcida.mp3' },
  { id: 'sound-gong', name: 'Batidão', category: 'sound', rarity: 'epic', price: 2500, icon: 'party-popper', desc: 'Toque durante a chamada e todo mundo ouve.', sound: '/sons/batidao.mp3' }
];

const BUNDLES = [
  { id: 'bundle-starter', name: 'Kit Primeiros Passos', items: ['frame-mint', 'name-mint', 'badge-rocket'], discount: 0.3, desc: 'Moldura, cor de nome e insígnia para começar.' },
  { id: 'bundle-aurora', name: 'Coleção Aurora', items: ['frame-aurora', 'name-aurora', 'theme-holo'], discount: 0.25, desc: 'O visual completo que muda de cor.' },
  { id: 'bundle-night', name: 'Noite Estrelada', items: ['frame-eclipse', 'effect-stars', 'theme-ocean'], discount: 0.2, desc: 'Para quem conversa até de madrugada.' },
  { id: 'bundle-gamer', name: 'Kit Gamer', items: ['frame-pixel', 'badge-gamer', 'name-neon', 'np-pixel'], discount: 0.25, desc: 'Moldura, insígnia, nome e plaquinha de fliperama.' },
  { id: 'bundle-inferno', name: 'Inferno', items: ['frame-fire', 'theme-lava', 'name-lava', 'bubble-fire'], discount: 0.25, desc: 'Tudo pegando fogo.' },
  { id: 'bundle-spring', name: 'Primavera', items: ['frame-sakura', 'theme-sakura', 'effect-petals', 'np-sakura'], discount: 0.25, desc: 'Cerejeiras do avatar à plaquinha.' },
  { id: 'bundle-winter', name: 'Inverno', items: ['frame-ice', 'effect-snow', 'name-ice', 'theme-midnight'], discount: 0.2, desc: 'Frio, neve e noite estrelada.' },
  { id: 'bundle-cyber', name: 'Cyber', items: ['frame-neon', 'theme-synthwave', 'effect-matrix', 'name-glitch'], discount: 0.25, desc: 'Neon, código e defeito de tela.' },
  { id: 'bundle-cute', name: 'Fofura', items: ['frame-cat', 'effect-hearts', 'badge-cat', 'name-cherry'], discount: 0.25, desc: 'Orelhinhas, corações e muito amor.' }
];

// Limite de anexo por arquivo. Cada plano tem seu próprio teto (uploadMB).
const FILE_LIMIT_MB = 500;              // gratuito
const FILE_LIMIT_GR_MB = 700;           // Lite — 700 MB
const BRL = (v) => Number(v.toFixed(2)); // preços em reais, exibidos na loja

// Planos GR (o "nitro" do NiteGR). Os preços em reais são exibidos no app;
// a compra continua usando cristais para não quebrar o fluxo antigo.
// IDs antigos (lite/plus) foram preservados: assinaturas e bancos existentes seguem válidos.
const GR_TIERS = {
  none: {
    id: 'none', name: 'Gratuito', price: 0, priceBRL: BRL(0),
    blurb: 'Tudo que você precisa para começar.',
    multiplier: 1, discount: 0, uploadMB: FILE_LIMIT_MB, messageLength: 2000,
    stream: { maxHeight: 1080, maxFps: 30, maxBitrate: 6000000 },
    dailyMultiplier: 1, animatedAvatar: false, customTheme: false,
    perks: ['Anexos até 500 MB', 'Voz e vídeo ilimitados', 'Cristais no ritmo normal', 'Loja de itens completa']
  },
  lite: {
    id: 'lite', name: 'GR Lite', price: 12000, priceBRL: BRL(4.90),
    blurb: 'Mais espaço e mais cristais por um precinho.',
    multiplier: 5, discount: 0.1, uploadMB: FILE_LIMIT_GR_MB, messageLength: 4000,
    stream: { maxHeight: 1440, maxFps: 60, maxBitrate: 10000000 },
    dailyMultiplier: 2, animatedAvatar: false, customTheme: false,
    bonus: 1000,
    perks: ['Anexos até 700 MB', 'Cristais ×5', 'Transmissões em 1440p · 60 fps', 'Diária reforçada', '10% off na loja', '+1.000 cristais ao assinar']
  },
  plus: {
    id: 'plus', name: 'GR Pro', price: 30000, priceBRL: BRL(10.90),
    blurb: 'Tela em 4K, arquivos grandes e muitos cristais.',
    multiplier: 8, discount: 0.2, uploadMB: 2 * 1024, messageLength: 8000,
    stream: { maxHeight: 2160, maxFps: 60, maxBitrate: 30000000 },
    dailyMultiplier: 3, animatedAvatar: true, customTheme: true,
    bonus: 5000,
    perks: ['Transmissões até 4K · 60 fps', 'Cristais ×8', 'Anexos até 2 GB', 'Diária ×3', '20% off na loja', 'Avatar animado e temas', '+5.000 cristais ao assinar']
  },
  ultra: {
    id: 'ultra', name: 'GR Ultra', price: 60000, priceBRL: BRL(24.90),
    blurb: 'O topo: 4K/120, ultra bitrate e molduras exclusivas.',
    multiplier: 15, discount: 0.3, uploadMB: 7 * 1024, messageLength: 12000,
    stream: { maxHeight: 2160, maxFps: 120, maxBitrate: 75000000 },
    dailyMultiplier: 5, animatedAvatar: true, customTheme: true,
    bonus: 20000, exclusiveFrames: true, ultraBitrate: true,
    perks: ['Transmissões até 4K · 120 fps', 'Ultra bitrate de 75 Mbps', 'Anexos até 7 GB', 'Cristais ×15', 'Molduras exclusivas', '30% off na loja', 'Diária ×5', '+20.000 cristais ao assinar']
  }
};

// Ordem de upgrade usada na compra e nos presentes.
const GR_TIER_ORDER = ['none', 'lite', 'plus', 'ultra'];
const GR_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

// Concede o bônus de GR de um plano no máximo uma vez por ativação.
// O marcador fica em gr.bonusTier e viaja junto com a assinatura.
function grantTierBonus(u, tier) {
  if (!u || !tier?.bonus || !u.gr || u.gr.bonusTier === tier.id) return 0;
  const amount = Math.round(Number(tier.bonus) || 0);
  if (!amount) return 0;
  u.gr.bonusTier = tier.id;
  u.points = (Number(u.points) || 0) + amount;
  return amount;
}

// Itens em destaque mudam todo dia (determinístico pela data), com 20% de desconto
function featuredItems(date = new Date()) {
  const day = Math.floor(date.getTime() / 86400000);
  const pool = SHOP_ITEMS.filter(i => !i.grOnly);
  const picks = [];
  let seed = day * 9301 + 49297; let attempts = 0;
  while (picks.length < 4 && picks.length < pool.length && attempts++ < 64) {
    seed = ((seed * 9301 + 49297) % 233280 + 233280) % 233280;
    const item = pool[Math.floor((seed / 233280) * pool.length)];
    if (!picks.includes(item.id)) picks.push(item.id);
  }
  for (const item of pool) if (picks.length < 4 && !picks.includes(item.id)) picks.push(item.id);
  return { day, items: picks, discount: 0.2 };
}

// nomes que existem em public/js/figurinhas.js (tests/integracao.js confere as duas listas)
const FIGURINHAS = ['oi', 'risada', 'amor', 'triste', 'raiva', 'sono', 'joia', 'festa', 'cafe', 'gg', 'fogo', 'susto', 'capivara', 'beijo', 'jogo', 'pizza'];

module.exports = { FIGURINHAS, FILE_LIMIT_MB, FILE_LIMIT_GR_MB, RARITIES, CATEGORIES, EQUIP_SLOTS, SHOP_ITEMS, BUNDLES, GR_TIERS, GR_TIER_ORDER, GR_DURATION_MS, grantTierBonus, featuredItems };
