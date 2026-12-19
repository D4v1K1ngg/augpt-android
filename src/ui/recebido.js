/**
 * Compartilhamento inteligente: o que chega de outro app (texto, link, seleção, imagem, documento)
 * abre uma folha com o que fazer — Resumir, Explicar, Traduzir, Extrair dados, Salvar como nota,
 * Guardar na Biblioteca ou só Perguntar.
 */
import { $, aviso, estado, ICONES } from '../estado.js';
import { esc } from '../md.js';
import * as bib from '../biblioteca.js';
import { ler, dominio } from '../pesquisa.js';
import { arquivoComoFile } from '../sistema.js';
import { abrirFolha, empurrar, fecharFolha } from './folha.js';
import { novaNotaCom } from './notas.js';
import { abrirTradutor } from './tradutor.js';
import { abrirMangaCom } from './manga.js';
import { Ferramentas, nativo as temNativo } from '../ferramentas.js';

const URL_SO = /^\s*(https?:\/\/\S+)\s*$/;
const EXTRAIR = 'Extraia os dados importantes: datas e horários, prazos, valores, nomes, telefones, e-mails, endereços, links e tarefas. Organize em tópicos curtos. Se houver um compromisso ou prazo, sugira no final criar um lembrete.';

/**
 * d: { texto?, arquivos?: [{caminho, nome, mime}], selecao? }
 * acoes: { perguntar(texto, d), enviar(texto, d) } — vindas do main (colocam anexos e mandam).
 */
