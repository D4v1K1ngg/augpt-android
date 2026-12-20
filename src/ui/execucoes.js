/**
 * Ajustes → Execuções: lista de tudo que o AuGPT fez (uma linha por mensagem), detalhe com etapas,
 * chamadas ao modelo, tokens, tempos e raciocínio, e exportação (uma, uma conversa ou tudo).
 */
import { $, aviso, ICONES } from '../estado.js';
import { esc } from '../md.js';
import * as registro from '../registro.js';
import * as conversas from '../conversas.js';
import { aparelho } from '../aparelho.js';
import { Sistema, nativo } from '../sistema.js';
import { empurrar } from './folha.js';

const seg = (ms) => `${((ms || 0) / 1000).toFixed(1).replace('.', ',')} s`;
const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const COR = { concluido: 'ok', parado: 'medio', erro: 'ruim', 'em andamento': 'medio' };
const ROTULO = { concluido: 'concluída', parado: 'parada', erro: 'erro', 'em andamento': 'em andamento' };

/** Manda um arquivo pelo menu de compartilhar (no navegador, baixa). */
export async function exportar(nome, conteudo, mime = 'text/plain') {
  if (nativo) {
    try {
      await Sistema.compartilharArquivo({ nome, conteudo, mime, titulo: nome });
      return;
    } catch (e) {
      aviso(`Não exportou: ${e.message}`, 4000);
      return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([conteudo], { type: mime }));
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Salva em Downloads/AuGPT (no navegador, baixa). */
export async function baixar(nome, conteudo, mime = 'text/markdown') {
  if (!nativo) return exportar(nome, conteudo, mime);
  try {
    const r = await Sistema.salvarDownload({ nome, conteudo, mime });
    mostrarSalvo(r.caminho);
  } catch (e) {
    aviso(e.message || String(e), 5000);
  }
}

function mostrarSalvo(caminho) {
  const a = $('aviso');
  aviso(`Salvo em ${caminho}`, 6000);
  // toque no aviso: abre o arquivo
  a.onclick = () => { a.onclick = null; Sistema.abrirDownload().catch(() => {}); };
}

const carimbo = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

async function pacote(lista, { comConversas = false } = {}) {
  const a = await aparelho().catch(() => ({}));
  const execucoes = [];
  for (const v of lista) {
    const x = await registro.ler(v.id);
    if (x) execucoes.push(x);
  }
  const p = {
    formato: 'augpt-android-execucoes/1',
    exportadoEm: new Date().toISOString(),
    app: `${a.versao || ''} (${a.variante || ''})`,
    aparelho: `${a.fabricante || ''} ${a.modelo || ''} · ${a.soc || ''} · ${a.ramTotal ? (a.ramTotal / 1e9).toFixed(1) : '?'} GB · Android ${a.android || ''} · GPU ${a.gpu || '?'}`,
    resumo: resumoDe(execucoes),
    execucoes,
    voz: registro.historicoVoz(),
  };
  if (comConversas) {
    p.conversas = [];
    for (const c of conversas.lista()) {
      const cheia = await conversas.abrir(c.id).catch(() => null);
      if (cheia) p.conversas.push(cheia);
    }
  }
  return p;
}

function resumoDe(xs) {
  const n = xs.length || 1;
  const soma = (f) => xs.reduce((t, x) => t + (f(x) || 0), 0);
  const vel = xs.flatMap((x) => x.chamadas.map((c) => c.velocidade.geracao).filter(Boolean));
  return {
    execucoes: xs.length,
    erros: xs.filter((x) => x.resultado === 'erro').length,
    tempoMedio: seg(soma((x) => x.duracaoMs) / n),
    chamadasPorExecucao: Math.round((soma((x) => x.chamadas.length) / n) * 10) / 10,
    tokensLidos: soma((x) => x.tokens.entrada),
    tokensGerados: soma((x) => x.tokens.saida),
    geracaoMediaTokS: vel.length ? Math.round((vel.reduce((a, b) => a + b, 0) / vel.length) * 10) / 10 : null,
  };
}

function markdownDe(p) {
  const r = p.resumo;
  return [
    `# AuGPT Android — execuções (${p.execucoes.length})`,
    `App ${p.app} · ${p.aparelho} · exportado ${new Date(p.exportadoEm).toLocaleString('pt-BR')}`,
    '',
    `Resumo: ${r.execucoes} execuções · ${r.erros} com erro · média ${r.tempoMedio} · ${r.chamadasPorExecucao} chamadas/execução · ${r.tokensLidos} tokens lidos · ${r.tokensGerados} gerados · geração média ${r.geracaoMediaTokS ?? '?'} tok/s`,
    '',
    ...p.execucoes.map((x) => `${registro.emMarkdown(x)}\n\n---\n`),
    ...(p.voz?.length ? [
      '# Diagnóstico de voz (últimas frases ouvidas no modo voz)',
      '',
      ...p.voz.slice(-60).map((v) => `- ${new Date(v.em).toLocaleString('pt-BR')} · ${v.origem} · ouviu “${v.ouviu || ''}” → “${v.usado || ''}” · ${v.motivo} · ${((v.duracaoMs || 0) / 1000).toFixed(1)} s${v.diag?.length ? ` · ${v.diag.map((d) => `${d.ms}:${d.e}${d.d != null ? `(${typeof d.d === 'object' ? JSON.stringify(d.d) : d.d})` : ''}`).join(' ')}` : ''}`),
    ] : []),
  ].join('\n');
}

async function exportarLista(lista, nome, { comConversas = false, formato = 'json', salvar = false } = {}) {
  if (!lista.length) return aviso('Nenhuma execução para exportar.');
  aviso('Preparando…');
  const p = await pacote(lista, { comConversas });
  const [arquivo, conteudo, mime] = formato === 'md'
    ? [`${nome}.md`, markdownDe(p), 'text/markdown']
    : [`${nome}.json`, JSON.stringify(p, null, 1), 'application/json'];
  if (salvar) await baixar(arquivo, conteudo, mime);
  else await exportar(arquivo, conteudo, mime);
}

/* ------------------------------ lista ------------------------------ */

export const paginaExecucoes = {
  titulo: 'Execuções',
  async desenhar(el) {
    const ix = await registro.indice();
    const porConversa = new Map();
    for (const v of ix) {
      const k = v.conversa?.id || '-';
      if (!porConversa.has(k)) porConversa.set(k, { titulo: v.conversa?.titulo || 'Sem título', itens: [] });
      porConversa.get(k).itens.push(v);
    }
    el.innerHTML = `
      <p class="ajuda">Cada mensagem vira uma execução: etapas com tempo, cada chamada ao modelo (tokens, velocidade, raciocínio), o que o microfone ouviu no modo voz, avisos do app e a resposta. Baixe o relatório e mande para análise.</p>
      <div class="grade-botoes">
        <button class="botao pequeno" id="exBaixarRecentes" type="button">${ICONES.baixar} Baixar relatório (últimas 20)</button>
        <button class="botao pequeno secundario" id="exBaixarTudo" type="button">${ICONES.baixar} Baixar tudo</button>
        <button class="botao pequeno secundario" id="exBaixarJson" type="button">${ICONES.baixar} Tudo em JSON</button>
      </div>
      <details class="mais-exportar"><summary>Compartilhar em vez de baixar</summary>
        <div class="grade-botoes">
          <button class="botao pequeno secundario" id="exTudoMd" type="button">${ICONES.compartilhar} Relatório</button>
          <button class="botao pequeno secundario" id="exTudoJson" type="button">${ICONES.compartilhar} JSON</button>
          <button class="botao pequeno secundario" id="exTudoConv" type="button">${ICONES.compartilhar} Tudo + conversas</button>
        </div>
      </details>
      <p class="sx-nota">Os arquivos baixados ficam em Downloads/AuGPT (app Meus Arquivos).</p>
      ${ix.length ? '' : '<p class="vazio">Nenhuma execução ainda. Mande uma mensagem no chat.</p>'}
      ${[...porConversa.entries()].map(([id, g]) => `
        <div class="grupo-exec">
          <div class="grupo-exec-topo"><b>${esc(g.titulo)}</b><button class="botao pequeno secundario" data-exconv="${esc(id)}" type="button">${ICONES.baixar} Baixar</button></div>
          ${g.itens.map((v) => `
            <button class="item-exec" data-ex="${v.id}" type="button">
              <span class="ponto ${COR[v.resultado] || ''}"></span>
              <span class="txt"><b>${esc(v.pedido || '(anexo)')}</b><small>${quando(v.em)} · ${esc(v.modelo || '')} · ${seg(v.duracaoMs)} · ${v.chamadas} chamada${v.chamadas === 1 ? '' : 's'} · ${v.tokens?.saida || 0} tok</small></span>
              ${ICONES.direita}
            </button>`).join('')}
        </div>`).join('')}
      ${ix.length ? '<button class="botao pequeno perigo" id="exApagar" type="button">Apagar execuções</button>' : ''}`;
    const nome = () => `augpt-execucoes-${carimbo()}`;
    $('exBaixarRecentes').onclick = () => exportarLista(ix.slice(0, 20), `augpt-relatorio-${carimbo()}`, { formato: 'md', salvar: true });
    $('exBaixarTudo').onclick = () => exportarLista(ix, `augpt-relatorio-completo-${carimbo()}`, { formato: 'md', salvar: true });
    $('exBaixarJson').onclick = () => exportarLista(ix, nome(), { salvar: true });
    $('exTudoJson').onclick = () => exportarLista(ix, nome());
    $('exTudoMd').onclick = () => exportarLista(ix, nome(), { formato: 'md' });
    $('exTudoConv').onclick = () => exportarLista(ix, `augpt-tudo-${carimbo()}`, { comConversas: true });
    if ($('exApagar')) $('exApagar').onclick = async () => {
      if (!confirm('Apagar o histórico de execuções? As conversas continuam.')) return;
      await registro.apagarTudo();
      this.desenhar(el);
    };
    el.onclick = (e) => {
      const b = e.target.closest('[data-ex]');
      if (b) return empurrar(paginaDetalhe(b.dataset.ex));
      const c = e.target.closest('[data-exconv]');
      if (c) {
        const g = porConversa.get(c.dataset.exconv);
        exportarLista(g.itens, `augpt-conversa-${carimbo()}`, { formato: 'md', salvar: true });
      }
    };
  },
};

/* ------------------------------ detalhe ------------------------------ */

function paginaDetalhe(id) {
  return {
    titulo: 'Execução',
    async desenhar(el) {
      const x = await registro.ler(id);
      if (!x) { el.innerHTML = '<p class="vazio">Não encontrei essa execução.</p>'; return; }
      const total = Math.max(1, x.duracaoMs);
      const linha = (k, v) => `<div class="linha-info"><span>${k}</span><b>${esc(String(v))}</b></div>`;
      el.innerHTML = `
        <div class="info-bloco">
          ${linha('Pedido', x.pedido || '(anexo)')}
          ${x.anexos?.length ? linha('Anexos', x.anexos.map((a) => `${a.tipo}: ${a.nome}`).join(', ')) : ''}
          ${linha('Quando', new Date(x.em).toLocaleString('pt-BR'))}
          ${linha('Resultado', `${ROTULO[x.resultado] || x.resultado}${x.erro ? ` — ${x.erro}` : ''}`)}
          ${linha('Modelo', x.modelo)}
          ${linha('Tempo', `${seg(x.duracaoMs)} (modelo ${seg(x.tempoModeloMs)})`)}
          ${linha('Tokens', `${x.tokens.entrada} lidos · ${x.tokens.saida} gerados`)}
          ${linha('Ajustes', `pesquisa ${x.ajustes.modo} · ${x.ajustes.profundidade} · think ${x.ajustes.think ? 'sim' : 'não'} · MTP ${x.ajustes.mtp}`)}
        </div>
        <div class="grade-botoes">
          <button class="botao pequeno" id="exUmBaixar" type="button">${ICONES.baixar} Baixar relatório</button>
          <button class="botao pequeno secundario" id="exUmMd" type="button">${ICONES.compartilhar} Compartilhar</button>
          <button class="botao pequeno secundario" id="exUmJson" type="button">${ICONES.compartilhar} JSON</button>
          <button class="botao pequeno secundario" id="exCopiar" type="button">${ICONES.copiar} Copiar</button>
        </div>
        ${x.rota ? `<div class="info-bloco">${linha('Rota', x.rota)}</div>` : ''}
        ${x.voz?.length ? `<h3>O que o microfone ouviu</h3>${x.voz.map((v) => `<div class="chamada-exec"><small>${esc(v.origem)} · ${esc(v.motivo || '')} · ${seg(v.duracaoMs)}</small><p>“${esc(v.ouviu || '')}”${v.usado !== v.ouviu ? ` → “${esc(v.usado || '')}”` : ''}</p>${v.diag?.length ? `<details><summary>linha do tempo</summary><pre>${esc(v.diag.map((d) => `${d.ms} ms  ${d.e}${d.d != null ? `  ${typeof d.d === 'object' ? JSON.stringify(d.d) : d.d}` : ''}`).join('\n'))}</pre></details>` : ''}</div>`).join('')}` : ''}
        ${x.avisos?.length ? `<h3>Avisos do app (${x.avisos.length})</h3><pre class="resposta-exec">${esc(x.avisos.map((a) => `${seg(a.ms)} ${a.nivel}: ${a.texto}`).join('\n\n'))}</pre>` : ''}
        ${x.contexto && Object.keys(x.contexto).length ? `<details><summary>Contexto e aparelho</summary><pre>${esc(JSON.stringify({ ...x.contexto, noFim: x.aparelhoNoFim }, null, 1))}</pre></details>` : ''}
        <h3>Etapas</h3>
        <div class="etapas-exec">${x.etapas.map((e) => `
          <div class="etapa-exec">
            <div class="etapa-exec-topo"><span>${esc(e.nome)}</span><small>${seg(e.duracaoMs)}</small></div>
            <div class="barra-tempo"><i style="margin-left:${(e.emMs / total) * 100}%;width:${Math.max(0.8, ((e.duracaoMs || 0) / total) * 100)}%"></i></div>
            ${e.dados ? `<details><summary>dados</summary><pre>${esc(JSON.stringify(e.dados, null, 1))}</pre></details>` : ''}
          </div>`).join('') || '<p class="vazio">Sem etapas.</p>'}</div>
        <h3>Chamadas ao modelo (${x.chamadas.length})</h3>
        ${x.chamadas.map((c, i) => `
          <div class="chamada-exec">
            <div class="etapa-exec-topo"><b>${i + 1}. ${esc(c.para)}</b><small>${seg(c.duracaoMs)}</small></div>
            <small>${c.tokens.entrada ?? '?'} lidos · ${c.tokens.saida ?? '?'} gerados · ${c.velocidade.geracao ?? '?'} tok/s · 1º token ${c.velocidade.primeiroTokenS ?? '?'} s${c.ajustes.pensar ? ' · think' : ''}${c.ajustes.imagens ? ` · ${c.ajustes.imagens} img` : ''}${c.ajustes.audios ? ` · ${c.ajustes.audios} áudio` : ''}${c.erro ? ` · erro: ${esc(c.erro)}` : ''}</small>
            <details><summary>sistema</summary><pre>${esc(c.sistema)}</pre></details>
            <details><summary>entrada</summary><pre>${esc(c.entrada)}</pre></details>
            ${c.pensamento ? `<details><summary>raciocínio</summary><pre>${esc(c.pensamento)}</pre></details>` : ''}
            <details><summary>saída</summary><pre>${esc(c.saida)}</pre></details>
          </div>`).join('')}
        <h3>Resposta</h3>
        <pre class="resposta-exec">${esc(x.resposta || '(vazia)')}</pre>
        ${x.fontes?.length ? `<h3>Fontes</h3><ul class="fontes-exec">${x.fontes.map((f) => `<li>${esc(f.titulo || '')} <small>${esc(f.site || '')}</small></li>`).join('')}</ul>` : ''}`;
      const n = `augpt-execucao-${x.id}`;
      $('exUmBaixar').onclick = () => exportarLista([{ id: x.id }], n, { formato: 'md', salvar: true });
      $('exUmMd').onclick = () => exportarLista([{ id: x.id }], n, { formato: 'md' });
      $('exUmJson').onclick = () => exportarLista([{ id: x.id }], n);
      $('exCopiar').onclick = async () => {
        await navigator.clipboard?.writeText(registro.emMarkdown(x)).catch(() => {});
        aviso('Relatório copiado');
      };
    },
  };
}
