// Catálogo da Loja e planos GR do DiscordGR.
// Todos os itens são renderizados por CSS no cliente (classes com o mesmo id do item).

const RARITIES = {
  common: { label: 'Comum', color: '#9aa3b5' },
  rare: { label: 'Raro', color: '#5fa8ff' },
  epic: { label: 'Épico', color: '#b48cff' },
  legendary: { label: 'Lendário', color: '#ffb36b' }
};

const CATEGORIES = {
  frame: { label: 'Molduras', desc: 'Anéis e auras ao redor do seu avatar' },
  theme: { label: 'Temas de perfil', desc: 'O fundo do seu cartão de perfil' },
  effect: { label: 'Efeitos', desc: 'Animações sobre o seu cartão de perfil' },
  nameColor: { label: 'Estilos de nome', desc: 'Como o seu nome aparece no chat' },
  badge: { label: 'Insígnias', desc: 'Pequenos selos ao lado do seu nome' },
  bubble: { label: 'Realces', desc: 'Um toque discreto nas suas mensagens' },
  sound: { label: 'Sons', desc: 'Efeitos para a soundboard das calls' }
};

// Categorias que ocupam um "slot" equipável (sons não ocupam slot)
const EQUIP_SLOTS = ['frame', 'theme', 'effect', 'nameColor', 'badge', 'bubble'];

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
  { id: 'sound-laser', name: 'Laser', category: 'sound', rarity: 'common', price: 800, icon: 'zap', desc: 'Um disparo sintetizado.' },
  { id: 'sound-alarm', name: 'Alarme', category: 'sound', rarity: 'rare', price: 1400, icon: 'siren', desc: 'Alerta futurista de duas notas.' },
  { id: 'sound-laugh', name: 'Risada Synth', category: 'sound', rarity: 'rare', price: 2000, icon: 'smile', desc: 'Uma risada eletrônica para zoar na call.' },
  { id: 'sound-drum', name: 'Ba-dum-tss', category: 'sound', rarity: 'common', price: 1000, icon: 'drum', desc: 'Para aquela piada ruim.' },
  { id: 'sound-chime', name: 'Sininho', category: 'sound', rarity: 'common', price: 900, icon: 'bell', desc: 'Um acorde brilhante e curto.' }
];

const BUNDLES = [
  { id: 'bundle-starter', name: 'Kit Primeiros Passos', items: ['frame-mint', 'name-mint', 'badge-rocket'], discount: 0.3, desc: 'Moldura, cor de nome e insígnia para começar.' },
  { id: 'bundle-aurora', name: 'Coleção Aurora', items: ['frame-aurora', 'name-aurora', 'theme-holo'], discount: 0.25, desc: 'O visual completo que muda de cor.' },
  { id: 'bundle-night', name: 'Noite Estrelada', items: ['frame-eclipse', 'effect-stars', 'theme-ocean'], discount: 0.2, desc: 'Para quem conversa até de madrugada.' }
];

// Limite de anexo por arquivo: 500 MB no plano gratuito, 5 GB com GR (e para ADMs da plataforma).
const FILE_LIMIT_MB = 500;
const FILE_LIMIT_GR_MB = 5 * 1024;

// Planos GR (o "nitro" do DiscordGR). Pagos com cristais, por 30 dias.
const GR_TIERS = {
  none: {
    id: 'none', name: 'Gratuito', price: 0,
    multiplier: 1, discount: 0, uploadMB: FILE_LIMIT_MB, messageLength: 2000,
    stream: { maxHeight: 1080, maxFps: 30 }, dailyMultiplier: 1, animatedAvatar: false, customTheme: false
  },
  lite: {
    id: 'lite', name: 'GR Lite', price: 12000,
    multiplier: 1.5, discount: 0.1, uploadMB: FILE_LIMIT_GR_MB, messageLength: 3000,
    stream: { maxHeight: 1440, maxFps: 60 }, dailyMultiplier: 1.5, animatedAvatar: false, customTheme: false
  },
  plus: {
    id: 'plus', name: 'GR', price: 30000,
    multiplier: 2, discount: 0.2, uploadMB: FILE_LIMIT_GR_MB, messageLength: 4000,
    stream: { maxHeight: 2160, maxFps: 120 }, dailyMultiplier: 2, animatedAvatar: true, customTheme: true
  }
};

const GR_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

// Itens em destaque mudam todo dia (determinístico pela data), com 20% de desconto
function featuredItems(date = new Date()) {
  const day = Math.floor(date.getTime() / 86400000);
  const pool = SHOP_ITEMS.filter(i => !i.grOnly);
  const picks = [];
  let seed = day * 9301 + 49297;
  while (picks.length < 4 && picks.length < pool.length) {
    seed = (seed * 9301 + 49297) % 233280;
    const item = pool[Math.floor((seed / 233280) * pool.length)];
    if (!picks.includes(item.id)) picks.push(item.id);
  }
  return { day, items: picks, discount: 0.2 };
}

module.exports = { FILE_LIMIT_MB, FILE_LIMIT_GR_MB, RARITIES, CATEGORIES, EQUIP_SLOTS, SHOP_ITEMS, BUNDLES, GR_TIERS, GR_DURATION_MS, featuredItems };
