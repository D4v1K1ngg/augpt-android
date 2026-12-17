/**
 * AuGPT Android — interface. Pesquisa na web + voz + modelo local, nada mais.
 */
import { MODELOS, modeloDaUrl } from './modelos.js';
import * as motor from './motor.js';
import { responder, PROFUNDIDADE } from './agente.js';
import { ouvir, pararDeOuvir, estaOuvindo, falar, calar } from './voz.js';
import { md, esc } from './md.js';
import { usarSearxng, testarSearxng } from './pesquisa.js';
import * as sx from './searxng.js';
import { App } from '@capacitor/app';

const $ = (id) => document.getElementById(id);
const VERSAO = '0.1.0';

/* ------------------------------ estado ------------------------------ */

const PADRAO = {
  modelo: null,
  modo: 'auto', // auto | sempre | nunca
  profundidade: 'normal',
  threads: 6,
  contexto: 8192,
  lerRespostas: 'voz', // nunca | voz (quando perguntei falando) | sempre
  enviarAoFalar: true,
  velocidadeVoz: 1.05,
  extras: [], // modelos adicionados por URL
  gpu: true, // Gemma 4 (LiteRT-LM) tenta a GPU primeiro
  searxng: 'off', // off | termux | externo
  searxngUrl: '', // servidor externo (ex.: o PC: http://192.168.0.10:8888)
};
const ler = (k, p) => { try { return JSON.parse(localStorage.getItem(k)) ?? p; } catch { return p; } };
const cfg = { ...PADRAO, ...ler('augpt.cfg', {}) };
const salvarCfg = () => localStorage.setItem('augpt.cfg', JSON.stringify(cfg));
let historico = ler('augpt.conversa', []); // [{ role, content, fontes?, info? }]
const salvarConversa = () => localStorage.setItem('augpt.conversa', JSON.stringify(historico.slice(-40)));

const todos = () => [...MODELOS, ...cfg.extras];
const modeloAtual = () => todos().find((m) => m.id === cfg.modelo) || null;

const estado = { gerando: false, carregando: false, perguntouFalando: false, downloads: {}, searxng: 'off' };

/* ------------------------------ SearXNG ------------------------------ */

/** Aplica a escolha do SearXNG e confere se ele responde. estado.searxng: off | ok | iniciando | fora */
async function prepararSearxng({ iniciarSeParado = true } = {}) {
  const url = cfg.searxng === 'termux' ? sx.URL_LOCAL : cfg.searxng === 'externo' ? cfg.searxngUrl : '';
  usarSearxng(url);
  if (!url) { estado.searxng = 'off'; return atualizarModo(); }
  estado.searxng = 'iniciando';
  atualizarModo();
  let ok = await testarSearxng(url);
  if (!ok && cfg.searxng === 'termux' && iniciarSeParado && motor.nativo) {
    try { ok = await sx.iniciar(); } catch (e) { console.warn('[searxng]', e); }
  }
  estado.searxng = ok ? 'ok' : 'fora';
  atualizarModo();
  return ok;
}

/* ------------------------------ utilidades ------------------------------ */

function aviso(texto, ms = 2600) {
  const el = $('aviso');
  el.textContent = texto;
  el.classList.add('ver');
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => el.classList.remove('ver'), ms);
}
const rolar = (forcar) => {
  const c = $('conversa');
  if (forcar || c.scrollHeight - c.scrollTop - c.clientHeight < 160) c.scrollTop = c.scrollHeight;
};
const gb = (b) => `${(b / 1e9).toFixed(b > 1e9 ? 2 : 1)} GB`;
const ICONES = {
  falar: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  copiar: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  refazer: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/></svg>',
  seta: '<svg class="seta" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
};

/* ------------------------------ topo e modo ------------------------------ */

function atualizarTopo() {
  const m = modeloAtual();
  const chip = $('chipModelo');
  chip.classList.toggle('pronto', !!m && motor.modeloCarregado() === m.id);
  chip.classList.toggle('carregando', estado.carregando);
  const be = motor.modeloCarregado() === m?.id ? motor.backendCarregado() : null;
  $('nomeModelo').textContent = !m ? 'sem modelo · toque para baixar' : estado.carregando ? `${m.nome} · carregando…` : `${m.nome}${be ? ` · ${be.toUpperCase()}` : ''}`;
  $('orbe').classList.toggle('trabalhando', estado.gerando || estado.carregando);
}

