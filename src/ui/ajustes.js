/**
 * Ajustes em páginas: Modelos · Pesquisa · Voz e áudio · Aparência · Avançado · Sobre.
 */
import { $, cfg, salvarCfg, todosModelos, acharModelo, estado, aviso, gb, ICONES, ouvir as ouvirEvento, avisar, VERSAO_WEB, geracaoDe } from '../estado.js';
import { Sistema, nativo as sistemaNativo } from '../sistema.js';
import { Nativo } from '../nativo.js';
import { esc } from '../md.js';
import { modeloDaUrl } from '../modelos.js';
import * as motor from '../motor.js';
import * as dl from '../downloads.js';
import { aparelho, avaliar, recomendar, ROTULO_NIVEL, memoriaNecessaria } from '../aparelho.js';
import { PROFUNDIDADE } from '../agente.js';
import { falar, motorUsado, erroVoz } from '../voz.js';
import * as sx from '../searxng.js';
import * as jarvis from '../jarvis.js';
import * as supertonic from '../supertonic.js';
import * as embeddings from '../embeddings.js';
import * as visaoClip from '../visao.js';
import * as acoesCel from '../acoes.js';
import { abrirAtualizacao } from './atualizacao.js';
import { paginaExecucoes } from './execucoes.js';
import { abrirFolha, empurrar, redesenharFolha, paginaAtual, fecharFolha, voltarFolha } from './folha.js';

let acoes = {}; // vindas do main: trocarModelo, prepararSearxng, limparConversas
export const configurarAjustes = (a) => { acoes = a; };

/* ------------------------------ peças ------------------------------ */

function segmentado(nome, opcoes, atual) {
  return `<div class="segmentado" data-campo="${nome}">${opcoes.map(([v, r]) => `<button type="button" data-v="${v}" class="${String(v) === String(atual) ? 'sel' : ''}">${r}</button>`).join('')}</div>`;
}
const campo = (rotulo, dica, controle) => `<div class="campo"><label>${rotulo}${dica ? `<small>${dica}</small>` : ''}</label>${controle}</div>`;
const chave = (id, ligado) => `<input class="chave" id="${id}" type="checkbox" ${ligado ? 'checked' : ''}>`;

/** Liga os segmentados de uma página: ao tocar, grava em cfg[campo] e chama aoMudar(campo). */
function ligarSegmentados(el, aoMudar) {
  el.querySelectorAll('.segmentado').forEach((seg) => {
    seg.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const c = seg.dataset.campo;
      cfg[c] = ['threads', 'contexto', 'detalheImagem'].includes(c) ? Number(b.dataset.v) : b.dataset.v;
      salvarCfg();
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
      aoMudar?.(c);
      avisar('ajustes', c);
    };
  });
}

const selo = (nivel) => (nivel && ROTULO_NIVEL[nivel] ? `<span class="nivel nivel-${nivel}">${ROTULO_NIVEL[nivel]}</span>` : '');
const velocidade = (id) => (cfg.velocidades[id]?.media ? `${cfg.velocidades[id].media.toFixed(1)} tok/s neste celular` : '');

/* ------------------------------ início ------------------------------ */

// agrupados: primeiro o que mexe na IA, depois o assistente, o app e por último o técnico
const GRUPOS = [
  ['Inteligência', [
    ['modelos', 'Modelos', 'Baixar, importar e escolher', ICONES.modelos],
    ['geracao', 'Geração', 'Temperatura, instruções e tamanho por modelo', ICONES.ajustes],
    ['pesquisa', 'Pesquisa', 'Quando pesquisar, profundidade e SearXNG', ICONES.lupa],
    ['imagens', 'Imagens', 'Ver fotos, detalhe e identificação', ICONES.imagem],
  ]],
  ['Assistente', [
    ['voz', 'Voz e áudio', 'Conversa por voz, ditado e leitura', ICONES.onda],
    ['assistente', 'Assistente do celular', 'Segurar o botão, tela de bloqueio, “Hey Jarvis”', ICONES.falar],
    ['rotinas', 'Rotinas', '“Bom dia” e outras sequências de pedidos', ICONES.raio],
    ['memoria', 'Memória', 'O que o AuGPT sabe sobre você', ICONES.lampada],
    ['integracoes', 'Integrações', 'Alarme, agenda, contatos, WhatsApp, mapas…', ICONES.app],
    ['notificacoes', 'Resumo de notificações', '“O que eu perdi?” · tudo fica no celular', ICONES.sino],
  ]],
  ['App', [
    ['aparencia', 'Aparência', 'Tema claro ou escuro e tamanho do texto', ICONES.pincel],
    ['atalhos', 'Widget e atalhos', 'Tela inicial, botão lateral, barra de notificações', ICONES.app],
    ['segundo', 'Segundo plano', 'Continuar fora da tela e avisar quando ficar pronta', ICONES.relogio],
  ]],
  ['Sistema', [
    ['avancado', 'Avançado', 'GPU, MTP, núcleos e memória', ICONES.chip],
    ['velocidade', 'Teste de velocidade', 'Leitura e geração dos modelos', ICONES.raio],
    ['execucoes', 'Execuções', 'Registro de cada resposta · exportar', ICONES.registro],
    ['sobre', 'Sobre', 'Versão, aparelho e dados', ICONES.info],
  ]],
];

export const paginaInicio = {
  titulo: 'Ajustes',
  desenhar(el) {
    el.innerHTML = GRUPOS.map(([grupo, itens]) => `<p class="grupo-titulo">${grupo}</p><div class="menu-secoes">${itens.map(([id, t, d, ic]) => `
      <button class="item-secao" data-secao="${id}" type="button"><span class="ic">${ic}</span><span class="txt"><b>${t}</b><small>${d}</small></span>${ICONES.direita}</button>`).join('')}</div>`).join('');
    el.onclick = (e) => {
      const id = e.target.closest('[data-secao]')?.dataset.secao;
      if (id) empurrar(PAGINAS[id]);
    };
  },
};

export const abrirAjustes = (secao) => {
  abrirFolha(paginaInicio);
  if (secao) empurrar(PAGINAS[secao]);
};

/* ------------------------------ modelos ------------------------------ */

let desligarDl = null;