export function abrirRecebido(d, acoes) {
  const texto = String(d.texto || '').trim();
  const arquivos = d.arquivos || [];
  const link = (URL_SO.exec(texto) || /(https?:\/\/\S+)/.exec(texto) || [])[1] || '';
  const soLink = URL_SO.test(texto);
  const imagens = arquivos.filter((a) => /^image\//.test(a.mime));
  const docs = arquivos.filter((a) => !/^image\//.test(a.mime));
  const tipo = imagens.length && !docs.length && !texto ? 'imagem' : docs.length ? 'documento' : soLink ? 'link' : 'texto';

  const opcoes = [];
  const add = (id, rotulo, sub, ic, cor, faz) => opcoes.push({ id, rotulo, sub, ic, cor, faz });
  if (tipo === 'imagem') {
    add('descrever', 'Descrever', 'O que tem na imagem', 'imagem', 'b-rosa', () => acoes.enviar('Descreva a imagem com detalhes.', d));
    add('identificar', 'Identificar', 'O que é isso?', 'lupa', 'b-ouro', () => acoes.enviar('O que é isso?', d));
    add('ler', 'Ler o texto', 'Transcreve o que está escrito', 'arquivo', 'b-azul', () => acoes.enviar('Transcreva todo o texto que aparece na imagem, organizado.', d));
    add('extrair', 'Extrair dados', 'Datas, valores, contatos…', 'faisca', 'b-verde', () => acoes.enviar(EXTRAIR, d));
    add('traduzir', 'Traduzir', 'O texto da imagem', 'onda', 'b-roxo', () => acoes.enviar('Leia o texto da imagem e traduza para o português do Brasil.', d));
    add('manga', 'Traduzir mangá', 'Tradução dentro dos balões', 'livro', 'b-rosa', () => { fecharFolha(); abrirMangaCom(imagens.map((a) => a.caminho)); });
  } else {
    const alvo = tipo === 'link' ? `esta página: ${link}` : tipo === 'documento' ? 'o arquivo' : 'este texto';
    const corpo = tipo === 'texto' ? `\n\n${texto}` : '';
    add('resumir', 'Resumir', tipo === 'link' ? 'Lê a página e resume' : 'Os pontos principais', 'lampada', 'b-ouro', () => acoes.enviar(`Resuma ${alvo}${corpo}`, d, { semTexto: true }));
    add('explicar', 'Explicar', 'De um jeito simples', 'livro', 'b-azul', () => acoes.enviar(`Explique de um jeito simples ${alvo}${corpo}`, d, { semTexto: true }));
    add('extrair', 'Extrair dados', 'Datas, valores, contatos, tarefas', 'faisca', 'b-verde', () => acoes.enviar(`${EXTRAIR}\n\n${tipo === 'link' ? `Página: ${link}` : tipo === 'documento' ? '' : texto}`, d, { semTexto: true }));
    if (tipo === 'texto' || d.digitalizado?.texto) add('traduzir', 'Traduzir', 'Offline, na hora', 'onda', 'b-roxo', () => abrirTradutor(texto || d.digitalizado.texto, 'pt'));
    else add('traduzir', 'Traduzir', 'Para o português', 'onda', 'b-roxo', () => acoes.enviar(`Traduza para o português do Brasil (se já estiver em português, traduza para o inglês) ${alvo}`, d, { semTexto: true }));
    if (docs.some((a) => /\.(cbz|zip)$/i.test(a.nome || a.caminho) || (/pdf/.test(a.mime) && !d.digitalizado))) {
      add('manga', 'Ler como mangá', 'Tradução dentro dos balões', 'livro', 'b-rosa', () => { fecharFolha(); abrirMangaCom(docs.map((a) => a.caminho)); });
    }
    if (d.digitalizado?.pdf) {
      add('salvarPdf', 'Salvar PDF', 'Em Downloads/AuGPT', 'arquivo', 'b-azul', async () => {
        try {
          const r = await Ferramentas.salvarEmDownloads({ caminho: d.digitalizado.pdf, nome: `${d.digitalizado.nome}.pdf`, mime: 'application/pdf' });
          aviso(`PDF salvo em ${r.onde}`, 4000);
        } catch (e) { aviso(e.message, 4000); }
      });
      add('enviarPdf', 'Enviar PDF', 'WhatsApp, e-mail, Drive…', 'compartilhar', 'b-verde', () => Ferramentas.compartilharCaminho({ caminho: d.digitalizado.pdf, mime: 'application/pdf' }).catch((e) => aviso(e.message)));
    }
    // tem data ou horário? oferece lembrete primeiro
    if (tipo === 'texto' && /\b(amanh[ãa]|hoje|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|\d{1,2}\/\d{1,2}|\d{1,2}h\d{0,2}|\d{1,2}:\d{2}|semana que vem|m[êe]s que vem|prazo|vence|vencimento)\b/i.test(texto)) {
      opcoes.unshift({ id: 'lembrete', rotulo: 'Criar lembrete', sub: 'Achei uma data no texto', ic: 'sino', cor: 'b-ouro', faz: () => acoes.enviar(`Crie um lembrete a partir deste texto (use a data e a hora que aparecem nele):\n\n${texto.slice(0, 600)}`, d) });
    }
    if (tipo !== 'documento') add('nota', 'Salvar como nota', 'Em Notas, com lembrete se quiser', 'lapis', 'b-ciano', () => novaNotaCom(texto));
    add('biblioteca', 'Guardar na Biblioteca', 'Para consultar depois, offline', 'livro', 'b-laranja', () => empurrar(paginaGuardar(d, { texto, link, soLink, docs })));
  }
  add('perguntar', 'Perguntar', 'Escrever o que você quer', 'lapis', 'b-ambar', () => acoes.perguntar(texto, d));

  const previa = d.digitalizado ? `${d.digitalizado.paginas} página${d.digitalizado.paginas === 1 ? '' : 's'} digitalizada${d.digitalizado.paginas === 1 ? '' : 's'}${d.digitalizado.texto ? ` · “${d.digitalizado.texto.slice(0, 220).replace(/\s+/g, ' ')}…”` : ''}`
    : tipo === 'imagem' ? `${imagens.length} imagem${imagens.length > 1 ? 's' : ''}`
    : tipo === 'documento' ? docs.map((a) => a.nome).join(', ')
    : tipo === 'link' ? link : texto.slice(0, 280) + (texto.length > 280 ? '…' : '');
  abrirFolha({
    titulo: d.digitalizado ? 'Documento digitalizado' : d.selecao ? 'Texto selecionado' : 'Recebido de outro app',
    desenhar(el) {
      el.innerHTML = `
        <div class="recebido-previa"><span class="badge ${tipo === 'imagem' ? 'b-rosa' : tipo === 'link' ? 'b-azul' : tipo === 'documento' ? 'b-laranja' : 'b-ouro'}">${ICONES[tipo === 'imagem' ? 'imagem' : tipo === 'documento' ? 'arquivo' : tipo === 'link' ? 'compartilhar' : 'lapis']}</span>
          <p>${esc(previa)}</p></div>
        <div class="recursos recebido-acoes">${opcoes.map((o) => `<button class="recurso" data-op="${o.id}" type="button"><span class="badge ${o.cor}">${ICONES[o.ic] || ''}</span><b>${o.rotulo}</b><small>${o.sub}</small></button>`).join('')}</div>`;
      el.onclick = (e) => {
        const b = e.target.closest('[data-op]');
        if (!b) return;
        const o = opcoes.find((x) => x.id === b.dataset.op);
        if (!['biblioteca', 'nota', 'traduzir', 'salvarPdf', 'enviarPdf'].includes(o.id)) fecharFolha();
        if (o.id === 'traduzir' && (tipo === 'texto' || d.digitalizado?.texto)) fecharFolha();
        o.faz();
      };
    },
  });
}

/* ------------------------------ guardar na Biblioteca ------------------------------ */

function paginaGuardar(d, { texto, link, soLink, docs }) {
  return {
    titulo: 'Guardar na Biblioteca',
    async desenhar(el) {
      const cats = await bib.categorias().catch(() => []);
      el.innerHTML = `<p class="ajuda">Escolha a categoria. O AuGPT lê o conteúdo e guarda para consultar offline (com a Biblioteca ligada no chat).</p>
        ${cats.length ? cats.map((c) => `<button class="item-exec" data-cat="${c.id}" type="button"><span class="txt"><b>${esc(c.icone || '📚')} ${esc(c.nome)}</b><small>${c.docs?.length || 0} documento${c.docs?.length === 1 ? '' : 's'}</small></span>${ICONES.direita}</button>`).join('')
          : '<p class="vazio">Você ainda não tem categorias. Crie uma na Biblioteca primeiro.</p>'}`;
      el.onclick = async (e) => {
        const b = e.target.closest('[data-cat]');
        if (!b) return;
        b.disabled = true;
        try {
          aviso('Preparando…');
          const arquivos = [];
          if (docs.length) {
            for (const a of docs) arquivos.push(await arquivoComoFile(a.caminho, a.nome, a.mime));
          } else if (soLink) {
            const p = await ler({ url: link, site: dominio(link), titulo: link });
            const corpo = `${p.titulo}\n${link}\n\n${p.trechos.join('\n\n')}`;
            arquivos.push(new File([corpo], `${(p.titulo || dominio(link)).replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 60) || 'pagina'}.txt`, { type: 'text/plain' }));
          } else {
            const nome = texto.split('\n')[0].replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 50).trim() || 'texto';
            arquivos.push(new File([texto], `${nome}.txt`, { type: 'text/plain' }));
          }
          fecharFolha();
          aviso('Guardando na Biblioteca… acompanhe em Biblioteca', 4000);
          const r = await bib.importar(b.dataset.cat, arquivos, { garantirModelo: estado.garantirModelo });
          aviso(r?.erros?.length ? `Guardado com avisos: ${r.erros[0]}` : 'Guardado na Biblioteca ✓', 4000);
        } catch (er) {
          b.disabled = false;
          aviso(er.message, 5000);
        }
      };
    },
  };
}