const MODOS = {
  auto: { rotulo: 'Pesquisa: automática', dica: 'O AuGPT decide quando buscar na web' },
  sempre: { rotulo: 'Pesquisa: sempre', dica: 'Toda pergunta busca na web' },
  nunca: { rotulo: 'Pesquisa: desligada', dica: 'Só o modelo, sem internet' },
};
function atualizarModo() {
  const b = $('btnModo');
  b.innerHTML = `<svg viewBox="0 0 24 24" style="width:14px;height:14px"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>${MODOS[cfg.modo].rotulo}`;
  b.classList.toggle('ligada', cfg.modo !== 'nunca');
  const sxTxt = { ok: ' · SearXNG ✓', iniciando: ' · SearXNG iniciando…', fora: ' · SearXNG fora do ar' }[estado?.searxng] || '';
  $('dica').textContent = `${MODOS[cfg.modo].dica} · ${PROFUNDIDADE[cfg.profundidade].nome}${sxTxt}`;
}
$('btnModo').onclick = () => {
  const ordem = ['auto', 'sempre', 'nunca'];
  cfg.modo = ordem[(ordem.indexOf(cfg.modo) + 1) % 3];
  salvarCfg();
  atualizarModo();
};

/* ------------------------------ conversa ------------------------------ */

function boasVindas() {
  const m = modeloAtual();
  const c = $('conversa');
  if (!m) {
    c.innerHTML = `<div class="boas-vindas">
      <div class="orbe"><i></i></div>
      <h1>AuGPT no seu celular</h1>
      <p>Pesquisa na web, voz e um modelo de IA rodando direto no aparelho. Para começar, baixe um modelo (uma vez só).</p>
      <button class="botao" id="bvBaixar" type="button">Escolher modelo</button>
    </div>`;
    $('bvBaixar').onclick = abrirAjustes;
    return;
  }
  const ideias = [
    'Melhores fones intra-auriculares para PUBG no PC',
    'RTX 5070 Ti ou 5080: qual vale mais a pena hoje?',
    'Quais as notícias de tecnologia de hoje?',
    'Me explica como funciona o DLSS 4',
  ];
  c.innerHTML = `<div class="boas-vindas">
    <div class="orbe"><i></i></div>
    <h1>O que vamos pesquisar?</h1>
    <p>Pergunte digitando ou toque no microfone.</p>
    <div class="sugestoes">${ideias.map((i) => `<button class="sugestao" type="button">${esc(i)}</button>`).join('')}</div>
  </div>`;
  c.querySelectorAll('.sugestao').forEach((b) => (b.onclick = () => enviar(b.textContent)));
}

function desenharUsuario(texto) {
  const el = document.createElement('div');
  el.className = 'msg usuario';
  el.innerHTML = `<div class="balao">${esc(texto)}</div>`;
  $('conversa').append(el);
  return el;
}

function desenharResposta(m, indice) {
  const el = document.createElement('div');
  el.className = 'msg assistente';
  el.innerHTML = `<div class="resposta">${md(m.content, m.fontes)}</div>`;
  if (m.fontes?.length) el.append(cartoesFontes(m.fontes));
  el.append(barraAcoes(m, indice));
  $('conversa').append(el);
  return el;
}

function cartoesFontes(fontes) {
  const d = document.createElement('div');
  d.className = 'fontes';
  d.innerHTML = fontes
    .map((f) => `<a class="fonte" href="${esc(f.url)}" target="_blank" rel="noopener"><b>${f.n}</b><span class="site">${esc(f.site)}</span><span class="tit">${esc(f.titulo)}</span></a>`)
    .join('');
  return d;
}