export const paginaModelos = {
  titulo: 'Modelos',
  aoSair() { desligarDl?.(); desligarDl = null; },
  async desenhar(el) {
    const a = await aparelho();
    const lista = todosModelos();
    const tamanhos = await Promise.all(lista.map((m) => motor.baixado(m)));
    const rec = recomendar(lista, a);
    const livre = await dl.espacoLivre();
    const cartoes = lista.map((m, i) => {
      const tem = tamanhos[i] > 0;
      const emUso = cfg.modelo === m.id && tem;
      const av = avaliar(m, a);
      let botoes;
      if (dl.baixando(m.id)) {
        const p = dl.progresso(m.id);
        botoes = `<div class="dl"><div class="barra"><i style="width:${((p?.p || 0) * 100).toFixed(1)}%"></i></div>
          <div class="dl-linha"><span class="progresso-txt">${esc(dl.textoProgresso(m.id) || 'Começando…')}</span></div>
          <div class="dl-botoes">${dl.podePausar(m.id) ? (p?.estado === 'pausado' ? `<button class="botao pequeno" data-continuar="${m.id}" type="button">▶ Continuar</button>` : `<button class="botao pequeno secundario" data-pausar="${m.id}" type="button">❚❚ Pausar</button>`) : ''}<button class="botao pequeno perigo" data-cancelar="${m.id}" type="button">Cancelar</button></div></div>`;
      } else if (tem) {
        botoes = `${emUso ? '<span class="selo">em uso</span>' : `<button class="botao pequeno" data-usar="${m.id}" type="button">Usar</button>`}
          <button class="botao pequeno perigo" data-apagar="${m.id}" type="button">Apagar</button>`;
      } else {
        const bloqueado = av.nivel === 'nao-cabe' || av.nivel === 'incompativel';
        botoes = `<button class="botao pequeno ${bloqueado ? 'secundario' : ''}" data-baixar="${m.id}" type="button">Baixar${m.gb ? ` · ${m.gb} GB` : ''}</button>`;
      }
      return `<div class="cartao-modelo ${emUso ? 'em-uso' : ''}" data-id="${m.id}">
        <div class="cab"><strong>${esc(m.nome)}</strong>${m.motor === 'litert' && m.backend !== 'cpu' ? '<span class="selo">GPU</span>' : '<span class="selo cpu">CPU</span>'}${m.leve ? '<span class="selo leve">Leve · assistente</span>' : ''}${m.visao ? '<span class="selo visao">vê imagens</span>' : ''}${rec?.id === m.id ? '<span class="selo rec">Recomendado</span>' : ''}<span class="tam">${m.gb ? `${m.gb} GB` : tem ? gb(tamanhos[i]) : ''}</span></div>
        <p>${esc(m.desc)}</p>
        <p class="compat">${selo(av.nivel)} ${esc(av.texto)}${velocidade(m.id) ? ` · ${velocidade(m.id)}` : ''}</p>
        <div class="botoes">${botoes}</div>
      </div>`;
    }).join('');

    el.innerHTML = `
      <p class="nota-aparelho">${esc(a.fabricante)} ${esc(a.modelo)} · ${(a.ramTotal / 1e9).toFixed(0)} GB de RAM${livre != null ? ` · ${gb(livre)} livres` : ''}</p>
      ${cartoes}
      <h3>Outros modelos</h3>
      <div class="url-linha"><input id="urlModelo" type="url" placeholder="URL de um .gguf ou .litertlm do Hugging Face"><button class="botao pequeno secundario" id="addUrl" type="button">Adicionar</button></div>
      <button class="botao pequeno secundario largo" id="importar" type="button">${ICONES.pasta} Importar arquivo do celular</button>
      <p class="progresso-txt" id="importando"></p>
      ${campo('Baixar com dados móveis', 'Desligado: os modelos só baixam no Wi-Fi', chave('chDados', cfg.dadosMoveis))}`;

    el.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.dataset.baixar) {
          const m = acharModelo(b.dataset.baixar);
          const av = avaliar(m, a);
          if ((av.nivel === 'nao-cabe' || av.nivel === 'incompativel') && !confirm(`${av.texto}\n\nBaixar mesmo assim?`)) return;
          await dl.iniciar(m);
          if (!cfg.dadosMoveis) aviso('Baixando só no Wi-Fi. Dá para mudar logo abaixo.', 3500);
        }
        if (b.dataset.cancelar) await dl.cancelar(b.dataset.cancelar);
        if (b.dataset.pausar) await dl.pausar(b.dataset.pausar);
        if (b.dataset.continuar) await dl.continuar(b.dataset.continuar);
        if (b.dataset.usar) { await acoes.trocarModelo?.(b.dataset.usar); }
        if (b.dataset.apagar) {
          const m = acharModelo(b.dataset.apagar);
          if (!confirm(`Apagar ${m.nome} do celular?`)) return;
          await motor.apagar(m);
          if (m.personalizado) cfg.extras = cfg.extras.filter((x) => x.id !== m.id);
          if (cfg.modelo === m.id) cfg.modelo = null;
          salvarCfg();
          avisar('modelo');
        }
        if (b.id === 'addUrl') {
          const m = modeloDaUrl($('urlModelo').value);
          if (!m) return aviso('Cole uma URL https que termine em .gguf ou .litertlm');
          if (!acharModelo(m.id)) cfg.extras.push(m);
          salvarCfg();
        }
        if (b.id === 'importar') {
          const txt = $('importando');
          txt.textContent = 'Escolha o arquivo…';
          const r = await dl.importar((bytes, total) => { txt.textContent = `Copiando… ${gb(bytes)}${total > 0 ? ` de ${gb(total)}` : ''}`; });
          const m = modeloDaUrl(`https://importado/${encodeURIComponent(r.arquivo)}`);
          m.url = '';
          m.desc = 'Importado do celular.';
          m.gb = Math.round((r.bytes / 1e9) * 100) / 100;
          cfg.extras = cfg.extras.filter((x) => x.id !== m.id).concat(m);
          salvarCfg();
          aviso(`${m.nome} importado`);
        }
      } catch (er) {
        aviso(er.message || String(er), 5000);
      }
      redesenharFolha();
    };
    $('chDados').onchange = (e) => { cfg.dadosMoveis = e.target.checked; salvarCfg(); };

    // progresso ao vivo, sem redesenhar a página inteira a cada passo
    desligarDl?.();
    const offDl = ouvirEvento('downloads', () => {
      if (paginaAtual() !== paginaModelos) return;
      let mudouEstado = false;
      document.querySelectorAll('.cartao-modelo').forEach((card) => {
        const id = card.dataset.id;
        const temBarra = !!card.querySelector('.barra');
        if (temBarra !== dl.baixando(id)) { mudouEstado = true; return; }
        if (!temBarra) return;
        // pausou/continuou: troca o botão
        if (!!card.querySelector('[data-continuar]') !== (dl.progresso(id)?.estado === 'pausado') && dl.podePausar(id)) { mudouEstado = true; return; }
        card.querySelector('.barra i').style.width = `${((dl.progresso(id)?.p || 0) * 100).toFixed(1)}%`;
        card.querySelector('.progresso-txt').textContent = dl.textoProgresso(id) || 'Começando…';
      });
      if (mudouEstado) redesenharFolha();
    });
    const offModelo = ouvirEvento('modelo', () => { if (paginaAtual() === paginaModelos) redesenharFolha(); });
    desligarDl = () => { offDl(); offModelo(); };
  },
};

/* ------------------------------ pesquisa ------------------------------ */

