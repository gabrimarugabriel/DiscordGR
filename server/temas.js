// Galeria de temas: quem fez um tema publica as cores e as escolhas, e qualquer pessoa usa.
// Só entram cores e opções conhecidas: um tema nunca carrega CSS, endereço nem código de outra pessoa.
const OPCOES = {
  layout: ['classico', 'doca', 'lateral', 'espelho', 'foco', 'ilhas'], corners: ['soft', 'round', 'square'], vidro: ['liquido', 'suave', 'cheio'],
  font: ['inter', 'grotesk', 'system', 'rounded', 'mono', 'readable'], bubbles: ['bubble', 'flat'], wallpaper: ['none', 'stars', 'aurora', 'grid', 'dots']
};
const CORES = ['fundo', 'destaque', 'segunda', 'aviso'];
const COR = /^#[0-9a-f]{6}$/;
const POR_PAGINA = 30, POR_PESSOA = 10, MAXIMO = 3000;

// devolve só o que é tema; serve também para conferir um backup que volta
function limpar(t) {
  if (!t || typeof t !== 'object') return null;
  const out = { claro: !!t.claro };
  for (const c of CORES) { const v = typeof t[c] === 'string' ? t[c].toLowerCase() : ''; if (!COR.test(v)) return null; out[c] = v; }
  for (const [k, lista] of Object.entries(OPCOES)) out[k] = lista.includes(t[k]) ? t[k] : lista[0];
  return out;
}

// s: { db(), now(), str, nome(texto, max), id(), adm(uid), impedido(uid), espera(chave, ms), salvar(), registrar(quem, acao, alvo) }
module.exports = function criarTemas(s) {
  const lista = () => s.db().temas;
  const fail = (error) => ({ ok: false, error });
  const ver = (t, me) => ({ ...limpar(t), id: t.id, nome: t.nome, autor: s.db().users[t.uid]?.displayName || '', usos: t.usos.length, createdAt: t.createdAt, podeApagar: t.uid === me.id || s.adm(me.id) });

  function registrar(on) {
    on('temas:lista', (data, me) => {
      const l = lista().filter(t => data.ordem !== 'meus' || t.uid === me.id);
      l.sort((a, b) => (data.ordem === 'usados' ? b.usos.length - a.usos.length : 0) || b.createdAt - a.createdAt);
      const pular = Math.min(MAXIMO, Math.max(0, Math.floor(Number(s.str(data.pular, 6))) || 0));
      return { ok: true, total: l.length, temas: l.slice(pular, pular + POR_PAGINA).map(t => ver(t, me)) };
    }, { limit: 30 });

    on('temas:publicar', (data, me) => {
      const no = s.impedido(me.id);
      if (no) return fail(no);
      const nome = s.nome(data.nome, 30), t = limpar(data);
      if (nome.length < 2) return fail('Dê um nome ao tema.');
      if (!t) return fail('As cores do tema não são válidas.');
      if (lista().filter(x => x.uid === me.id).length >= POR_PESSOA) return fail('Você já publicou 10 temas. Apague um para publicar outro.');
      if (lista().length >= MAXIMO) return fail('A galeria está cheia no momento.');
      if (!s.espera(`tema:${me.id}`, 20000)) return fail('Espere um pouco antes de publicar outro tema.');
      const novo = { id: s.id(), uid: me.id, nome, ...t, usos: [], createdAt: s.now() };
      lista().push(novo);
      s.salvar();
      return { ok: true, tema: ver(novo, me) };
    }, { limit: 6 });

    on('temas:usar', (data, me) => {
      const t = lista().find(x => x.id === s.str(data.id, 40));
      if (!t) return fail('Este tema não existe mais.');
      if (t.uid !== me.id && !t.usos.includes(me.id)) { t.usos.push(me.id); s.salvar(); }
      return { ok: true };
    }, { limit: 30 });

    on('temas:apagar', (data, me) => {
      const t = lista().find(x => x.id === s.str(data.id, 40));
      if (!t) return fail('Este tema não existe mais.');
      if (t.uid !== me.id && !s.adm(me.id)) return fail('Só quem publicou pode apagar.');
      s.db().temas = lista().filter(x => x !== t);
      if (t.uid !== me.id) s.registrar(me.id, `Apagou o tema "${t.nome}"`, t.uid);
      s.salvar();
      return { ok: true };
    }, { limit: 20 });
  }
  return { registrar };
};
module.exports.limpar = limpar;