function barraAcoes(m, indice) {
  const d = document.createElement('div');
  d.className = 'acoes';
  d.innerHTML = `<button class="icone" data-a="falar" aria-label="Ler em voz alta">${ICONES.falar}</button>
    <button class="icone" data-a="copiar" aria-label="Copiar">${ICONES.copiar}</button>
    ${indice === historico.length - 1 ? `<button class="icone" data-a="refazer" aria-label="Refazer">${ICONES.refazer}</button>` : ''}
    <span class="info">${m.info ? esc(m.info) : ''}</span>`;
  d.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'falar') { aviso('Lendo… toque de novo para parar'); if (d.dataset.falando) { delete d.dataset.falando; calar(); } else { d.dataset.falando = 1; await falar(m.content, { velocidade: cfg.velocidadeVoz }); delete d.dataset.falando; } }
    if (a === 'copiar') { await navigator.clipboard?.writeText(m.content).catch(() => {}); aviso('Copiado'); }
    if (a === 'refazer' && !estado.gerando) {
      const pergunta = historico[historico.length - 2]?.content;
      historico = historico.slice(0, -2);
      salvarConversa();
      redesenhar();
      if (pergunta) enviar(pergunta);
    }
  };
  return d;
}

function redesenhar() {
  const c = $('conversa');
  c.innerHTML = '';
  if (!historico.length) return boasVindas();
  historico.forEach((m, i) => (m.role === 'user' ? desenharUsuario(m.content) : desenharResposta(m, i)));
  rolar(true);
}

/* ------------------------------ cockpit (andamento do agente) ------------------------------ */

function criarCockpit(el) {
  const d = document.createElement('details');
  d.className = 'cockpit';
  d.open = true;
  d.innerHTML = `<summary><span class="resumo-cockpit">Entendendo o pedido…</span>${ICONES.seta}</summary><ol class="passos"></ol>`;
  el.prepend(d);
  const lista = d.querySelector('.passos');
  const resumo = d.querySelector('.resumo-cockpit');
  const passos = {};
  const paginas = new Map();
  const passo = (id, titulo) => {
    Object.values(passos).forEach((p) => { if (p.classList.contains('ativo')) { p.classList.remove('ativo'); p.classList.add('feito'); } });
    const li = document.createElement('li');
    li.className = 'passo ativo';
    li.innerHTML = `<span class="marca-passo"></span><div><div class="titulo-passo">${titulo}</div><div class="etiquetas"></div></div>`;
    lista.append(li);
    passos[id] = li;
    resumo.textContent = titulo;
    rolar();
    return li.querySelector('.etiquetas');
  };
  const etiqueta = (onde, texto, classe = '') => {
    const s = document.createElement('span');
    s.className = `etiqueta ${classe}`;
    s.textContent = texto;
    onde.append(s);
    return s;
  };
  return {
    etapa(nome, dados = {}) {
      if (nome === 'entender') passo('entender', 'Entendendo o pedido');
      if (nome === 'buscar') {
        const e = passo('buscar', `Buscando na web (${dados.consultas.length})`);
        dados.consultas.forEach((q) => etiqueta(e, `“${q}”`));
      }
      if (nome === 'ler') {
        const e = passo('ler', `Lendo ${dados.paginas.length} páginas`);
        dados.paginas.forEach((p) => paginas.set(p.url, etiqueta(e, p.site, 'lendo')));
        this._ler = e;
      }
      if (nome === 'pagina') {
        if (dados.nova) paginas.set(dados.url, etiqueta(this._ler, dados.site, 'lendo'));
        else { const s = paginas.get(dados.url); if (s) s.className = `etiqueta ${dados.ok ? 'ok' : 'falhou'}`; }
      }
      if (nome === 'escrever') {
        const t = dados.semPesquisa ? 'Respondendo sem pesquisar' : dados.semResultados ? 'A busca não respondeu — usando o que o modelo sabe' : `Escrevendo com ${dados.fontes} fontes`;
        passo('escrever', t);
      }
    },
    fim(segundos) {
      Object.values(passos).forEach((p) => { p.classList.remove('ativo'); p.classList.add('feito'); });
      resumo.textContent = `Concluído em ${segundos.toFixed(0)} s`;
      d.open = false;
    },
  };
}

/* ------------------------------ enviar ------------------------------ */