let desligarEmb = null;
const paginaPesquisa = {
  titulo: 'Pesquisa',
  aoSair() { desligarEmb?.(); desligarEmb = null; },
  async desenhar(el) {
    const tem = await embeddings.instalado();
    const temEg2 = !tem && (await embeddings.motor()) === 'eg2';
    const inst = embeddings.progressoInstalacao();
    const reforcos = [];
    for (const m of todosModelos().filter((x) => !x.leve)) if ((await motor.baixado(m)) > 0) reforcos.push(m);
    const blocoEmb = inst
      ? `<div class="dl"><div class="barra"><i id="embBarra" style="width:${inst.total ? (inst.bytes / inst.total) * 100 : 0}%"></i></div><span class="progresso-txt" id="embTxt">${esc(inst.texto)}</span></div>`
      : tem
        ? `${campo('Usar na pesquisa', cfg.embeddings !== false ? 'Ligado: escolhe trechos pelo sentido' : 'Desligado: escolhe trechos só pelas palavras', chave('chEmb', cfg.embeddings !== false))}<div class="botoes"><span class="selo">instalada</span><button class="botao pequeno perigo" id="embApagar" type="button">Apagar</button></div>`
        : `${temEg2 ? '<p>Já funciona com o EmbeddingGemma 2 da Busca de mídia. Este é menor e mais rápido na pesquisa, e a Biblioteca precisa dele.</p>' : ''}<button class="botao pequeno" id="embInstalar" type="button">${ICONES.baixar} Baixar · ${embeddings.TAMANHO_MB} MB</button>`;
    el.innerHTML = `
      <div class="cartao-modelo ${(tem || temEg2) && cfg.embeddings !== false ? 'em-uso' : ''}">
        <div class="cab"><strong>Pesquisa melhorada (EmbeddingGemma)</strong></div>
        <p>Escolhe os trechos das páginas pelo sentido da pergunta, não só pelas palavras — o mesmo do AuGPT desktop, onde acertou o trecho certo em 29 de 31 perguntas (19 sem ele).</p>
        ${blocoEmb}
      </div>
      ${campo('Quando pesquisar', 'Auto: o AuGPT decide se a pergunta precisa da web', segmentado('modo', [['auto', 'Auto'], ['sempre', 'Sempre'], ['nunca', 'Nunca']], cfg.modo))}
      ${campo('Profundidade', 'Rápida: 3 páginas, uma rodada · Normal: 5 páginas e confere se respondeu · Funda: 8 páginas', segmentado('profundidade', Object.entries(PROFUNDIDADE).map(([k, v]) => [k, v.nome]), cfg.profundidade))}
      <h3>Aprofundar</h3>
      ${campo('Perguntar “quer que eu me aprofunde?”', 'No fim de respostas curtas sobre um tema, com botões Aprofundar, Pesquisar mais e Resumir. “Sim” falado ou escrito também vale', segmentado('oferecerAprofundar', [['leves', 'Modelos leves'], ['sempre', 'Sempre'], ['nunca', 'Nunca']], cfg.oferecerAprofundar || 'leves'))}
      ${campo('Modelo de reforço', 'Com um modelo leve, aprofundar e pesquisar usam um modelo maior já baixado (alguns segundos para carregar na 1ª vez)', `<select id="selReforco" class="seletor-campo">${[['auto', 'Automático (Gemma 4)'], ['nenhum', 'Nenhum: o mesmo modelo'], ...reforcos.map((m) => [m.id, m.nome])].map(([v, n]) => `<option value="${esc(v)}" ${(cfg.modeloReforco || 'auto') === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`)}
      <h3>SearXNG (opcional)</h3>
      <p class="sx-nota">Junta Google, Brave, DuckDuckGo e outros numa busca só. Sem ele, o AuGPT usa DuckDuckGo e Bing.</p>
      ${campo('Usar SearXNG', '', segmentado('searxng', [['off', 'Não'], ['termux', 'Termux'], ['externo', 'Servidor']], cfg.searxng))}
      <div id="painelSearxng"></div>`;
    ligarSegmentados(el, (c) => {
      if (c === 'searxng') { desenharPainelSearxng(); acoes.prepararSearxng?.(); }
    });
    desenharPainelSearxng();
    $('selReforco').onchange = (e) => { cfg.modeloReforco = e.target.value; salvarCfg(); };
    $('embInstalar')?.addEventListener('click', async () => {
      try {
        const p = embeddings.instalar();
        redesenharFolha();
        await p;
        embeddings.esquecerDisponibilidade();
        aviso('Pesquisa melhorada pronta');
        embeddings.preCarregar().catch((e) => aviso(e.message, 5000));
      } catch (er) { aviso(er.message, 5000); }
      redesenharFolha();
    });
    $('chEmb')?.addEventListener('change', async (e) => {
      cfg.embeddings = e.target.checked;
      salvarCfg();
      if (cfg.embeddings) embeddings.preCarregar().catch((er) => aviso(er.message, 5000));
      else await embeddings.liberar();
      aviso(cfg.embeddings ? 'EmbeddingGemma ligado' : 'EmbeddingGemma desligado');
      redesenharFolha();
    });
    $('embApagar')?.addEventListener('click', async () => {
      if (!confirm('Apagar o EmbeddingGemma do celular?')) return;
      await embeddings.apagar();
      embeddings.esquecerDisponibilidade();
      redesenharFolha();
    });
    desligarEmb?.();
    desligarEmb = ouvirEvento('embeddings', () => {
      const p = embeddings.progressoInstalacao();
      if (p && $('embBarra')) { $('embBarra').style.width = `${p.total ? (p.bytes / p.total) * 100 : 0}%`; $('embTxt').textContent = p.texto; }
    });
  },
};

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
  } else {
    p.innerHTML = '<div class="sx-caixa"><p class="sx-nota">Verificando o Termux…</p></div>';
    let e = { instalado: false, permissao: false, rodando: false };
    try { e = await sx.estado(); } catch (er) { console.warn(er); }
    const marca = (ok) => `<span class="sx-marca ${ok ? 'ok' : ''}">${ok ? '✓' : ''}</span>`;
    p.innerHTML = `<div class="sx-caixa"><ol class="sx-passos">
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
    </ol></div>`;
  }
  p.onclick = (ev) => {
    const b = ev.target.closest('[data-sx]');
    if (b) acaoSearxng(b.dataset.sx, b);
  };
}

async function acaoSearxng(acao, botao) {
  try {
    if (acao === 'copiar') { await navigator.clipboard.writeText(sx.COMANDO_LIBERAR); aviso('Comando copiado — cole no Termux'); return; }
    if (acao === 'abrir') return sx.abrirTermux();
    if (acao === 'bateria') return sx.abrirBateriaTermux();
    if (acao === 'permissao') { const r = await sx.pedirPermissao(); aviso(r.permissao ? 'Permissão concedida' : 'Permissão negada'); }
    if (acao === 'instalar') { await sx.instalar(); aviso('Instalando no Termux… volte aqui quando aparecer ✅', 5000); }
    if (acao === 'iniciar') { botao.disabled = true; botao.textContent = 'Iniciando…'; aviso((await acoes.prepararSearxng?.()) ? 'SearXNG rodando' : 'O SearXNG não respondeu. Já instalou?', 4000); }
    if (acao === 'parar') { await sx.parar(); estado.searxng = 'fora'; avisar('searxng'); }
    if (acao === 'testar') {
      cfg.searxngUrl = $('sxUrl').value.trim();
      salvarCfg();
      $('sxStatus').textContent = 'Testando…';
      const ok = await acoes.prepararSearxng?.();
      $('sxStatus').textContent = ok ? '✅ Respondendo' : '❌ Não respondeu (endereço, rede ou formato json?)';
      return;
    }
  } catch (e) {
    aviso(/recusou|allow-external/i.test(e.message) ? 'O Termux recusou: cole o comando de liberação no Termux primeiro.' : e.message, 5000);
  }
  desenharPainelSearxng();
}

// ao voltar do Termux para o app, atualiza o painel
export function painelSearxngVisivel() { return !!$('painelSearxng'); }
export const atualizarPainelSearxng = () => { if (painelSearxngVisivel()) desenharPainelSearxng(); };

/* ------------------------------ voz ------------------------------ */

let desligarVoz = null;
/* Assistente do celular: AuGPT como assistente digital do Android + palavra de ativação. */
const paginaAssistente = {
  titulo: 'Assistente do celular',
  async desenhar(el) {
    if (!sistemaNativo) { el.innerHTML = '<p class="sx-nota">Funciona no app instalado.</p>'; return; }
    const [a, e, av] = await Promise.all([
      Sistema.assistenteEstado().catch(() => ({})),
      Sistema.escutaEstado().catch(() => ({})),
      jarvis.Ponte.avisosEstado().catch(() => ({})),
    ]);
    const sens = cfg.escutaSensibilidade || 'media';
    const par = jarvis.pareado();
    el.innerHTML = `
      <div class="cartao-modelo ${a.padrao ? 'em-uso' : ''}">
        <div class="cab"><strong>Assistente padrão do Android</strong>${a.padrao ? '<span class="selo">ativo</span>' : ''}</div>
        <p>${a.padrao
          ? 'Segurar o botão home ou o lateral, o gesto do canto da tela e segurar o botão do fone abrem a conversa por voz do AuGPT, até com o celular bloqueado.'
          : 'Escolha o AuGPT em <b>Assistente digital</b> (ou “App de assistência”). Depois, segurar o botão home/lateral, o gesto do canto e o botão do fone abrem a conversa por voz.'}</p>
        <button class="botao pequeno ${a.padrao ? 'secundario' : ''}" id="assEscolher" type="button">${a.padrao ? 'Trocar assistente' : 'Escolher o AuGPT'}</button>
        <p class="sx-nota">No Samsung: Configurações → Apps → Escolher apps padrão → Assistente digital. Para o botão lateral: Recursos avançados → Botão lateral → Pressionar e segurar → Assistente digital (se o seu One UI tiver a opção). O ditado continua usando o reconhecedor do Google.</p>
      </div>
      <div class="cartao-modelo ${e.ligada ? 'em-uso' : ''}">
        <div class="cab"><strong>Palavra de ativação</strong>${e.ligada ? '<span class="selo">ouvindo</span>' : ''}</div>
        <p>Diga <b>“Hey Jarvis”</b> e o AuGPT abre a conversa por voz, sem tocar no celular. Tudo roda no aparelho, sem internet (openWakeWord, ~3,6 MB). Por enquanto a palavra é em inglês: uma em português precisa de um modelo treinado só para ela.</p>
        ${campo('Ouvir “Hey Jarvis”', 'Fica uma notificação fixa enquanto estiver ligado (exigência do Android)', chave('chEscuta', !!e.ligada))}
        ${e.ligada ? campo('Sensibilidade', 'Alta atende de longe; Baixa evita acordar com a TV ou conversa', segmentado('escutaSensibilidade', [['baixa', 'Baixa'], ['media', 'Média'], ['alta', 'Alta']], sens)) : ''}
        ${e.ligada ? campo('Também com a tela apagada', 'Gasta mais bateria. Desligado: só ouve com a tela acesa', chave('chEscutaApagada', !!cfg.escutaTelaApagada)) : ''}
        <p class="sx-nota" id="escutaNota"></p>
      </div>
      <div class="cartao-modelo ${cfg.vozJarvis && par ? 'em-uso' : ''}">
        <div class="cab"><strong>Jarvis do PC</strong>${cfg.vozJarvis && par ? '<span class="selo">ligado</span>' : ''}</div>
        <p>No modo voz, quem responde é o Jarvis do seu PC, com a voz e as funções dele. Funciona na rede de casa, com a ligação cifrada. Se o PC não atender, o AuGPT responde pelo celular.</p>
        ${par ? campo('Conversar com o Jarvis', `Ligado a ${esc(par.nome || par.ip)}`, chave('chJarvis', !!cfg.vozJarvis)) + campo('Avisos do Jarvis', 'Lembretes, timers e WhatsApp como notificação. Os lembretes tocam até com o PC desligado. Fica uma notificação fixa (exigência do Android)', chave('chJarvisAvisos', !!av.ligado)) : '<p class="sx-nota">No PC, abra o Jarvis → Configurações → Celular → Ligar e Mostrar o código.</p>'}
        <div class="linha-botoes">
          <button class="botao pequeno ${par ? 'secundario' : ''}" id="jarvisLer" type="button">${par ? 'Ler outro código' : 'Ler o código'}</button>
          <button class="botao pequeno secundario" id="jarvisColar" type="button">Colar o código</button>
          ${par ? '<button class="botao pequeno secundario" id="jarvisTestar" type="button">Testar</button><button class="botao pequeno secundario" id="jarvisEsquecer" type="button">Esquecer</button>' : ''}
        </div>
        <p class="sx-nota" id="jarvisNota" role="status"></p>
      </div>
      <p class="sx-nota">Com o celular bloqueado, o AuGPT responde perguntas gerais. Para ações (mensagens, alarmes, ligações) e coisas pessoais (notas, agenda, memória) ele pede o desbloqueio antes.</p>`;
    const testarJarvis = async () => {
      if ($('jarvisNota')) $('jarvisNota').textContent = 'Chamando o PC…';
      const { ok } = await jarvis.Ponte.permitirRede().catch(() => ({ ok: true }));
      if (!ok) { if ($('jarvisNota')) $('jarvisNota').textContent = 'Falta permitir o acesso à rede local (dispositivos por perto) nas permissões do AuGPT.'; return; }
      let erro = '';
      const r = await jarvis.perguntar('', { tipo: 'oi', aoErro: (t) => { erro = t; } }).fim;
      if ($('jarvisNota')) $('jarvisNota').textContent = { ok: 'O Jarvis atendeu.', recusado: 'O PC recusou: o código mudou. Leia o código novo.', 'sem-pc': 'O PC não atendeu. Confira se o Jarvis está aberto, se os dois estão na mesma rede e se o firewall do Windows foi liberado.' }[r] || erro || 'A ligação caiu no meio.';
    };
    const parearJarvis = async (texto) => {
      if (!texto) return;
      try { jarvis.parear(texto); } catch (x) { aviso(x.message, 5000); return; }
      cfg.vozJarvis = true; salvarCfg();
      if (av.ligado) await jarvis.Ponte.avisosLigar(jarvis.pareado()).catch(() => {});
      await redesenharFolha();
      testarJarvis();
    };
    $('jarvisLer').onclick = () => jarvis.Ponte.lerCodigo().then((r) => parearJarvis(r.texto)).catch((x) => aviso(x.message || String(x), 5000));
    $('jarvisColar').onclick = () => parearJarvis(window.prompt('Cole o código que aparece no Jarvis do PC:'));
    if (par) {
      $('chJarvis').onchange = (ev) => { cfg.vozJarvis = ev.target.checked; salvarCfg(); redesenharFolha(); };
      $('chJarvisAvisos').onchange = async (ev) => {
        try {
          if (!ev.target.checked) await jarvis.Ponte.avisosDesligar();
          else if (!(await Sistema.notificacoesPedir()).permitido) aviso('Falta permitir as notificações do AuGPT nas configurações do celular.', 5000);
          else if (!(await jarvis.Ponte.permitirRede()).ok) aviso('Falta permitir o acesso à rede local (dispositivos por perto) nas permissões do AuGPT.', 5000);
          else await jarvis.Ponte.avisosLigar(par);
        } catch (x) { aviso(x.message || String(x), 5000); }
        redesenharFolha();
      };
      $('jarvisTestar').onclick = testarJarvis;
      $('jarvisEsquecer').onclick = async () => { await jarvis.Ponte.avisosDesligar().catch(() => {}); jarvis.esquecer(); cfg.vozJarvis = false; salvarCfg(); redesenharFolha(); };
    }
    $('assEscolher').onclick = () => Sistema.assistenteAbrirAjustes().catch((x) => aviso(x.message || String(x)));
    const configurar = async (dados, msg) => {
      $('escutaNota').textContent = msg || '';
      try { await Sistema.escutaConfigurar(dados); redesenharFolha(); } catch (x) { aviso(x.message || String(x), 5000); redesenharFolha(); }
    };
    $('chEscuta').onchange = (ev) => {
      ev.target.disabled = true;
      configurar({ ligada: ev.target.checked, sensibilidade: sens, telaApagada: !!cfg.escutaTelaApagada }, ev.target.checked && !e.instalado ? 'Baixando a palavra (~3,6 MB)…' : '');
    };
    if ($('chEscutaApagada')) $('chEscutaApagada').onchange = (ev) => { cfg.escutaTelaApagada = ev.target.checked; salvarCfg(); configurar({ telaApagada: ev.target.checked }); };
    ligarSegmentados(el, (c) => { if (c === 'escutaSensibilidade') configurar({ sensibilidade: cfg.escutaSensibilidade }); });
  },
};

const paginaVoz = {
  titulo: 'Voz e áudio',
  aoSair() { desligarVoz?.(); desligarVoz = null; },
  async desenhar(el) {
    const tem = await supertonic.instalada();
    const inst = supertonic.progressoInstalacao();
    let blocoSupertonic;
    if (inst) {
      blocoSupertonic = `<div class="dl"><div class="barra"><i id="vozBarra" style="width:${inst.total ? (inst.bytes / inst.total) * 100 : 0}%"></i></div><span class="progresso-txt" id="vozTxt">${esc(inst.texto)}</span></div>`;
    } else if (tem) {
      blocoSupertonic = `<div class="botoes"><span class="selo">instalada</span><button class="botao pequeno perigo" id="vozApagar" type="button">Apagar</button></div>`;
    } else {
      blocoSupertonic = `<button class="botao pequeno" id="vozInstalar" type="button">${ICONES.baixar} Baixar a voz do AuGPT · ${supertonic.TAMANHO_MB} MB</button>`;
    }
    el.innerHTML = `
      <div class="cartao-modelo ${tem && cfg.embeddings !== false ? 'em-uso' : ''}">
        <div class="cab"><strong>Voz do AuGPT (Supertonic 3)</strong></div>
        <p>A mesma voz do AuGPT desktop, gerada no próprio celular, sem internet. Mais natural que a voz do Android.</p>
        ${blocoSupertonic}
      </div>
      ${campo('Qual voz usar', tem ? '' : 'Sem a voz do AuGPT baixada, usa a do Android', segmentado('motorVoz', [['supertonic', 'AuGPT'], ['android', 'Android']], cfg.motorVoz))}
      ${tem && cfg.motorVoz === 'supertonic' ? campo('Voz', 'Masculina 2 e Feminina 2 baixam na primeira vez (~290 KB)', segmentado('vozSupertonic', Object.entries(supertonic.VOZES).map(([k, v]) => [k, v.nome]), cfg.vozSupertonic)) : ''}
      ${campo('Velocidade', `<span id="velTxt">${cfg.velocidadeVoz.toFixed(2)}×</span> sobre a velocidade aprovada de cada voz`, `<input id="vel" type="range" min="0.8" max="1.3" step="0.05" value="${cfg.velocidadeVoz}">`)}
      <button class="botao pequeno secundario" id="testarVoz" type="button">${ICONES.falar} Ouvir um teste</button>
      <p class="sx-nota" id="vozMedida"></p>
      <h3>Conversa por voz</h3>
      ${campo('Interromper falando', 'Fale por cima e o AuGPT para e escuta. Se ele se interromper sozinho, baixe a sensibilidade', chave('chInterromper', cfg.interromperFalando !== false))}
      ${cfg.interromperFalando !== false ? campo('Sensibilidade', 'Alta pega voz baixa; Baixa evita alarmes falsos com o alto-falante alto', segmentado('sensibilidadeInterromper', [['baixa', 'Baixa'], ['media', 'Média'], ['alta', 'Alta']], cfg.sensibilidadeInterromper || 'media')) : ''}
      ${campo('Sons de aviso', 'Um toque curto quando começa a ouvir e quando vai pensar', chave('chSons', cfg.sonsVoz !== false))}
      <h3>Leitura e ditado</h3>
      ${campo('Ler respostas em voz alta', '"Quando falo" = só se a pergunta foi por voz', segmentado('lerRespostas', [['nunca', 'Nunca'], ['voz', 'Quando falo'], ['sempre', 'Sempre']], cfg.lerRespostas))}
      ${campo('Enviar ao terminar de falar', 'Desligado: o texto ditado fica na caixa para você revisar', chave('chEnviar', cfg.enviarAoFalar))}
      ${campo('Ditado', 'Google: o texto aparece enquanto você fala (usa o reconhecedor do Android). Gemma offline: grava e o Gemma 4 transcreve, sem internet (toque no microfone de novo para terminar)', segmentado('ditado', [['android', 'Google'], ['gemma', 'Gemma offline']], cfg.ditado || 'android'))}
      <h3>Áudios</h3>
      ${campo('Ouvir áudios (Gemma 4)', 'Carrega a parte de áudio do Gemma 4: resumir e transcrever áudios, ditado offline. Usa um pouco mais de memória', chave('chOuvirAudio', cfg.ouvirAudio !== false))}
      <p class="sx-nota">Modo conversa por voz: toque no ícone de ondas no topo do chat. Você fala, o AuGPT responde falando e volta a ouvir. Diga “sair” para encerrar.</p>`;
    ligarSegmentados(el, (c) => { if (c === 'motorVoz') redesenharFolha(); });
    $('chEnviar').onchange = (e) => { cfg.enviarAoFalar = e.target.checked; salvarCfg(); };
    $('chInterromper').onchange = (e) => { cfg.interromperFalando = e.target.checked; salvarCfg(); redesenharFolha(); };
    $('chSons').onchange = (e) => { cfg.sonsVoz = e.target.checked; salvarCfg(); };
    $('chOuvirAudio').onchange = (e) => { cfg.ouvirAudio = e.target.checked; salvarCfg(); motor.descarregar().then(() => avisar('modelo')); };
    $('vel').oninput = (e) => { cfg.velocidadeVoz = Number(e.target.value); $('velTxt').textContent = `${cfg.velocidadeVoz.toFixed(2)}×`; salvarCfg(); };
    $('testarVoz').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      $('vozMedida').textContent = 'Gerando…';
      try {
        await falar('Olá, Davi! Esta é a voz que vai ler as respostas do AuGPT. O Galaxy S26 Ultra custa R$ 6.999,90 e chega dia 15/01, às 14h30. Gostou de como ficou?', { velocidade: cfg.velocidadeVoz });
        const m = supertonic.medida();
        $('vozMedida').textContent = motorUsado() === 'supertonic'
          ? (m ? `Voz do AuGPT · gerou a fala ${m.rtf < 1 ? `${(1 / m.rtf).toFixed(1).replace('.', ',')}× mais rápido que o tempo real` : `${m.rtf.toFixed(1).replace('.', ',')}× mais devagar que o tempo real (o app junta áudio antes de tocar para não travar)`}` : 'Voz do AuGPT')
          : `Usou a voz do Android${erroVoz() ? ` — a do AuGPT falhou: ${erroVoz()}` : ''}`;
      } catch (er) { aviso(er.message, 4000); $('vozMedida').textContent = er.message; }
      b.disabled = false;
    };
    $('vozInstalar')?.addEventListener('click', async () => {
      try { const p = supertonic.instalar(); redesenharFolha(); await p; aviso('Voz do AuGPT pronta'); supertonic.preCarregar().catch(() => {}); }
      catch (er) { aviso(er.message, 5000); }
      redesenharFolha();
    });
    $('vozApagar')?.addEventListener('click', async () => {
      if (!confirm('Apagar a voz do AuGPT do celular?')) return;
      await supertonic.apagar();
      redesenharFolha();
    });
    desligarVoz?.();
    desligarVoz = ouvirEvento('voz', () => {
      const p = supertonic.progressoInstalacao();
      if (p && $('vozBarra')) { $('vozBarra').style.width = `${p.total ? (p.bytes / p.total) * 100 : 0}%`; $('vozTxt').textContent = p.texto; }
    });
  },
};

/* ------------------------------ aparência ------------------------------ */

let ouvindoSistema = false;
export function aplicarAparencia() {
  document.documentElement.dataset.texto = cfg.tamanhoTexto;
  const escuroSistema = window.matchMedia?.('(prefers-color-scheme: dark)');
  const tema = cfg.tema === 'claro' || (cfg.tema === 'sistema' && escuroSistema && !escuroSistema.matches) ? 'claro' : 'escuro';
  document.documentElement.dataset.tema = tema;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tema === 'claro' ? '#f6f1e9' : '#0d0b08');
  // ícones da barra de status/navegação escuros no tema claro
  if (sistemaNativo) Sistema.barras?.({ claras: tema === 'claro' }).catch(() => {});
  if (!ouvindoSistema && escuroSistema?.addEventListener) {
    ouvindoSistema = true;
    escuroSistema.addEventListener('change', () => { if (cfg.tema === 'sistema') aplicarAparencia(); });
  }
}

const paginaAparencia = {
  titulo: 'Aparência',
  desenhar(el) {
    el.innerHTML = `${campo('Tema', 'Sistema segue o modo claro/escuro do celular', segmentado('tema', [['escuro', 'Escuro'], ['claro', 'Claro'], ['sistema', 'Sistema']], cfg.tema || 'escuro'))}
      ${campo('Tamanho do texto', 'Vale para as conversas', segmentado('tamanhoTexto', [['pequeno', 'Pequeno'], ['medio', 'Médio'], ['grande', 'Grande']], cfg.tamanhoTexto))}
      <p class="sx-nota">Escuro dourado (o mesmo do AuGPT desktop) ou claro, com os mesmos tons quentes.</p>`;
    ligarSegmentados(el, aplicarAparencia);
  },
};

/* ------------------------------ avançado ------------------------------ */

const paginaAvancado = {
  titulo: 'Avançado',
  async desenhar(el) {
    const a = await aparelho();
    el.innerHTML = `
      <h3>Gemma 4 (LiteRT-LM)</h3>
      ${campo('Usar a GPU', 'Se a GPU não iniciar, o app usa o processador', chave('chGpu', cfg.gpu))}
      ${campo('Aceleração MTP', 'Um modelo auxiliar adivinha os próximos tokens e o Gemma só confere. Mesma qualidade, geração mais rápida. Automático liga só quando compensa', segmentado('mtp', [['auto', 'Automático'], ['ligado', 'Ligado'], ['desligado', 'Desligado']], cfg.mtp))}
      <h3>llama.cpp (Qwen3, LFM2, .gguf)</h3>
      ${campo('Núcleos usados', `Este celular tem ${a.nucleos}. Menos núcleos = esquenta menos`, segmentado('threads', [[4, '4'], [6, '6'], [8, '8']], cfg.threads))}
      <h3>Todos os modelos</h3>
      ${campo('Memória da conversa', 'Contexto do modelo, em tokens. Mais = lembra mais, gasta mais RAM', segmentado('contexto', [[4096, '4k'], [8192, '8k'], [12288, '12k']], cfg.contexto))}
      <p class="sx-nota">As mudanças valem a partir do próximo carregamento do modelo.</p>`;
    ligarSegmentados(el, () => motor.descarregar().then(() => avisar('modelo')));
    $('chGpu').onchange = (e) => { cfg.gpu = e.target.checked; salvarCfg(); motor.descarregar().then(() => avisar('modelo')); };

  },
};



/* ------------------------------ geração (ajustes finos por modelo) ------------------------------ */

const fmt = (v, casas = 2) => Number(v).toFixed(casas).replace('.', ',');

export const paginaGeracao = {
  titulo: 'Geração',
  modelo: null,
  async desenhar(el) {
    const baixados = [];
    for (const m of todosModelos()) if (await motor.baixado(m)) baixados.push(m);
    const lista = baixados.length ? baixados : todosModelos();
    const id = lista.some((m) => m.id === paginaGeracao.modelo) ? paginaGeracao.modelo : (lista.find((m) => m.id === cfg.modelo) || lista[0]).id;
    paginaGeracao.modelo = id;
    const m = acharModelo(id);
    const g = geracaoDe(m);
    const litert = m.motor === 'litert';
    const deslizar = (campoId, rotulo, dica, min, max, passo, valor, mostrar) => `
      <div class="campo coluna"><label>${rotulo} <b class="valor" id="v_${campoId}">${mostrar(valor)}</b>${dica ? `<small>${dica}</small>` : ''}</label>
      <input type="range" class="deslizar" data-g="${campoId}" min="${min}" max="${max}" step="${passo}" value="${valor}"></div>`;
    el.innerHTML = `
      ${campo('Modelo', 'Cada modelo guarda os seus ajustes', `<select id="gModelo" class="seletor-campo">${lista.map((x) => `<option value="${x.id}" ${x.id === id ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select>`)}
      <h3>Instruções</h3>
      <div class="campo coluna"><label>Instrução de sistema<small>Vale em todas as respostas deste modelo. Ex.: "Responda curto", "Me chame de Davi", "Use exemplos de PC gamer".</small></label>
      <textarea id="gSistema" class="caixa-texto" rows="3" placeholder="(vazio)">${esc(g.sistema || '')}</textarea></div>
      <h3>Criatividade</h3>
      ${campo('Temperatura automática', 'O AuGPT escolhe por tarefa: mais baixa na pesquisa, mais alta na conversa', chave('gTempAuto', g.temperatura == null))}
      ${g.temperatura == null ? '' : deslizar('temperatura', 'Temperatura', 'Baixa = mais exato e repetível · Alta = mais variado e criativo', 0, 2, 0.05, g.temperatura, (v) => fmt(v))}
      ${deslizar('topK', 'Top-K', 'Quantas palavras candidatas o modelo considera a cada passo', 1, 100, 1, g.topK, (v) => String(v))}
      ${deslizar('topP', 'Top-P', 'Corta as palavras improváveis: menor = mais focado', 0.1, 1, 0.01, g.topP, (v) => fmt(v))}
      ${litert ? '' : deslizar('minP', 'Min-P', 'Descarta palavras com chance menor que essa fração da melhor (só .gguf)', 0, 0.3, 0.01, g.minP, (v) => fmt(v))}
      ${deslizar('repeticao', 'Penalidade de repetição', '1,00 = desligada · acima disso evita repetir frases', 1, 1.5, 0.01, g.repeticao, (v) => fmt(v))}
      <h3>Tamanho e reprodução</h3>
      ${campo('Tamanho máximo da resposta', 'Em tokens (~¾ de palavra). Auto: o AuGPT decide por tarefa', segmentado('gMax', [[0, 'Auto'], [512, '512'], [1024, '1k'], [2048, '2k'], [4096, '4k']], g.maxTokens || 0))}
      ${campo('Semente', '0 = aleatória. Um número fixo repete a mesma resposta para a mesma pergunta', `<input id="gSemente" class="numero" type="number" min="0" max="2147483647" value="${g.semente || 0}">`)}
      <p class="sx-nota">Esses ajustes valem para a resposta final. As etapas internas da pesquisa (planejar e conferir) usam valores fixos e baixos para não errar.</p>
      <button class="botao pequeno secundario" id="gPadrao" type="button">Restaurar padrão deste modelo</button>`;

    const salvar = (mudar) => {
      cfg.geracao = cfg.geracao || {};
      cfg.geracao[id] = { ...(cfg.geracao[id] || {}), ...mudar };
      salvarCfg();
    };
    $('gModelo').onchange = (e) => { paginaGeracao.modelo = e.target.value; redesenharFolha(); };
    $('gSistema').onchange = (e) => salvar({ sistema: e.target.value });
    $('gTempAuto').onchange = (e) => { salvar({ temperatura: e.target.checked ? null : 0.7 }); redesenharFolha(); };
    $('gSemente').onchange = (e) => salvar({ semente: Math.max(0, Math.floor(Number(e.target.value) || 0)) });
    el.querySelectorAll('.deslizar').forEach((r) => {
      const c = r.dataset.g;
      r.oninput = () => { $(`v_${c}`).textContent = c === 'topK' ? r.value : fmt(r.value); };
      r.onchange = () => salvar({ [c]: Number(r.value) });
    });
    el.querySelector('[data-campo="gMax"]').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      salvar({ maxTokens: Number(b.dataset.v) });
      el.querySelectorAll('[data-campo="gMax"] button').forEach((x) => x.classList.toggle('sel', x === b));
    };
    $('gPadrao').onclick = () => {
      if (cfg.geracao) delete cfg.geracao[id];
      salvarCfg();
      aviso(`Padrões do ${m.nome} restaurados`);
      redesenharFolha();
    };
  },
};

/* ------------------------------ segundo plano ------------------------------ */

const paginaAtalhos = {
  titulo: 'Widget e atalhos',
  async desenhar(el) {
    const rap = sistemaNativo ? await Sistema.rapidaNaLista({}).catch(() => ({ ligado: false })) : { ligado: false };
    el.innerHTML = `
      <p class="ajuda">Use o AuGPT sem abrir o app: a <b>janelinha rápida</b> flutua sobre o que você está fazendo, para perguntar, falar ou anotar.</p>
      <div class="cartao-modelo"><div class="cab"><strong>Widget na tela inicial</strong></div>
        <p>Perguntar, falar, nova nota, foto, nova conversa e os próximos lembretes.</p>
        <button class="botao pequeno" id="atWidget" type="button">Adicionar widget</button></div>
      <div class="cartao-modelo"><div class="cab"><strong>Barra de notificações</strong></div>
        <p>Um bloco “AuGPT” nas configurações rápidas (puxe a barra duas vezes) que abre a janelinha.</p>
        <button class="botao pequeno" id="atBloco" type="button">Adicionar bloco</button></div>
      <div class="cartao-modelo"><div class="cab"><strong>Botão lateral</strong></div>
        ${campo('“AuGPT Rápido” na lista de apps', 'Necessário para escolher o AuGPT no botão lateral', chave('chRapida', rap.ligado))}
        <p>No Samsung: <b>Configurações → Recursos avançados → Botão lateral → Pressionar duas vezes → Abrir app → AuGPT Rápido</b>.</p></div>
      <div class="cartao-modelo"><div class="cab"><strong>Atalhos do ícone</strong></div>
        <p>Segure o ícone do AuGPT: Perguntar, Falar, Nova nota e Foto. Dá para arrastar cada um para a tela inicial.</p></div>
      <div class="cartao-modelo"><div class="cab"><strong>Texto selecionado</strong></div>
        <p>Em qualquer app, selecione um texto → ⋮ → <b>Perguntar ao AuGPT</b>.</p></div>`;
    $('atWidget').onclick = async () => {
      const r = sistemaNativo ? await Sistema.pedirWidget().catch(() => ({ ok: false })) : { ok: false };
      if (!r.ok) aviso('Segure um espaço vazio da tela inicial → Widgets → AuGPT', 5000);
    };
    $('atBloco').onclick = async () => {
      const r = sistemaNativo ? await Sistema.pedirBloco().catch(() => ({ ok: false })) : { ok: false };
      aviso(r.ok ? 'Bloco adicionado ✓' : 'Puxe a barra de notificações → lápis (editar) → arraste o bloco “AuGPT”', 5000);
    };
    $('chRapida').onchange = async (e) => {
      if (!sistemaNativo) return;
      await Sistema.rapidaNaLista({ ligado: e.target.checked }).catch((er) => aviso(er.message));
      aviso(e.target.checked ? '“AuGPT Rápido” aparece na lista de apps' : 'Removido da lista de apps');
    };
  },
};

const paginaRotinas = {
  titulo: 'Rotinas',
  async desenhar(el) {
    const R = await import('../rotinas.js');
    const l = R.lista();
    el.innerHTML = `
      <p class="ajuda">Uma rotina é uma sequência de pedidos que roda com uma frase (“bom dia”) ou num horário. Com horário, o celular avisa e, ao tocar, a rotina roda (o modelo roda dentro do app).</p>
      <div class="lista-notas">${l.map((r) => `<div class="nota" data-rot="${r.id}"><div class="nota-corpo"><p><b>${esc(r.nome)}</b></p>
        <small>${r.frase ? `<span class="nota-cat">“${esc(r.frase)}”</span>` : ''}${r.hora ? `<span class="nota-quando">⏰ ${esc(r.hora)} · ${r.dias?.length && r.dias.length < 7 ? r.dias.map((d) => R.DIAS[d]).join(' ') : 'todo dia'}</span>` : ''}<span>${r.passos.length} passo${r.passos.length === 1 ? '' : 's'}</span>${r.ligada === false ? '<span>desligada</span>' : ''}</small></div>
        <button class="botao pequeno secundario" data-rodar="${r.id}" type="button">Rodar</button></div>`).join('') || '<p class="vazio">Nenhuma rotina ainda.</p>'}</div>
      <button class="botao nova-nota" id="rotNova" type="button">${ICONES.lapis} Nova rotina</button>
      ${l.length < 3 ? `<h3>Exemplos</h3>${R.EXEMPLOS.filter((e) => !l.some((r) => r.nome === e.nome)).map((e, i) => `<button class="item-exec" data-exemplo="${i}" type="button"><span class="txt"><b>${esc(e.nome)}</b><small>“${esc(e.frase)}” · ${e.passos.length} passos</small></span>${ICONES.direita}</button>`).join('')}` : ''}`;
    el.querySelectorAll('[data-rodar]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); fecharFolha(); estado.rodarRotina?.(R.pegar(b.dataset.rodar)); }));
    el.querySelectorAll('[data-rot]').forEach((b) => (b.onclick = () => empurrar(paginaEditarRotina(R.pegar(b.dataset.rot)))));
    el.querySelectorAll('[data-exemplo]').forEach((b) => (b.onclick = () => empurrar(paginaEditarRotina({ ...R.EXEMPLOS.filter((e) => !l.some((r) => r.nome === e.nome))[Number(b.dataset.exemplo)] }))));
    $('rotNova').onclick = () => empurrar(paginaEditarRotina({ nome: '', frase: '', hora: '', dias: [], passos: [''] }));
  },
};

function paginaEditarRotina(r) {
  return {
    titulo: r.id ? 'Editar rotina' : 'Nova rotina',
    async desenhar(el) {
      const R = await import('../rotinas.js');
      el.innerHTML = `
        <div class="campo"><label>Nome</label><input id="rtNome" class="seletor-campo" value="${esc(r.nome || '')}" placeholder="Bom dia"></div>
        <div class="campo"><label>Frase que dispara<small>Escrita ou falada no chat</small></label><input id="rtFrase" class="seletor-campo" value="${esc(r.frase || '')}" placeholder="bom dia"></div>
        <div class="campo"><label>Horário<small>Opcional: avisa e roda ao tocar</small></label><input id="rtHora" class="seletor-campo" type="time" value="${esc(r.hora || '')}"></div>
        <div class="segmentado rt-dias">${R.DIAS.map((d, i) => `<button type="button" data-dia="${i}" class="${(r.dias || []).includes(i) ? 'sel' : ''}">${d}</button>`).join('')}</div>
        <p class="ajuda">Dias em que o horário avisa (sem nenhum marcado = todo dia). A frase funciona sempre.</p>
        <h3>Passos (um pedido por linha)</h3>
        <textarea id="rtPassos" class="caixa-texto" rows="6" placeholder="Quais são meus compromissos de hoje?">${esc((r.passos || []).join('\n'))}</textarea>
        ${campo('Ligada', '', chave('rtLigada', r.ligada !== false))}
        <div class="grade-botoes"><button class="botao" id="rtSalvar" type="button">Salvar</button>${r.id ? '<button class="botao secundario" id="rtRodar" type="button">Rodar agora</button>' : ''}</div>
        ${r.id ? '<button class="botao pequeno perigo" id="rtApagar" type="button">Apagar</button>' : ''}`;
      const dias = new Set(r.dias || []);
      el.querySelectorAll('[data-dia]').forEach((b) => (b.onclick = () => { const d = Number(b.dataset.dia); if (dias.has(d)) dias.delete(d); else dias.add(d); b.classList.toggle('sel'); }));
      const ler = () => ({ ...r, nome: $('rtNome').value.trim() || $('rtFrase').value.trim() || 'Rotina', frase: $('rtFrase').value.trim(), hora: $('rtHora').value, dias: [...dias].sort(), passos: $('rtPassos').value.split('\n'), ligada: $('rtLigada').checked });
      $('rtSalvar').onclick = async () => {
        const n = ler();
        if (!n.passos.some((p) => p.trim())) return aviso('Escreva pelo menos um passo');
        if (!n.frase && !n.hora) return aviso('Escolha uma frase ou um horário');
        await R.salvar(n);
        aviso('Rotina salva');
        voltarFolha();
      };
      $('rtRodar')?.addEventListener('click', async () => { const n = await R.salvar(ler()); fecharFolha(); estado.rodarRotina?.(n); });
      $('rtApagar')?.addEventListener('click', async () => { if (confirm('Apagar esta rotina?')) { await R.apagar(r.id); voltarFolha(); } });
    },
  };
}

const paginaMemoria = {
  titulo: 'Memória',
  async desenhar(el) {
    const M = await import('../memoria.js');
    const l = await M.lista();
    el.innerHTML = `
      <p class="ajuda">Diga no chat <b>“lembra que eu…”</b> (ex.: “lembra que eu tenho um S26 Ultra”, “lembra que eu prefiro respostas curtas”). O AuGPT usa isso quando ajuda a responder. Para tirar: <b>“esquece que…”</b>. Fica só no celular.</p>
      ${campo('Usar a memória nas respostas', '', chave('chMemoria', cfg.memoriaLigada !== false))}
      <div class="notas-busca"><input id="memNova" class="caixa-texto" placeholder="Adicionar: ex. Moro em Iconha-ES"></div>
      <div class="lista-notas">${l.map((f) => `<div class="nota" data-mem="${f.id}"><div class="nota-corpo"><p contenteditable="true" data-editar="${f.id}">${esc(f.texto)}</p><small>${new Date(f.atualizada).toLocaleDateString('pt-BR')}${f.origem === 'chat' ? ' · pelo chat' : ''}</small></div><button class="tr-apagar" data-apagar="${f.id}" type="button" aria-label="Apagar">×</button></div>`).join('') || '<p class="vazio">Nada guardado ainda.</p>'}</div>
      ${l.length ? '<button class="botao pequeno perigo" id="memLimpar" type="button">Esquecer tudo</button>' : ''}`;
    $('chMemoria').onchange = (e) => { cfg.memoriaLigada = e.target.checked; salvarCfg(); };
    $('memNova').onkeydown = async (e) => { if (e.key === 'Enter' && e.target.value.trim()) { await M.salvar({ texto: e.target.value, origem: 'ajustes' }); redesenharFolha(); } };
    el.querySelectorAll('[data-editar]').forEach((p) => (p.onblur = async () => { const t = p.textContent.trim(); if (t) await M.salvar({ id: p.dataset.editar, texto: t }); }));
    el.querySelectorAll('[data-apagar]').forEach((b) => (b.onclick = async () => { await M.apagar(b.dataset.apagar); redesenharFolha(); }));
    $('memLimpar')?.addEventListener('click', async () => { if (confirm('Esquecer tudo o que o AuGPT sabe sobre você?')) { await M.apagarTudo(); redesenharFolha(); } });
  },
};

const paginaNotificacoes = {
  titulo: 'Resumo de notificações',
  async desenhar(el) {
    const F = await import('../ferramentas.js');
    const st = F.nativo ? await F.Ferramentas.notifEstado().catch(() => ({ permitido: false, ignorados: [] })) : { permitido: true, ignorados: [] };
    const lista = st.permitido ? await F.notificacoes(48).catch(() => []) : [];
    const apps = new Map();
    for (const n of lista) apps.set(n.pacote || n.app, { app: n.app, pacote: n.pacote || n.app, n: (apps.get(n.pacote || n.app)?.n || 0) + 1 });
    const ignorados = new Set(st.ignorados || []);
    el.innerHTML = `
      <p class="ajuda">Peça no chat: <b>“o que eu perdi?”</b>, <b>“resume minhas notificações”</b> ou <b>“tem mensagem nova?”</b>. O AuGPT guarda só o texto das notificações das últimas 48 horas, no celular, e nada é enviado para fora.</p>
      <div class="cartao-modelo"><div class="cab"><strong>Acesso às notificações</strong>${st.permitido ? '<span class="selo">liberado</span>' : '<span class="selo cpu">desligado</span>'}</div>
        <p>${st.permitido ? `${lista.length} notificações guardadas nas últimas 48 h.` : 'O Android pede que você libere manualmente. Vai aparecer um aviso dizendo que o app pode ler as notificações: é isso mesmo, para poder resumir.'}</p>
        <div class="botoes">${st.permitido ? '<button class="botao pequeno" id="ntResumir" type="button">Resumir agora</button><button class="botao pequeno secundario" id="ntLimpar" type="button">Apagar o que foi guardado</button>' : ''}
        <button class="botao pequeno ${st.permitido ? 'secundario' : ''}" id="ntPermitir" type="button">${st.permitido ? 'Desligar acesso' : 'Liberar acesso'}</button></div></div>
      ${apps.size ? `<h3>Apps</h3><p class="ajuda">Desmarque os que o AuGPT não deve guardar.</p>${[...apps.values()].sort((a, b) => b.n - a.n).map((a) => campo(esc(a.app), `${a.n} nas últimas 48 h`, `<input class="chave" data-pacote="${esc(a.pacote)}" type="checkbox" ${ignorados.has(a.pacote) ? '' : 'checked'}>`)).join('')}` : ''}`;
    $('ntPermitir').onclick = () => F.abrirPermissao('notificacoes');
    $('ntResumir')?.addEventListener('click', () => { fecharFolha(); estado.enviarPedido?.('Resuma minhas notificações das últimas 24 horas'); });
    $('ntLimpar')?.addEventListener('click', async () => { if (F.nativo) await F.Ferramentas.notifLimpar(); redesenharFolha(); });
    el.querySelectorAll('[data-pacote]').forEach((c) => (c.onchange = () => F.nativo && F.Ferramentas.notifIgnorar({ pacote: c.dataset.pacote, ignorar: !c.checked })));
  },
};

const paginaSegundo = {
  titulo: 'Segundo plano',
  async desenhar(el) {
    const st = sistemaNativo ? await Sistema.notificacoesEstado().catch(() => ({ permitido: false })) : { permitido: true };
    el.innerHTML = `
      ${campo('Continuar fora da tela', 'Se você sair do app ou apagar a tela no meio da resposta, o AuGPT termina mesmo assim (mostra uma notificação enquanto trabalha)', chave('chSegundo', cfg.segundoPlano !== false))}
      ${campo('Avisar quando ficar pronta', 'Notificação com o começo da resposta, se o app estiver fora da tela', chave('chAvisar', cfg.avisarPronta !== false))}
      <div class="cartao-modelo"><div class="cab"><strong>Notificações do Android</strong>${st.permitido ? '<span class="selo">permitidas</span>' : '<span class="selo cpu">bloqueadas</span>'}</div>
      <p>${st.permitido ? 'Tudo certo.' : 'Sem permissão, o AuGPT continua respondendo, mas o Android esconde os avisos.'}</p>
      ${st.permitido ? '' : '<button class="botao pequeno" id="pedirNotif" type="button">Permitir notificações</button>'}</div>`;
    $('chSegundo').onchange = (e) => { cfg.segundoPlano = e.target.checked; salvarCfg(); };
    $('chAvisar').onchange = (e) => { cfg.avisarPronta = e.target.checked; salvarCfg(); };
    $('pedirNotif')?.addEventListener('click', async () => {
      const r = await Sistema.notificacoesPedir().catch(() => ({ permitido: false }));
      if (!r.permitido) {
        aviso('O Android não deixou. Abrindo as configurações do app…', 4000);
        await Nativo.abrirConfiguracoesDoApp().catch(() => {});
      }
      redesenharFolha();
    });
  },
};


/* ------------------------------ imagens ------------------------------ */

let desligarVisao = null;
const paginaImagens = {
  titulo: 'Imagens',
  aoSair() { desligarVisao?.(); desligarVisao = null; },
  async desenhar(el) {
    const tem = await visaoClip.instalado();
    const inst = visaoClip.progressoInstalacao();
    const bloco = inst
      ? `<div class="dl"><div class="barra"><i id="clipBarra" style="width:${inst.total ? (inst.bytes / inst.total) * 100 : 0}%"></i></div><span class="progresso-txt" id="clipTxt">${esc(inst.texto)}</span></div>`
      : tem
        ? `${campo('Usar ao identificar', '', chave('chClip', cfg.identificar !== false))}<div class="botoes"><span class="selo">instalada</span><button class="botao pequeno perigo" id="clipApagar" type="button">Apagar</button></div>`
        : `<button class="botao pequeno" id="clipInstalar" type="button">${ICONES.baixar} Baixar · ${visaoClip.TAMANHO_MB} MB</button>`;
    el.innerHTML = `
      ${campo('Ver imagens', 'Carrega a parte de visão do Gemma 4 (um pouco mais de memória e alguns segundos a mais para abrir)', chave('chVisao', cfg.visao !== false))}
      ${campo('Melhor modelo para fotos', 'Mensagens com foto usam o maior Gemma 4 baixado (o E4B acerta bem mais que o E2B). Troca sozinho e leva alguns segundos', chave('chVisaoMaior', cfg.visaoMaior !== false))}
      ${campo('Detalhe das imagens', 'Quanto o Gemma 4 enxerga de cada foto. Máximo vê texturas e letras pequenas; Normal é mais rápido', segmentado('detalheImagem', [[280, 'Normal'], [560, 'Alto'], [1120, 'Máximo']], cfg.detalheImagem || 1120))}
      <div class="cartao-modelo ${tem && cfg.identificar !== false ? 'em-uso' : ''}">
        <div class="cab"><strong>Identificação melhorada (MobileCLIP)</strong></div>
        <p>Quando você pergunta "o que é isso?", o Gemma lista as possibilidades e este modelo confere cada uma comparando a sua foto com o nome e com fotos de referência da internet. Sem ele, o Gemma ainda observa a foto em etapas antes de responder.</p>
        ${bloco}
      </div>
      <p class="sx-nota">As fotos de referência vêm do Bing Imagens (ou do SearXNG, se ligado) e só são buscadas quando a pesquisa não está em "Só conversa".</p>`;
    ligarSegmentados(el, () => motor.descarregar().then(() => avisar('modelo')));
    $('chVisao').onchange = (e) => { cfg.visao = e.target.checked; salvarCfg(); motor.descarregar().then(() => avisar('modelo')); };
    $('chVisaoMaior').onchange = (e) => { cfg.visaoMaior = e.target.checked; salvarCfg(); };
    $('chClip')?.addEventListener('change', async (e) => {
      cfg.identificar = e.target.checked;
      salvarCfg();
      if (!cfg.identificar) await visaoClip.liberar();
      redesenharFolha();
    });
    $('clipInstalar')?.addEventListener('click', async () => {
      try {
        const p = visaoClip.instalar();
        redesenharFolha();
        await p;
        aviso('Identificação melhorada pronta');
      } catch (er) { aviso(er.message, 5000); }
      redesenharFolha();
    });
    $('clipApagar')?.addEventListener('click', async () => {
      if (!confirm('Apagar o MobileCLIP do celular?')) return;
      await visaoClip.apagar();
      redesenharFolha();
    });
    desligarVisao?.();
    desligarVisao = ouvirEvento('visao', () => {
      const p = visaoClip.progressoInstalacao();
      if (p && $('clipBarra')) { $('clipBarra').style.width = `${p.total ? (p.bytes / p.total) * 100 : 0}%`; $('clipTxt').textContent = p.texto; }
      else if (!p && paginaAtual() === paginaImagens) redesenharFolha();
    });
  },
};


/* ------------------------------ integrações com o celular ------------------------------ */

const paginaIntegracoes = {
  titulo: 'Integrações',
  async desenhar(el) {
    const p = await acoesCel.permissoes();
    const perm = (qual, nome, texto) => `<div class="cartao-modelo"><div class="cab"><strong>${nome}</strong>${p[qual] ? '<span class="selo">permitido</span>' : '<span class="selo cpu">sem permissão</span>'}</div>
      <p>${texto}</p>${p[qual] ? '' : `<button class="botao pequeno" data-pedir="${qual}" type="button">Permitir</button>`}</div>`;
    el.innerHTML = `
      ${campo('Ações no celular', 'O AuGPT entende pedidos como os de baixo e mostra um cartão. Nada é feito sem você tocar em Confirmar', chave('chAcoes', cfg.acoesCelular !== false))}
      <div class="exemplos">
        <p>“Me acorda às 6:30 de segunda a sexta”</p>
        <p>“Timer de 12 minutos pro bolo”</p>
        <p>“Me lembra de pagar a conta sexta às 9h”</p>
        <p>“Marca dentista dia 20 às 14h”</p>
        <p>“Manda pro Djeison que chego às 19h”</p>
        <p>“Liga pra mãe” · “Qual o número do João?”</p>
        <p>“Como chego no shopping pelo Waze”</p>
        <p>“Toca Charlie Brown Jr no Spotify” · “Abre o Instagram”</p>
        <p>“O que tenho amanhã?”</p>
      </div>
      <h3>Permissões</h3>
      ${perm('agenda', 'Agenda', 'Para responder “o que tenho hoje/amanhã?”. Criar eventos não precisa: a agenda abre preenchida para você salvar.')}
      ${perm('contatos', 'Contatos', 'Para achar o número quando você pede para mandar mensagem ou ligar para alguém. Sem ela, o WhatsApp abre para você escolher a conversa.')}
      <p class="sx-nota">Tudo fica no aparelho: a agenda e os contatos só são lidos na hora do pedido e não saem do celular.</p>`;
    $('chAcoes').onchange = (e) => { cfg.acoesCelular = e.target.checked; salvarCfg(); };
    el.querySelectorAll('[data-pedir]').forEach((b) => {
      b.onclick = async () => {
        const ok = await acoesCel.pedir(b.dataset.pedir);
        if (!ok) {
          aviso('O Android não deixou. Abrindo as configurações do app…', 4000);
          await Nativo.abrirConfiguracoesDoApp().catch(() => {});
        }
        redesenharFolha();
      };
    });
  },
};

/* ------------------------------ teste de velocidade ------------------------------ */

const num = (v, casas = 1) => (v > 0 ? v.toFixed(casas).replace('.', ',') : '—');

function cartaoTeste(t) {
  const m = acharModelo(t.modelo);
  const linha = (k, v, u) => `<div class="linha-info"><span>${k}</span><b>${v} <small>${u}</small></b></div>`;
  return `<div class="info-bloco teste">
    <div class="teste-cab"><b>${esc(m?.nome || t.modelo)} · ${t.backend.toUpperCase()}${t.mtp === 'ligado' ? ' + MTP' : t.mtp === 'auto' ? ' + MTP auto' : ''}</b><small>${new Date(t.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · ${t.rodadas} rodadas</small></div>
    ${linha('Geração', num(t.media.geracao), 'tok/s')}
    ${linha('Leitura do prompt', num(t.media.leitura, 0), 'tok/s')}
    ${linha('Primeiro token', num(t.media.primeiroToken, 2), 's')}
    ${t.media.inicio > 0 ? linha('Carregar o modelo', num(t.media.inicio, 1), 's') : ''}
  </div>`;
}

const paginaVelocidade = {
  titulo: 'Teste de velocidade',
  async desenhar(el) {
    const baixados = [];
    for (const m of todosModelos()) if (await motor.baixado(m)) baixados.push(m);
    if (!baixados.length) {
      el.innerHTML = '<p class="sx-nota">Baixe um modelo em Ajustes → Modelos para testar a velocidade.</p>';
      return;
    }
    const escolhido = acharModelo(paginaVelocidade.modelo) && baixados.some((m) => m.id === paginaVelocidade.modelo) ? paginaVelocidade.modelo : (baixados.find((m) => m.id === cfg.modelo) || baixados[0]).id;
    paginaVelocidade.modelo = escolhido;
    const m = acharModelo(escolhido);
    const litert = m.motor === 'litert';
    const ultimos = (cfg.testes || []).slice(-8).reverse();
    el.innerHTML = `
      <p class="sx-nota">Mede quantos tokens por segundo o modelo lê e escreve neste celular, com 256 tokens de entrada e 256 de saída. É o mesmo teste do Google AI Edge Gallery. Na pesquisa a geração fica um pouco mais lenta, porque o prompt é bem maior.</p>
      ${campo('Modelo', '', `<select id="benchModelo" class="seletor-campo">${baixados.map((x) => `<option value="${x.id}" ${x.id === escolhido ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</select>`)}
      ${litert ? campo('Comparar', 'Roda o teste três vezes: sem MTP, MTP sempre e MTP automático', chave('chComparar', paginaVelocidade.comparar ?? true)) : '<p class="sx-nota">Modelos .gguf rodam no processador (llama.cpp).</p>'}
      <button class="botao" id="benchIniciar" type="button">Iniciar teste</button>
      <p class="sx-nota" id="benchEstado" hidden></p>
      <div id="benchResultados">${ultimos.map(cartaoTeste).join('')}</div>
      ${ultimos.length ? '<button class="botao pequeno secundario" id="benchLimpar" type="button">Apagar resultados</button>' : ''}`;
    $('benchModelo').onchange = (e) => { paginaVelocidade.modelo = e.target.value; redesenharFolha(); };
    if ($('chComparar')) $('chComparar').onchange = (e) => { paginaVelocidade.comparar = e.target.checked; };
    if ($('benchLimpar')) $('benchLimpar').onclick = () => { cfg.testes = []; salvarCfg(); redesenharFolha(); };
    $('benchIniciar').onclick = async (e) => {
      if (estado.gerando) return aviso('Espere a resposta terminar');
      const botao = e.currentTarget;
      const st = $('benchEstado');
      botao.disabled = true;
      st.hidden = false;
      const planos = litert
        ? ((paginaVelocidade.comparar ?? true) ? [['desligado', 'GPU sem MTP'], ['ligado', 'GPU com MTP sempre'], ['auto', 'GPU com MTP automático']] : [[cfg.mtp === 'desligado' ? 'desligado' : 'ligado', 'GPU']])
        : [['desligado', 'processador']];
      try {
        for (const [mtp, rotulo] of planos) {
          st.textContent = `Testando ${rotulo}… (o celular pode esquentar um pouco)`;
          const r = await motor.testarVelocidade(m, {
            gpu: litert ? cfg.gpu : false, mtp, threads: cfg.threads,
            aoProgresso: (f, t) => { st.textContent = `Testando ${rotulo}: rodada ${f} de ${t}…`; },
          });
          cfg.testes = [...(cfg.testes || []), { modelo: m.id, backend: r.backend, mtp, media: r.media, rodadas: r.rodadas.length, quando: Date.now() }].slice(-30);
          salvarCfg();
        }
        st.hidden = true;
      } catch (err) {
        st.textContent = `O teste falhou: ${err.message || err}`;
      }
      botao.disabled = false;
      avisar('modelo'); // o modelo do chat foi liberado; recarrega na próxima mensagem
      if (paginaAtual() === paginaVelocidade) redesenharFolha();
    };
  },
};

/* ------------------------------ sobre ------------------------------ */

const paginaSobre = {
  titulo: 'Sobre',
  async desenhar(el) {
    const a = await aparelho();
    const linha = (k, v) => `<div class="linha-info"><span>${k}</span><b>${esc(String(v))}</b></div>`;
    el.innerHTML = `
      <div class="info-bloco">
        ${linha('Versão', `${a.versao} (${a.variante === 'generico' ? 'genérico' : 'otimizado'})`)}
        ${linha('Interface', VERSAO_WEB)}
        ${linha('Aparelho', `${a.fabricante} ${a.modelo}`)}
        ${linha('Processador', `${a.soc || '?'} · ${a.nucleos} núcleos`)}
        ${linha('Instruções de IA', `${a.dotprod ? 'dotprod ✓' : 'dotprod ✗'} · ${a.i8mm ? 'i8mm ✓' : 'i8mm ✗'}`)}
        ${linha('GPU', a.gpu || '?')}
        ${linha('RAM', `${(a.ramTotal / 1e9).toFixed(1)} GB`)}
        ${linha('Android', `${a.android} (API ${a.api})`)}
      </div>
      <button class="botao" id="abrirAtualizacao" type="button">Procurar atualização</button>
      <button class="botao pequeno secundario" id="copiarDiag" type="button">${ICONES.copiar} Copiar diagnóstico</button>
      <h3>Dados</h3>
      <button class="botao pequeno perigo" id="limparConversas" type="button">Apagar todas as conversas</button>
      <p class="rodape-ajustes">Tudo roda no aparelho; só a pesquisa usa a internet. Os modelos ficam em Android/data/com.d4v1k1ngg.augpt/files/modelos.</p>`;
    $('abrirAtualizacao').onclick = () => abrirAtualizacao({ empilhar: true });
    $('copiarDiag').onclick = async () => {
      const carregado = motor.modeloCarregado();
      const txt = `AuGPT ${a.versao} (${a.variante}) · ${a.fabricante} ${a.modelo} · ${a.soc} · ${(a.ramTotal / 1e9).toFixed(1)} GB · Android ${a.android} · i8mm ${a.i8mm} · GPU ${a.gpu} · modelo ${carregado || '-'} (${motor.backendCarregado() || '-'})`;
      await navigator.clipboard?.writeText(txt).catch(() => {});
      aviso('Diagnóstico copiado');
    };
    $('limparConversas').onclick = async () => {
      if (!confirm('Apagar todas as conversas? Não dá para desfazer.')) return;
      await acoes.limparConversas?.();
      aviso('Conversas apagadas');
    };
  },
};

const PAGINAS = { assistente: paginaAssistente, modelos: paginaModelos, pesquisa: paginaPesquisa, voz: paginaVoz, aparencia: paginaAparencia, avancado: paginaAvancado, velocidade: paginaVelocidade, geracao: paginaGeracao, imagens: paginaImagens, integracoes: paginaIntegracoes, segundo: paginaSegundo, atalhos: paginaAtalhos, notificacoes: paginaNotificacoes, memoria: paginaMemoria, rotinas: paginaRotinas, sobre: paginaSobre, execucoes: paginaExecucoes };
export { memoriaNecessaria };
