// Exemplo de bot. Crie a chave no app, em Configurações do servidor > Bots > Bot de programador, e execute
// (quem cuida do servidor inteiro também pode usar o "Token para bots" que aparece no console):
//   set BOT_TOKEN=seu_token&& node bot-example.js        (Windows cmd)
//   $env:BOT_TOKEN="seu_token"; node bot-example.js     (PowerShell)
const { io } = require('socket.io-client');

const bot = io(process.env.SERVER_URL || 'http://localhost:3000/bots', {
  auth: { botName: 'GRBot', token: process.env.BOT_TOKEN }
});

bot.on('connect', () => console.log('GRBot conectado!'));
bot.on('connect_error', (err) => console.error('Não conectou:', err.message));

bot.on('messageCreate', ({ channelId, author, content }) => {
  const cmd = String(content || '').trim().toLowerCase();
  if (cmd === '!ping') bot.emit('message:send', { channelId, content: `Pong, ${author}!` });
  if (cmd === '!ajuda') bot.emit('message:send', { channelId, content: 'Comandos: `!ping`, `!ajuda`, `!hora`' });
  if (cmd === '!hora') bot.emit('message:send', { channelId, content: `Agora são ${new Date().toLocaleTimeString('pt-BR')}.` });
});