async function garantirModelo() {
  const m = modeloAtual();
  if (!m) { abrirAjustes(); throw new Error('Escolha e baixe um modelo primeiro.'); }
  if (!(await motor.baixado(m))) { abrirAjustes(); throw new Error(`O ${m.nome} ainda não foi baixado.`); }
  if (motor.modeloCarregado() === m.id) return;
  estado.carregando = true;
  atualizarTopo();
  try {
    await motor.carregar(m, { threads: cfg.threads, contexto: cfg.contexto, gpu: cfg.gpu });
  } finally {
    estado.carregando = false;
    atualizarTopo();
  }
}

async function enviar(texto) {
  texto = String(texto || '').trim();
  if (!texto || estado.gerando) return;
  const falando = estado.perguntouFalando;
  estado.perguntouFalando = false;
  $('entrada').value = '';
  ajustarAltura();
  calar();

  if (!historico.length) $('conversa').innerHTML = '';
  desenharUsuario(texto);
  rolar(true);

  const el = document.createElement('div');
  el.className = 'msg assistente';
  el.innerHTML = '<div class="resposta cursor"></div>';
  $('conversa').append(el);
  const caixa = el.querySelector('.resposta');
  const cockpit = criarCockpit(el);

  estado.gerando = true;
  $('btnEnviar').classList.add('gerando');
  atualizarTopo();
  const inicio = performance.now();
  let parcial = '';
  let quadro = 0;
  try {
    await garantirModelo();
    const r = await responder(texto, historico, { modo: cfg.modo, profundidade: cfg.profundidade }, {
      etapa: (n, d) => cockpit.etapa(n, d),
      texto: (t) => {
        parcial = t;
        if (!quadro) quadro = requestAnimationFrame(() => { quadro = 0; caixa.innerHTML = md(parcial); rolar(); });
      },
    });
    const seg = (performance.now() - inicio) / 1000;
    cockpit.fim(seg);
    const final = r.texto?.trim() || parcial.trim() || '(sem resposta)';
    const info = r.porSegundo ? `${r.porSegundo.toFixed(1)} tok/s · ${seg.toFixed(0)} s` : `${seg.toFixed(0)} s`;
    historico.push({ role: 'user', content: texto }, { role: 'assistant', content: final, fontes: r.fontes, info });
    salvarConversa();
    cancelAnimationFrame(quadro);
    caixa.classList.remove('cursor');
    caixa.innerHTML = md(final, r.fontes);
    if (r.fontes?.length) el.append(cartoesFontes(r.fontes));
    el.append(barraAcoes(historico[historico.length - 1], historico.length - 1));
    rolar();
    if (cfg.lerRespostas === 'sempre' || (cfg.lerRespostas === 'voz' && falando)) falar(final, { velocidade: cfg.velocidadeVoz });
  } catch (e) {
    console.error(e);
    caixa.classList.remove('cursor');
    caixa.innerHTML = `<p class="erro">${esc(e.message || String(e))}</p>`;
    cockpit.fim((performance.now() - inicio) / 1000);
  } finally {
    estado.gerando = false;
    $('btnEnviar').classList.remove('gerando');
    atualizarTopo();
  }
}

/* ------------------------------ compositor ------------------------------ */

const entrada = $('entrada');
function ajustarAltura() {
  entrada.style.height = 'auto';
  entrada.style.height = `${Math.min(entrada.scrollHeight, 160)}px`;
}
entrada.addEventListener('input', ajustarAltura);
entrada.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(entrada.value); }
});
$('btnEnviar').onclick = () => (estado.gerando ? motor.parar() : enviar(entrada.value));

$('btnMic').onclick = async () => {
  const btn = $('btnMic');
  if (estaOuvindo()) { await pararDeOuvir(); return; }
  calar();
  const antes = entrada.value.trim();
  const marcar = (on) => { btn.classList.toggle('ouvindo', on); $('orbe').classList.toggle('ouvindo', on); };
  marcar(true);
  try {
    await ouvir({
      aoParcial: (t) => { entrada.value = antes ? `${antes} ${t}` : t; ajustarAltura(); },
      aoFim: (t) => {
        marcar(false);
        if (t) { entrada.value = antes ? `${antes} ${t}` : t; ajustarAltura(); }
        if (cfg.enviarAoFalar && entrada.value.trim() && !estado.gerando) { estado.perguntouFalando = true; enviar(entrada.value); }
      },
      aoErro: (e) => { marcar(false); aviso(e.message); },
    });
  } catch (e) {
    marcar(false);
    aviso(e.message, 4000);
  }
};

