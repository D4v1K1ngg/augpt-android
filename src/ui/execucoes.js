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
  ].join('\n');
}

async function exportarLista(lista, nome, { comConversas = false, formato = 'json' } = {}) {
  if (!lista.length) return aviso('Nenhuma execução para exportar.');
  aviso('Preparando…');
  const p = await pacote(lista, { comConversas });
  if (formato === 'md') await exportar(`${nome}.md`, markdownDe(p), 'text/markdown');
  else await exportar(`${nome}.json`, JSON.stringify(p, null, 1), 'application/json');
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
      <p class="ajuda">Cada mensagem vira uma execução: etapas com tempo, cada chamada ao modelo (tokens, velocidade, raciocínio) e a resposta. Exporte e mande para análise.</p>
      <div class="grade-botoes">
        <button class="botao pequeno" id="exTudoJson" type="button">${ICONES.compartilhar} Tudo (JSON)</button>
        <button class="botao pequeno secundario" id="exTudoMd" type="button">${ICONES.compartilhar} Tudo (relatório)</button>
        <button class="botao pequeno secundario" id="exTudoConv" type="button">${ICONES.compartilhar} Tudo + conversas</button>
      </div>
      ${ix.length ? '' : '<p class="vazio">Nenhuma execução ainda. Mande uma mensagem no chat.</p>'}
      ${[...porConversa.entries()].map(([id, g]) => `
        <div class="grupo-exec">
          <div class="grupo-exec-topo"><b>${esc(g.titulo)}</b><button class="botao pequeno secundario" data-exconv="${esc(id)}" type="button">Exportar</button></div>
          ${g.itens.map((v) => `
            <button class="item-exec" data-ex="${v.id}" type="button">
              <span class="ponto ${COR[v.resultado] || ''}"></span>
              <span class="txt"><b>${esc(v.pedido || '(anexo)')}</b><small>${quando(v.em)} · ${esc(v.modelo || '')} · ${seg(v.duracaoMs)} · ${v.chamadas} chamada${v.chamadas === 1 ? '' : 's'} · ${v.tokens?.saida || 0} tok</small></span>
              ${ICONES.direita}
            </button>`).join('')}
        </div>`).join('')}
      ${ix.length ? '<button class="botao pequeno perigo" id="exApagar" type="button">Apagar execuções</button>' : ''}`;
    const nome = () => `augpt-execucoes-${carimbo()}`;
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
        exportarLista(g.itens, `augpt-conversa-${carimbo()}`, { formato: 'md' });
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
          <button class="botao pequeno" id="exUmMd" type="button">${ICONES.compartilhar} Relatório</button>
          <button class="botao pequeno secundario" id="exUmJson" type="button">${ICONES.compartilhar} JSON</button>
          <button class="botao pequeno secundario" id="exCopiar" type="button">${ICONES.copiar} Copiar</button>
        </div>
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
      $('exUmMd').onclick = () => exportarLista([{ id: x.id }], n, { formato: 'md' });
      $('exUmJson').onclick = () => exportarLista([{ id: x.id }], n);
      $('exCopiar').onclick = async () => {
        await navigator.clipboard?.writeText(registro.emMarkdown(x)).catch(() => {});
        aviso('Relatório copiado');
      };
    },
  };
}
