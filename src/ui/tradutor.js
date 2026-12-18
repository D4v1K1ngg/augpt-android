/**
 * Tradutor offline (ML Kit no aparelho): detecta o idioma, baixa o pacote na primeira vez (~30 MB),
 * traduz texto digitado, colado, de uma foto (OCR) ou compartilhado. "Com a IA" manda para o chat
 * quando precisa de contexto ou tom.
 */
import { $, aviso, ICONES } from '../estado.js';
import { esc } from '../md.js';
import * as ferramentas from '../ferramentas.js';
import { Nativo } from '../nativo.js';
import * as anexos from '../anexos.js';
import { abrirFolha, fecharFolha, redesenharFolha } from './folha.js';

let de = 'auto';
let para = 'pt';
let entradaTexto = '';
let saidaTexto = '';
let detectado = '';
let ouvinte = null;

const opcoes = (atual, comAuto) => `${comAuto ? `<option value="auto" ${atual === 'auto' ? 'selected' : ''}>Detectar</option>` : ''}${ferramentas.IDIOMAS.map(([c, n]) => `<option value="${c}" ${c === atual ? 'selected' : ''}>${n}</option>`).join('')}`;

async function traduzirAgora() {
  const t = $('trEntrada').value.trim();
  entradaTexto = $('trEntrada').value;
  if (!t) return;
  const b = $('trTraduzir');
  b.disabled = true;
  $('trSaida').textContent = 'Traduzindo…';
  try {
    if (!ouvinte && ferramentas.nativo) ouvinte = await ferramentas.Ferramentas.addListener('traducaoEstado', (e) => { const s = $('trSaida'); if (s && b.disabled) s.textContent = e.texto; });
    const r = await ferramentas.traduzir(t, para, de);
    saidaTexto = r.texto;
    detectado = de === 'auto' ? r.de : '';
    redesenharFolha();
  } catch (e) {
    $('trSaida').textContent = `Não traduziu: ${e.message}`;
  } finally {
    if ($('trTraduzir')) $('trTraduzir').disabled = false;
  }
}

const pagina = {
  titulo: 'Tradutor',
  aoSair() { ouvinte?.remove?.(); ouvinte = null; },
  async desenhar(el) {
    const baixados = ferramentas.nativo ? await ferramentas.Ferramentas.idiomasBaixados().then((r) => r.idiomas || []).catch(() => []) : [];
    el.innerHTML = `
      <div class="tr-idiomas">
        <select id="trDe" class="seletor-campo">${opcoes(de, true)}</select>
        <button class="icone" id="trTrocar" type="button" aria-label="Trocar">⇄</button>
        <select id="trPara" class="seletor-campo">${opcoes(para, false)}</select>
      </div>
      <textarea id="trEntrada" class="caixa-texto" rows="5" placeholder="Digite, cole ou traga um texto de uma foto…">${esc(entradaTexto)}</textarea>
      <div class="grade-botoes">
        <button class="botao" id="trTraduzir" type="button">Traduzir</button>
        <button class="botao secundario" id="trFoto" type="button">${ICONES.imagem} Foto</button>
        <button class="botao secundario" id="trColar" type="button">${ICONES.colar || ''} Colar</button>
      </div>
      <div class="tr-saida-caixa">
        ${detectado ? `<small class="ajuda">Detectado: ${esc(ferramentas.nomeIdioma(detectado))}</small>` : ''}
        <div id="trSaida" class="tr-saida">${esc(saidaTexto) || '<span class="ajuda">A tradução aparece aqui. Funciona sem internet depois que o idioma é baixado.</span>'}</div>
        ${saidaTexto ? `<div class="grade-botoes">
          <button class="botao pequeno secundario" id="trCopiar" type="button">${ICONES.copiar || ''} Copiar</button>
          <button class="botao pequeno secundario" id="trCompartilhar" type="button">${ICONES.compartilhar} Compartilhar</button>
          <button class="botao pequeno secundario" id="trIA" type="button">${ICONES.faisca || ''} Com a IA</button>
        </div>` : ''}
      </div>
      ${baixados.length ? `<h3>Idiomas no celular</h3><div class="tr-baixados">${baixados.map((l) => `<span class="nota-cat">${esc(ferramentas.nomeIdioma(l))}${l !== 'en' ? ` <button class="tr-apagar" data-apagar="${l}" type="button" aria-label="Apagar">×</button>` : ''}</span>`).join('')}</div>` : ''}`;
    $('trDe').onchange = (e) => { de = e.target.value; };
    $('trPara').onchange = (e) => { para = e.target.value; };
    $('trTrocar').onclick = () => {
      const origem = de === 'auto' ? detectado || 'en' : de;
      de = para;
      para = origem;
      if (saidaTexto) { entradaTexto = saidaTexto; saidaTexto = ''; }
      redesenharFolha();
    };
    $('trTraduzir').onclick = traduzirAgora;
    $('trColar').onclick = async () => {
      const t = await navigator.clipboard?.readText?.().catch(() => '') || '';
      if (!t) return aviso('Nada copiado');
      $('trEntrada').value = t;
      traduzirAgora();
    };
    $('trFoto').onclick = async () => {
      const [f] = await anexos.escolher('camera');
      if (!f) return;
      try {
        aviso('Lendo o texto da foto…');
        const a = await anexos.preparar(f);
        const r = ferramentas.nativo ? await Nativo.ocrImagem({ caminho: await anexos.caminhoAbsoluto(a.caminho) }) : { texto: 'Texto de exemplo da foto (demo)' };
        anexos.apagar(a);
        if (!r.texto?.trim()) return aviso('Não achei texto na foto');
        $('trEntrada').value = r.texto;
        traduzirAgora();
      } catch (e) {
        aviso(e.message, 4000);
      }
    };
    $('trCopiar')?.addEventListener('click', async () => { await navigator.clipboard?.writeText(saidaTexto).catch(() => {}); aviso('Copiado'); });
    $('trCompartilhar')?.addEventListener('click', async () => {
      const { Sistema, nativo } = await import('../sistema.js');
      if (nativo) Sistema.compartilharTexto({ texto: saidaTexto }).catch(() => {});
      else navigator.share?.({ text: saidaTexto }).catch(() => {});
    });
    $('trIA')?.addEventListener('click', () => {
      fecharFolha();
      pagina.aoIA?.(`Traduza para ${ferramentas.nomeIdioma(para).toLowerCase()} com naturalidade, mantendo o tom e o formato:\n\n${$('trEntrada')?.value || entradaTexto}`);
    });
    el.querySelectorAll('[data-apagar]').forEach((b) => (b.onclick = async () => {
      await ferramentas.Ferramentas.apagarIdioma({ idioma: b.dataset.apagar }).catch((e) => aviso(e.message));
      redesenharFolha();
    }));
  },
};

/** O main diz como mandar um pedido para o chat ("Com a IA"). */
export function configurarTradutor({ aoIA }) { pagina.aoIA = aoIA; }

/** Abre o tradutor (opcionalmente com um texto, que já é traduzido). */
export function abrirTradutor(texto = '', destino = null) {
  if (destino) para = destino;
  if (texto) { entradaTexto = texto; saidaTexto = ''; detectado = ''; de = 'auto'; }
  abrirFolha(pagina);
  if (texto) setTimeout(traduzirAgora, 50);
}