$('btnNova').onclick = () => {
  if (estado.gerando) return;
  calar();
  historico = [];
  salvarConversa();
  redesenhar();
};

/* ------------------------------ ajustes ------------------------------ */

function abrirAjustes() {
  $('folha').hidden = false;
  desenharAjustes();
}
const fecharAjustes = () => { $('folha').hidden = true; };
$('btnAjustes').onclick = abrirAjustes;
$('chipModelo').onclick = abrirAjustes;
$('folha').addEventListener('click', (e) => { if (e.target.dataset.fechar !== undefined) fecharAjustes(); });

function segmentado(nome, opcoes, atual) {
  return `<div class="segmentado" data-campo="${nome}">${opcoes.map(([v, r]) => `<button type="button" data-v="${v}" class="${String(v) === String(atual) ? 'sel' : ''}">${r}</button>`).join('')}</div>`;
}

async function desenharAjustes() {
  const raiz = $('ajustes');
  const tamanhos = await Promise.all(todos().map((m) => motor.baixado(m)));
  const cartoes = todos().map((m, i) => {
    const dl = estado.downloads[m.id];
    const tem = tamanhos[i] > 0;
    const emUso = cfg.modelo === m.id;
    let botoes;
    if (dl) {
      botoes = `<div style="flex:1"><div class="barra"><i style="width:${(dl.p * 100).toFixed(1)}%"></i></div><div class="progresso-txt">${dl.texto}</div></div>`;
    } else if (tem) {
      botoes = `${emUso ? '<span class="selo">em uso</span>' : `<button class="botao pequeno" data-usar="${m.id}" type="button">Usar</button>`}
        <button class="botao pequeno perigo" data-apagar="${m.id}" type="button">Apagar</button>`;
    } else {
      botoes = `<button class="botao pequeno" data-baixar="${m.id}" type="button">Baixar${m.gb ? ` · ${m.gb} GB` : ''}</button>`;
    }
    return `<div class="cartao-modelo ${emUso && tem ? 'em-uso' : ''}" data-id="${m.id}">
      <div class="cab"><strong>${esc(m.nome)}</strong>${m.motor === 'litert' ? '<span class="selo">GPU</span>' : ''}<span class="tam">${m.gb ? `${m.gb} GB` : tem ? gb(tamanhos[i]) : ''}</span></div>
      <p>${esc(m.desc)}</p>
      <div class="botoes">${botoes}</div>
    </div>`;
  }).join('');

  raiz.innerHTML = `
    <div class="ajustes-topo"><button class="voltar" id="btnVoltar" type="button" aria-label="Voltar para o chat"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>Voltar</button><h2>Ajustes</h2></div>
    <h3>Modelo principal</h3>
    ${cartoes}
    <div class="url-linha"><input id="urlGguf" type="url" placeholder="Outro modelo: cole a URL de um .gguf do Hugging Face"><button class="botao pequeno secundario" id="addUrl" type="button">Adicionar</button></div>

    <h3>Pesquisa</h3>
    <div class="campo"><label>Profundidade<small>Mais páginas = resposta melhor, mas mais lenta</small></label>
      ${segmentado('profundidade', Object.entries(PROFUNDIDADE).map(([k, v]) => [k, v.nome]), cfg.profundidade)}</div>
    <div class="campo"><label>Quando pesquisar</label>${segmentado('modo', [['auto', 'Auto'], ['sempre', 'Sempre'], ['nunca', 'Nunca']], cfg.modo)}</div>
    <div class="campo"><label>SearXNG (opcional)<small>Junta Google, Brave, DuckDuckGo e outros numa busca só</small></label>
      ${segmentado('searxng', [['off', 'Desligado'], ['termux', 'Termux'], ['externo', 'Servidor']], cfg.searxng)}</div>
    <div id="painelSearxng"></div>

    <h3>Voz e áudio</h3>
    <div class="campo"><label>Ler respostas em voz alta<small>"Quando falo" = só se a pergunta foi por voz</small></label>
      ${segmentado('lerRespostas', [['nunca', 'Nunca'], ['voz', 'Quando falo'], ['sempre', 'Sempre']], cfg.lerRespostas)}</div>
    <div class="campo"><label for="chEnviar">Enviar ao terminar de falar</label><input class="chave" id="chEnviar" type="checkbox" ${cfg.enviarAoFalar ? 'checked' : ''}></div>
    <div class="campo"><label>Velocidade da voz<small id="velTxt">${cfg.velocidadeVoz.toFixed(2)}×</small></label><input id="vel" type="range" min="0.7" max="1.6" step="0.05" value="${cfg.velocidadeVoz}"></div>

    <h3>Desempenho</h3>
    <div class="campo"><label for="chGpu">Usar a GPU no Gemma 4<small>Se a GPU não iniciar, o app usa o processador</small></label><input class="chave" id="chGpu" type="checkbox" ${cfg.gpu ? 'checked' : ''}></div>
    <div class="campo"><label>Núcleos usados<small>Só nos modelos do llama.cpp (Qwen3, LFM2…)</small></label>${segmentado('threads', [[4, '4'], [6, '6'], [8, '8']], cfg.threads)}</div>
    <div class="campo"><label>Memória da conversa<small>Contexto do modelo, em tokens</small></label>${segmentado('contexto', [[4096, '4k'], [8192, '8k'], [12288, '12k']], cfg.contexto)}</div>

    <h3>Conversa</h3>
    <button class="botao pequeno perigo" id="limpar" type="button">Apagar conversa</button>

    <p class="rodape-ajustes">AuGPT Android ${VERSAO}${motor.nativo ? '' : ' · modo demonstração (navegador)'} · os modelos ficam em Android/data/com.d4v1k1ngg.augpt/files/modelos. Tudo roda no aparelho; só a pesquisa usa a internet.</p>`;

  raiz.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const seg = b.closest('.segmentado');
    if (seg) {
      const campo = seg.dataset.campo;
      const v = b.dataset.v;
      cfg[campo] = ['threads', 'contexto'].includes(campo) ? Number(v) : v;
      salvarCfg();
      atualizarModo();
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
      if (campo === 'searxng') { desenharPainelSearxng(); prepararSearxng(); }
      return;
    }
    if (b.dataset.sx) return acaoSearxng(b.dataset.sx, b);
    if (b.dataset.baixar) return baixarModelo(b.dataset.baixar);
    if (b.dataset.usar) {
      cfg.modelo = b.dataset.usar;
      salvarCfg();
      desenharAjustes();
      if (!historico.length) boasVindas();
      atualizarTopo();
      garantirModelo().catch((er) => aviso(er.message));
      return;
    }
    if (b.dataset.apagar) {
      const m = todos().find((x) => x.id === b.dataset.apagar);
      if (!confirm(`Apagar ${m.nome} do celular?`)) return;
      await motor.apagar(m);
      if (m.personalizado) cfg.extras = cfg.extras.filter((x) => x.id !== m.id);
      if (cfg.modelo === m.id) cfg.modelo = null;
      salvarCfg();
      desenharAjustes();
      atualizarTopo();
      if (!historico.length) boasVindas();
      return;
    }
    if (b.id === 'addUrl') {
      const m = modeloDaUrl($('urlGguf').value);
      if (!m) return aviso('Cole uma URL https que termine em .gguf');
      if (!todos().some((x) => x.id === m.id)) cfg.extras.push(m);
      salvarCfg();
      desenharAjustes();
      return;
    }
    if (b.id === 'limpar') { $('btnNova').onclick(); aviso('Conversa apagada'); }
  };
  $('btnVoltar').onclick = fecharAjustes;
  $('chEnviar').onchange = (e) => { cfg.enviarAoFalar = e.target.checked; salvarCfg(); };
  $('chGpu').onchange = (e) => { cfg.gpu = e.target.checked; salvarCfg(); if (modeloAtual()?.motor === 'litert') garantirModelo().catch((er) => aviso(er.message)); };
  desenharPainelSearxng();
  $('vel').oninput = (e) => { cfg.velocidadeVoz = Number(e.target.value); $('velTxt').textContent = `${cfg.velocidadeVoz.toFixed(2)}×`; salvarCfg(); };
}

