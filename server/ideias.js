// Mural de ideias: qualquer pessoa sugere e vota; a equipe diz o que está fazendo e o que ficou pronto.
// O número de votos é público, mas a lista de quem votou nunca sai do servidor.
const SITUACOES = ['aberta', 'fazendo', 'pronta', 'nao'];
const EM_JOGO = ['aberta', 'fazendo'];
const POR_PAGINA = 100, MAXIMO = 2000, ABERTAS_POR_PESSOA = 5, INTERVALO = 10 * 60000, VOTOS_PARA_FICAR = 3;

// O título vai dentro de uma mensagem do Sistema: sem marcação, link nem @everyone escritos por outra pessoa.
const semMarcacao = (t) => String(t).replace(/[*~|`<>]/g, '').replace(/\[/g, '(').replace(/\]/g, ')').replace(/_{2,}/g, '_')
  .replace(/@(?=everyone|here)/g, '@\u200b').replace(/:\/\//g, ': //').replace(/\s+/g, ' ').trim();

// "Botões maiores" e "botão maior" precisam se achar: sem acento, sem palavra vazia e só o começo de cada uma.
const VAZIAS = new Set('com para por que uma uns umas dos das nos nas mais mas ter tem ser quero queria seria poder podia app nitegr the and'.split(' '));
const palavras = (t) => [...new Set(String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u)
  .filter(p => p.length > 2 && !VAZIAS.has(p)).map(p => p.slice(0, 5)))];

// s: { db(), now, str, nome(texto, max), id(), adm(uid), impedido(uid), silenciado(uid), espera(chave, ms), salvar(), registrar(quem, acao, alvo), avisar(uid, texto), publicar(texto), pedidoMudou(ticket), novidade() }
module.exports = function criarMural(s) {
  const lista = () => s.db().ideias;
  const achar = (id) => lista().find(i => i.id === s.str(id, 60));
  const fail = (error) => ({ ok: false, error });
  const ver = (i, me) => ({
    id: i.id, titulo: i.titulo, texto: i.texto, situacao: i.situacao, resposta: i.resposta || '', createdAt: i.createdAt, prontaEm: i.prontaEm || 0,
    autor: i.uid && s.db().users[i.uid] ? i.uid : null, votos: i.votos.length, votei: i.votos.includes(me.id), minha: i.uid === me.id,
    podeApagar: s.adm(me.id) || (i.uid === me.id && i.votos.length < VOTOS_PARA_FICAR)
  });
  const prontas = () => lista().filter(i => i.situacao === 'pronta').sort((a, b) => (b.prontaEm || 0) - (a.prontaEm || 0));

  function conferirTexto(data) {
    const titulo = s.nome(data.titulo, 80), texto = s.str(data.texto, 600).trim().replace(/\n{3,}/g, '\n\n');
    return titulo.length < 5 ? { erro: 'Escreva um título com pelo menos 5 letras.' } : { titulo, texto };
  }
  // O mural não cresce para sempre: saem primeiro as recusadas mais antigas, depois as prontas.
  const temVaga = () => lista().length < MAXIMO || lista().some(i => ['nao', 'pronta'].includes(i.situacao));
  function abrirVaga() {
    if (lista().length < MAXIMO) return true;
    for (const sit of ['nao', 'pronta']) {
      const i = lista().findIndex(x => x.situacao === sit);
      if (i >= 0) { lista().splice(i, 1); return true; }
    }
    return false;
  }
  function guardar(uid, { titulo, texto }, extra = {}) {
    const i = { id: s.id(), uid, titulo, texto, votos: uid ? [uid] : [], situacao: 'aberta', resposta: '', createdAt: s.now(), ...extra };
    lista().push(i); // sempre no fim: pôr no começo faria o banco regravar todas as linhas
    s.salvar();
    return i;
  }

  function registrar(on, adminOn) {
    on('ideias:list', (data, me) => {
      const no = s.impedido(me.id);
      if (no) return fail(no);
      const situacao = SITUACOES.includes(data.situacao) ? data.situacao : null;
      const todas = situacao === 'pronta' ? prontas() : lista().filter(i => (situacao ? i.situacao === situacao : EM_JOGO.includes(i.situacao)));
      if (data.ordem === 'novas') todas.sort((a, b) => b.createdAt - a.createdAt);
      else if (situacao !== 'pronta') todas.sort((a, b) => b.votos.length - a.votos.length || b.createdAt - a.createdAt);
      const pular = Math.min(MAXIMO, Math.max(0, Math.floor(Number(s.str(data.pular, 6))) || 0));
      return { ok: true, total: todas.length, ideias: todas.slice(pular, pular + POR_PAGINA).map(i => ver(i, me)) };
    });

    on('ideias:novidades', (data, me) => {
      const no = s.impedido(me.id);
      if (no) return fail(no);
      me.muralVisto = s.now();
      s.salvar();
      return { ok: true, ideias: prontas().slice(0, 10).map(i => ver(i, me)) };
    });

    on('ideias:parecidas', (data, me) => {
      if (s.impedido(me.id)) return { ok: true, ideias: [] };
      const busca = palavras(s.str(data.titulo, 80));
      if (!busca.length) return { ok: true, ideias: [] };
      const achadas = [];
      for (const i of lista()) {
        if (i.situacao === 'nao') continue;
        const tem = palavras(i.titulo), iguais = busca.filter(p => tem.includes(p)).length;
        if (iguais && iguais / Math.min(busca.length, tem.length) >= .5) achadas.push([iguais, i]);
      }
      return { ok: true, ideias: achadas.sort((a, b) => b[0] - a[0] || b[1].votos.length - a[1].votos.length).slice(0, 3).map(([, i]) => ver(i, me)) };
    });

    on('ideias:criar', (data, me) => {
      const no = s.impedido(me.id, { escrever: true });
      if (no) return fail(no);
      const novo = conferirTexto(data);
      if (novo.erro) return fail(novo.erro);
      if (!s.adm(me.id)) {
        if (lista().filter(i => i.uid === me.id && i.situacao === 'aberta').length >= ABERTAS_POR_PESSOA) return fail('Você já tem 5 ideias abertas. Espere a equipe responder alguma delas.');
      }
      if (!temVaga()) return fail('O mural está cheio. Vote nas ideias que já estão lá.');
      if (!s.adm(me.id) && !s.espera(`ideia:${me.id}`, INTERVALO)) return fail('Espere 10 minutos entre uma ideia e outra.');
      abrirVaga(); // só depois de tudo conferido: um pedido recusado não pode tirar a ideia de ninguém
      return { ok: true, ideia: ver(guardar(me.id, novo), me), text: 'Sua ideia está no mural.' };
    }, { limit: 5, flush: true });

    // "votar" diz o que a pessoa quer: repetir o pedido numa internet ruim não desfaz o voto
    on('ideias:votar', (data, me) => {
      const i = achar(data.id);
      const no = s.impedido(me.id, { votar: true });
      if (no) return fail(no);
      if (!i) return fail('Esta ideia não está mais no mural.');
      if (!EM_JOGO.includes(i.situacao)) return fail('Esta ideia já foi encerrada.');
      const tinha = i.votos.includes(me.id), quer = typeof data.votar === 'boolean' ? data.votar : !tinha;
      if (quer !== tinha) {
        i.votos = quer ? [...i.votos, me.id] : i.votos.filter(v => v !== me.id);
        s.salvar();
      }
      return { ok: true, ideia: ver(i, me) };
    });

    on('ideias:apagar', (data, me) => {
      const i = achar(data.id);
      if (!i) return fail('Esta ideia não está mais no mural.');
      if (!s.adm(me.id)) {
        if (i.uid !== me.id) return fail('Só quem escreveu ou a equipe pode apagar esta ideia.');
        if (i.votos.length >= VOTOS_PARA_FICAR) return fail('Outras pessoas já votaram nesta ideia, então só a equipe pode apagar.');
      }
      s.db().ideias = lista().filter(x => x !== i);
      if (i.uid !== me.id) s.registrar(me.id, `Apagou a ideia "${i.titulo}" do mural`, i.uid);
      s.salvar();
      return { ok: true, text: 'Ideia apagada.' };
    }, { limit: 10 });

    adminOn('admin:ideia-situacao', (data, me) => {
      const i = achar(data.id);
      if (!i) return fail('Esta ideia não está mais no mural.');
      if (!SITUACOES.includes(data.situacao)) return fail('Situação inválida.');
      const resposta = data.resposta === undefined ? i.resposta || '' : s.str(data.resposta, 400).trim();
      const mudou = i.situacao !== data.situacao, respondeu = !!resposta && resposta !== i.resposta;
      if (!mudou && resposta === (i.resposta || '')) return { ok: true, ideia: ver(i, me) };
      i.situacao = data.situacao;
      i.resposta = resposta;
      const titulo = semMarcacao(i.titulo);
      const outros = i.votos.filter(v => v !== i.uid);
      if (mudou && i.situacao === 'pronta') {
        i.prontaEm = s.now();
        // voltar atrás e marcar de novo não avisa todo mundo outra vez
        if (!i.anunciada) {
          i.anunciada = true;
          const autor = i.uid && s.db().users[i.uid];
          s.publicar(`Saiu do mural: **${titulo}**.${autor ? ` Obrigado pela ideia, **${semMarcacao(autor.displayName)}**!` : ''}${resposta ? `\n${resposta}` : ''}`);
          if (i.uid) s.avisar(i.uid, `Sua ideia ficou pronta: ${titulo}`);
          for (const v of outros) s.avisar(v, `Ficou pronta uma ideia em que você votou: ${titulo}`);
          s.novidade();
        }
      } else if (i.uid && i.uid !== me.id) {
        if (mudou && i.situacao === 'fazendo') s.avisar(i.uid, `A equipe começou a fazer a sua ideia: ${titulo}`);
        else if (mudou || respondeu) s.avisar(i.uid, `A equipe respondeu a sua ideia no mural: ${titulo}`);
      }
      s.registrar(me.id, `${mudou ? 'Mudou a situação da' : 'Respondeu a'} ideia "${i.titulo}" (${i.situacao})`, i.uid);
      s.salvar();
      return { ok: true, ideia: ver(i, me) };
    });

    // O pedido é particular: vai para o mural só o texto que a equipe conferiu, e sem o nome de quem pediu.
    adminOn('admin:ideia-de-pedido', (data, me) => {
      const t = s.db().tickets.find(x => x.id === s.str(data.ticketId, 60));
      if (!t || t.kind !== 'ideia') return fail('Pedido não encontrado.');
      if (t.ideiaId && achar(t.ideiaId)) return fail('Este pedido já está no mural.');
      const novo = conferirTexto(data);
      if (novo.erro) return fail(novo.erro);
      if (!abrirVaga()) return fail('O mural está cheio. Encerre algumas ideias antes.');
      // pedido de quem não conseguiu entrar não tem conta (uid nulo): a ideia começa sem voto
      const dono = t.uid && s.db().users[t.uid] ? t.uid : null;
      const i = guardar(null, novo, { votos: dono ? [dono] : [] });
      t.ideiaId = i.id;
      t.replies.push({ by: 'equipe', text: `Sua ideia foi para o Mural de ideias, sem o seu nome: ${i.titulo}`, at: s.now() });
      if (t.status === 'novo') t.status = 'analisando';
      t.updatedAt = s.now();
      s.registrar(me.id, `Pôs no mural a ideia "${i.titulo}"`);
      s.salvar();
      s.pedidoMudou(t);
      return { ok: true, ideia: ver(i, me), text: 'A ideia está no mural.' };
    });
  }

  // conta nova não ganha bolinha por causa do que ficou pronto antes de ela existir
  const temNovidade = (u) => (prontas()[0]?.prontaEm || 0) > Math.max(u.muralVisto || 0, u.createdAt || 0);

  return { registrar, temNovidade };
};