/* ---------- painel do SearXNG ---------- */

async function desenharPainelSearxng() {
  const p = $('painelSearxng');
  if (!p) return;
  if (cfg.searxng === 'off') { p.innerHTML = ''; return; }
  if (cfg.searxng === 'externo') {
    p.innerHTML = `<div class="sx-caixa">
      <div class="url-linha"><input id="sxUrl" type="url" inputmode="url" placeholder="http://192.168.0.10:8888" value="${esc(cfg.searxngUrl)}"><button class="botao pequeno secundario" data-sx="testar" type="button">Salvar e testar</button></div>
      <p class="sx-nota">Ex.: o SearXNG do seu PC. Ele precisa escutar na rede (bind_address 0.0.0.0) e ter o formato <code>json</code> ligado. Fora de casa, use o endereço do Tailscale.</p>
      <p class="sx-status" id="sxStatus">${{ ok: '✅ Respondendo', fora: '❌ Não respondeu', iniciando: 'Testando…' }[estado.searxng] || ''}</p>
    </div>`;
    return;
  }
  // Termux
  p.innerHTML = '<div class="sx-caixa"><p class="sx-nota">Verificando o Termux…</p></div>';
  let e = { instalado: false, permissao: false, rodando: false };
  try { e = await sx.estado(); } catch (er) { console.warn(er); }
  const marca = (ok) => `<span class="sx-marca ${ok ? 'ok' : ''}">${ok ? '✓' : ''}</span>`;
  p.innerHTML = `<div class="sx-caixa">
    <ol class="sx-passos">
      <li>${marca(e.instalado)}<div><b>Instalar o Termux</b><small>Use a versão do F-Droid (a da Play Store não aceita comandos de outros apps).</small>
        ${e.instalado ? '' : `<a class="botao pequeno" href="${sx.LINK_TERMUX}" target="_blank" rel="noopener">Abrir F-Droid</a>`}</div></li>
      <li>${marca(e.rodando)}<div><b>Liberar o AuGPT no Termux</b><small>Copie o comando, cole no Termux e aperte Enter. É só uma vez.</small>
        <span class="sx-botoes"><button class="botao pequeno secundario" data-sx="copiar" type="button">Copiar comando</button><button class="botao pequeno secundario" data-sx="abrir" type="button" ${e.instalado ? '' : 'disabled'}>Abrir Termux</button></span></div></li>
      <li>${marca(e.permissao)}<div><b>Dar permissão ao AuGPT</b><small>"Executar comandos no ambiente Termux".</small>
        ${e.permissao ? '' : `<button class="botao pequeno" data-sx="permissao" type="button" ${e.instalado ? '' : 'disabled'}>Permitir</button>`}</div></li>
      <li>${marca(false)}<div><b>Bateria do Termux sem restrições</b><small>Bateria → Sem restrições. Sem isso o Android fecha o servidor em segundo plano.</small>
        <button class="botao pequeno secundario" data-sx="bateria" type="button" ${e.instalado ? '' : 'disabled'}>Abrir ajustes do Termux</button></div></li>
      <li>${marca(e.rodando)}<div><b>SearXNG</b><small>${e.rodando ? 'Rodando no celular ✓' : 'O AuGPT instala tudo sozinho (10–20 min, umas centenas de MB). O Termux abre para você acompanhar.'}</small>
        <span class="sx-botoes">
          ${e.rodando ? '' : `<button class="botao pequeno" data-sx="instalar" type="button" ${e.permissao ? '' : 'disabled'}>Instalar</button>`}
          ${e.rodando ? '<button class="botao pequeno secundario" data-sx="parar" type="button">Parar</button>' : `<button class="botao pequeno secundario" data-sx="iniciar" type="button" ${e.permissao ? '' : 'disabled'}>Iniciar</button>`}
          <button class="botao pequeno secundario" data-sx="instalar" type="button" ${e.permissao ? '' : 'disabled'}>Reinstalar</button>
        </span></div></li>
    </ol>
  </div>`;
}

async function acaoSearxng(acao, botao) {
  try {
    if (acao === 'copiar') { await navigator.clipboard.writeText(sx.COMANDO_LIBERAR); aviso('Comando copiado — cole no Termux'); return; }
    if (acao === 'abrir') return sx.abrirTermux();
    if (acao === 'bateria') return sx.abrirBateriaTermux();
    if (acao === 'permissao') { const r = await sx.pedirPermissao(); aviso(r.permissao ? 'Permissão concedida' : 'Permissão negada'); }
    if (acao === 'instalar') { await sx.instalar(); aviso('Instalando no Termux… volte aqui quando aparecer ✅', 5000); }
    if (acao === 'iniciar') { botao.disabled = true; botao.textContent = 'Iniciando…'; aviso((await prepararSearxng()) ? 'SearXNG rodando' : 'O SearXNG não respondeu. Já instalou?', 4000); }
    if (acao === 'parar') { await sx.parar(); estado.searxng = 'fora'; atualizarModo(); }
    if (acao === 'testar') {
      cfg.searxngUrl = $('sxUrl').value.trim();
      salvarCfg();
      $('sxStatus').textContent = 'Testando…';
      const ok = await prepararSearxng();
      $('sxStatus').textContent = ok ? '✅ Respondendo' : '❌ Não respondeu (endereço, rede ou formato json?)';
      return;
    }
  } catch (e) {
    // o erro mais comum: o comando de liberação ainda não foi colado no Termux
    aviso(/recusou|allow-external/i.test(e.message) ? 'O Termux recusou: cole o comando de liberação no Termux primeiro.' : e.message, 5000);
  }
  desenharPainelSearxng();
}

// ao voltar do Termux para o app, atualiza o painel e o estado do SearXNG
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || cfg.searxng === 'off') return;
  prepararSearxng({ iniciarSeParado: false }).then(() => { if (!$('folha').hidden) desenharPainelSearxng(); });
});

async function baixarModelo(id) {
  const m = todos().find((x) => x.id === id);
  if (!m || estado.downloads[id]) return;
  estado.downloads[id] = { p: 0, texto: 'Começando…' };
  await desenharAjustes();
  let ultimo = 0;
  try {
    await motor.baixar(m, (p, feito, total) => {
      estado.downloads[id] = { p, texto: `${(p * 100).toFixed(0)}% · ${gb(feito)} de ${gb(total)} — mantenha o app aberto` };
      if (Date.now() - ultimo > 400) {
        ultimo = Date.now();
        const card = document.querySelector(`.cartao-modelo[data-id="${id}"]`);
        const barra = card?.querySelector('.barra i');
        if (barra) {
          barra.style.width = `${(p * 100).toFixed(1)}%`;
          card.querySelector('.progresso-txt').textContent = estado.downloads[id].texto;
        }
      }
    });
    delete estado.downloads[id];
    if (!cfg.modelo || !(await motor.baixado(modeloAtual() || {}))) { cfg.modelo = id; salvarCfg(); }
    aviso(`${m.nome} pronto`);
    if (!historico.length) boasVindas();
    garantirModelo().catch(() => {});
  } catch (e) {
    delete estado.downloads[id];
    aviso(`Falha no download: ${e.message || e}`, 5000);
  }
  if (!$('folha').hidden) desenharAjustes();
  atualizarTopo();
}

/* ------------------------------ início ------------------------------ */

window.addEventListener('beforeunload', () => calar());

// botão "voltar" do Android: fecha os Ajustes; no chat, para a fala/geração; senão minimiza o app
if (motor.nativo) {
  App.addListener('backButton', () => {
    if (!$('folha').hidden) return fecharAjustes();
    if (estaOuvindo()) return pararDeOuvir();
    if (estado.gerando) return motor.parar();
    App.minimizeApp();
  });
}
atualizarModo();
atualizarTopo();
redesenhar();
if (cfg.searxng !== 'off') prepararSearxng();
// carrega o modelo em segundo plano para a primeira pergunta não esperar
(async () => {
  const m = modeloAtual();
  if (m && (await motor.baixado(m))) garantirModelo().catch((e) => aviso(e.message));
})();
