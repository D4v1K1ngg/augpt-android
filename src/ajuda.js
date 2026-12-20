/**
 * Ajuda do próprio app: quando a pergunta é sobre o AuGPT ("onde mudo o tema?", "como ligo a bolha do
 * mangá?"), o modelo recebe o mapa das telas e ajustes (só as partes ligadas à pergunta, para caber nos
 * modelos leves) e a resposta ganha botões que abrem a tela certa.
 */
import { cfg } from './estado.js';

const sem = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** tela: o que o botão abre (main.js → abrirTelaAjuda). */
const SECOES = [
  { tela: 'ajustes:modelos', rotulo: 'Ajustes → Modelos', chaves: 'modelo modelos baixar download gemma qwen lfm minicpm importar gguf litertlm trocar modelo apagar modelo espaco leve pausar velocidade',
    texto: `Ajustes → Modelos: baixar, pausar/continuar o download (mostra MB/s e tempo restante), usar, apagar e importar modelos (.gguf/.litertlm). Cada modelo tem selo GPU/CPU, "Leve · assistente" (bons para o dia a dia, fracos em pesquisa), "vê imagens" e "Recomendado". "Baixar com dados móveis" fica no fim da página. Para trocar rápido: toque no nome do modelo no topo do chat.` },
  { tela: 'ajustes:geracao', rotulo: 'Ajustes → Geração', chaves: 'temperatura top-k top-p instrucoes instrucao personalidade semente tamanho resposta resposta maior resposta menor sistema prompt',
    texto: `Ajustes → Geração (por modelo): temperatura (ou automática), tamanho máximo da resposta, top-k/top-p, semente e "Instruções" (texto que o modelo sempre segue, ex.: "responda curto").` },
  { tela: 'ajustes:pesquisa', rotulo: 'Ajustes → Pesquisa', chaves: 'pesquisa pesquisar internet web searxng profundidade fontes rapida funda quando pesquisar embeddinggemma sentido',
    texto: `Ajustes → Pesquisa: "Quando pesquisar" (Auto/Sempre/Nunca), Profundidade (Rápida 3 páginas, Normal 5, Funda 8), SearXNG (buscador próprio via Termux) e a pesquisa por sentido (EmbeddingGemma). No chat, o botão "Automático" ao lado de Think também muda o modo.` },
  { tela: 'ajustes:imagens', rotulo: 'Ajustes → Imagens', chaves: 'imagem imagens foto fotos visao ver imagens detalhe identificar mobileclip camera',
    texto: `Ajustes → Imagens: ligar "Ver imagens" (visão do Gemma 4), detalhe das imagens, "Melhor modelo para fotos" e o MobileCLIP para identificar objetos.` },
  { tela: 'galeria:fotos', rotulo: 'Explorar → Fotos', chaves: 'galeria foto fotos achar foto buscar foto procurar foto embeddinggemma 2 parecidas indexar ler as fotos',
    texto: `Explorar → Fotos (Busca de mídia): ache fotos do celular descrevendo o conteúdo, enquanto digita. Usa o EmbeddingGemma 2 (485 MB, entende português) ou o MobileCLIP. Toque numa foto: abrir, "Parecidas" ou "Mandar no chat". Também dá para pedir no chat: "acha a foto do recibo".` },
  { tela: 'galeria:videos', rotulo: 'Explorar → Momentos', chaves: 'video videos momento momentos trecho clipe cortar partida embeddinggemma 2',
    texto: `Explorar → Momentos: adicione um vídeo, o AuGPT lê cada trecho de 2 s (imagem e som) com o EmbeddingGemma 2 e você busca o momento por frase ("final da partida"). Escolha 3, 5 ou 10 resultados, toque para tocar o trecho e "Salvar este clipe" grava em Filmes/AuGPT.` },
  { tela: 'manga', rotulo: 'Explorar → Mangá', chaves: 'manga mangas manhwa quadrinho hq balao baloes traduzir manga bolha flutuante cbz pdf capitulo',
    texto: `Explorar → Mangá: "Abrir capítulo" (imagens, CBZ, ZIP ou PDF) traduz dentro dos balões; idioma do mangá (inglês, japonês, coreano, chinês) e tradução Rápida (offline) ou Caprichada (usa o modelo do chat). Segurar a página mostra o original. "Ligar bolha": bolha flutuante que traduz a tela de qualquer app (1 toque traduz, segurar arrasta, 2 toques abrem os ajustes; tocar na tradução volta ao original). Precisa de "Sobrepor a outros apps" e da permissão de captura de tela.` },
  { tela: 'tradutor', rotulo: 'Explorar → Tradutor', chaves: 'tradutor traduzir traducao idioma idiomas ingles espanhol offline',
    texto: `Explorar → Tradutor: tradução offline (mais de 50 idiomas, baixa cada idioma na primeira vez). Texto selecionado em outro app → "Perguntar ao AuGPT" também traduz.` },
  { tela: 'notas', rotulo: 'Notas e lembretes', chaves: 'nota notas lembrete lembretes lembrar repetir mensal semanal todo dia fatura alarme resumo do dia tarefa compras',
    texto: `Notas e lembretes (barra de baixo → Notas): criar notas e lembretes que repetem (diário, semanal, mensal, anual). No chat: "me lembra todo dia 19 de pagar a fatura". A notificação tem "Feito" e "Adiar 10 min". Na mesma tela, a seção "Resumo do dia" liga a notificação da manhã e escolhe o horário.` },
  { tela: 'ajustes:voz', rotulo: 'Ajustes → Voz e áudio', chaves: 'voz falar ouvir ditado microfone leitura voz alta ler respostas audio gemma offline google velocidade da voz modo voz conversa por voz',
    texto: `Ajustes → Voz e áudio: qual voz (AuGPT ou Android), velocidade, "Ler respostas em voz alta", "Enviar ao terminar de falar", Ditado (Google: aparece enquanto fala; Gemma offline: grava e transcreve sem internet) e "Ouvir áudios (Gemma 4)". O modo conversa por voz é o botão de ondas no topo do chat; ações que pedem confirmação são confirmadas falando "sim" ou "não". Na seção "Conversa por voz": Interromper falando (falar por cima faz ele parar e ouvir), Sensibilidade e Sons de aviso.` },
  { tela: 'ajustes:assistente', rotulo: 'Ajustes → Assistente do celular', chaves: 'assistente padrao assistente digital botao lateral segurar botao home tela de bloqueio bloqueado hey jarvis jarvis palavra de ativacao acordar ouvir sempre fone bluetooth botao do fone gemini bixby',
    texto: `Ajustes → Assistente do celular: "Escolher o AuGPT" como assistente digital do Android (no Samsung: Configurações → Apps → Escolher apps padrão → Assistente digital). Aí segurar o botão home/lateral, o gesto do canto e segurar o botão do fone abrem a conversa por voz, até bloqueado (ações e dados pessoais pedem desbloqueio). "Ouvir Hey Jarvis": palavra de ativação sem internet (~3,6 MB), com sensibilidade e opção de ouvir com a tela apagada (gasta mais bateria).` },
  { tela: 'ajustes:aparencia', rotulo: 'Ajustes → Aparência', chaves: 'tema claro escuro modo claro modo escuro cor aparencia letra fonte tamanho do texto sistema',
    texto: `Ajustes → Aparência: Tema (Escuro, Claro ou Sistema) e tamanho do texto das conversas.` },
  { tela: 'ajustes:atalhos', rotulo: 'Ajustes → App → Widget e atalhos', chaves: 'widget tela inicial atalho atalhos botao lateral bloco notificacoes rapido janela rapida',
    texto: `Ajustes → Widget e atalhos: widget da tela inicial (estilo One UI), bloco na barra de notificações, atalhos ao segurar o ícone e "AuGPT Rápido" (para usar no botão lateral da Samsung).` },
  { tela: 'ajustes:rotinas', rotulo: 'Ajustes → Rotinas', chaves: 'rotina rotinas bom dia sequencia automatizar horario',
    texto: `Ajustes → Rotinas: sequências de pedidos disparadas por uma frase ("Bom dia!") ou por horário, com exemplos prontos.` },
  { tela: 'ajustes:memoria', rotulo: 'Ajustes → Memória', chaves: 'memoria lembra que eu esquece o que voce sabe sobre mim fatos',
    texto: `Ajustes → Memória: o que o AuGPT sabe sobre você ("lembra que eu…", "esquece que…"), com chave para usar nas respostas.` },
  { tela: 'ajustes:notificacoes', rotulo: 'Ajustes → Resumo de notificações', chaves: 'notificacao notificacoes resumo o que eu perdi',
    texto: `Ajustes → Resumo de notificações: permitir o acesso às notificações para pedir "o que eu perdi?". Tudo fica no celular.` },
  { tela: 'ajustes:integracoes', rotulo: 'Ajustes → Integrações', chaves: 'integracao integracoes alarme agenda contatos whatsapp mapas lanterna volume brilho celular acoes',
    texto: `Ajustes → Integrações: ações no celular pelo chat (alarme, timer, agenda, contatos, mensagem no WhatsApp, ligar, mapas, lanterna, volume, brilho). Sempre aparece um cartão para confirmar.` },
  { tela: 'ajustes:segundo', rotulo: 'Ajustes → Segundo plano', chaves: 'segundo plano fora da tela notificacao pronta continuar bateria',
    texto: `Ajustes → Segundo plano: "Continuar fora da tela" e "Avisar quando ficar pronta".` },
  { tela: 'ajustes:avancado', rotulo: 'Ajustes → Avançado', chaves: 'avancado gpu mtp nucleos threads memoria da conversa contexto tokens esquentando',
    texto: `Ajustes → Avançado: usar a GPU, aceleração MTP, núcleos do processador e "Memória da conversa" (contexto em tokens).` },
  { tela: 'ajustes:velocidade', rotulo: 'Ajustes → Teste de velocidade', chaves: 'teste de velocidade tokens por segundo desempenho lento rapido',
    texto: `Ajustes → Teste de velocidade: mede leitura e geração de cada modelo (com e sem MTP).` },
  { tela: 'ajustes:execucoes', rotulo: 'Ajustes → Execuções', chaves: 'execucoes execucao log relatorio etapas exportar raciocinio erro',
    texto: `Ajustes → Execuções: registro de cada resposta (etapas, tokens, tempos, raciocínio) com botão de exportar para mandar quando algo der errado.` },
  { tela: 'ajustes:sobre', rotulo: 'Ajustes → Sobre', chaves: 'versao atualizacao atualizar sobre dados apagar tudo',
    texto: `Ajustes → Sobre: versão, aparelho e dados. As atualizações aparecem sozinhas quando há versão nova.` },
  { tela: 'biblioteca', rotulo: 'Biblioteca', chaves: 'biblioteca conhecimento offline documentos categoria guardar',
    texto: `Biblioteca (barra de baixo): conhecimento offline por categorias; ligada no chat, responde com o que você guardou. Dá para guardar páginas e arquivos pelo compartilhar do Android.` },
  { tela: 'explorar', rotulo: 'Explorar', chaves: 'explorar ferramentas digitalizar documento reuniao gravar escanear pdf',
    texto: `Explorar (barra de baixo): Mangá, Fotos, Momentos, Tradutor, Rotinas, Memória, Conversas, Digitalizar (scanner com OCR e PDF), e Gravar reunião (até 90 min, extrai tarefas para as Notas). Widget e atalhos fica em Ajustes → App; Execuções em Ajustes → Sistema.` },
  { tela: 'gaveta', rotulo: 'Conversas', chaves: 'conversa conversas historico apagar conversa buscar conversa nova conversa',
    texto: `Conversas: menu ☰ no topo (ou Explorar → Conversas), com busca; o mesmo menu tem atalhos para Biblioteca e Notas. "+" no topo começa uma conversa nova. O app sempre abre na tela inicial.` },
  { tela: 'chat', rotulo: 'Chat', chaves: 'youtube video link assistir legenda comentarios',
    texto: `YouTube: cole o link de um vídeo (ou Shorts) no chat e peça o que quiser ("resume", "o que ele fala da bateria?"). O AuGPT lê a legenda com os horários, a descrição e os comentários; sem legenda, baixa só o áudio e o Gemma 4 ouve (vídeos até 20 min). Em review, tutorial e "como fazer", a pesquisa também assiste aos melhores vídeos. Os horários na resposta abrem o vídeo naquele ponto.` },
  { tela: 'chat', rotulo: 'Chat', chaves: 'anexar anexo arquivo camera colar think pensar automatico chat enviar compartilhar',
    texto: `Chat: o clipe abre a grade de anexos (Câmera, Galeria, Arquivo, Digitalizar, Gravar, Reunião, Vídeo, Áudio, Colar). "Think" faz o modelo raciocinar antes; "Automático" escolhe quando pesquisar. Compartilhar algo de outro app com o AuGPT abre opções prontas (resumir, traduzir, criar lembrete…).` },
];

const NOMES_APP = /\b(augpt|app|aplicativo|ajuste|ajustes|configurac\w*|configuro|configurar|opcao|opcoes)\b/;
const PERGUNTA = /\b(onde|como|cade|qual|quais|tem como|da pra|da para|consigo|existe|posso|e possivel|me ajuda|nao acho|nao encontro|sumiu|mudar|trocar|ativar|desativar|ligar|desligar)\b/;
const COISAS = new RegExp(`\\b(${[
  'tema', 'modo claro', 'modo escuro', 'tamanho do texto', 'widget', 'bolha', 'manga', 'ditado', 'voz do augpt', 'leitura em voz', 'lembrete', 'lembretes', 'rotina', 'rotinas',
  'memoria do augpt', 'galeria', 'momentos', 'tradutor', 'searxng', 'profundidade', 'gpu', 'mtp', 'nucleos', 'contexto', 'modelo', 'modelos', 'download', 'baixar o modelo',
  'botao lateral', 'atalho', 'atalhos', 'notificacoes', 'execucoes', 'biblioteca', 'think', 'anexar', 'segundo plano', 'embeddinggemma', 'mobileclip', 'temperatura',
].join('|')})\\b`);

/** A pergunta é sobre usar/configurar o próprio AuGPT? */
export function sobreOApp(pergunta) {
  const t = sem(pergunta);
  if (t.length > 400) return false;
  if (/\b(augpt|esse app|este app|desse app|deste app|nesse app|neste app|no app|do app)\b/.test(t) && PERGUNTA.test(t)) return true;
  if (NOMES_APP.test(t) && PERGUNTA.test(t) && COISAS.test(t)) return true;
  // "onde mudo o tema?", "como ligo a bolha do mangá?"
  return /\b(onde|como|cade|da pra|tem como|consigo)\b/.test(t) && /\b(mudo|mudar|troco|trocar|ligo|ligar|desligo|desligar|ativo|ativar|desativo|desativar|configuro|configurar|acho|encontro|fica|uso|usar|baixo|baixar|apago|apagar|coloco|colocar|tiro|tirar|deixo|deixar|vejo|ver|pauso|pausar|funciona)\b/.test(t) && COISAS.test(t);
}

/** As partes do guia ligadas à pergunta (as mais parecidas primeiro). */
export function secoesPara(pergunta, max = 4) {
  const t = ` ${sem(pergunta).replace(/[^\w\s-]/g, ' ')} `;
  const notas = SECOES.map((s) => {
    let n = 0;
    for (const c of s.chaves.split(' ')) if (c.length > 2 && t.includes(` ${c}`)) n += c.length > 5 ? 2 : 1;
    // frases de duas palavras ("modo claro", "botao lateral")
    for (const f of s.chaves.match(/\b\w+ \w+\b/g) || []) if (t.includes(f)) n += 3;
    return { s, n };
  }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  return notas.slice(0, max).map((x) => x.s);
}

/** Como o app está configurado agora (para "qual modelo estou usando?", "o tema está claro?"). */
function estadoAtual(nomeModelo) {
  const tema = { claro: 'claro', escuro: 'escuro', sistema: 'segue o sistema' }[cfg.tema || 'escuro'];
  return `Agora: modelo ${nomeModelo || 'nenhum'}, tema ${tema}, ditado ${cfg.ditado === 'gemma' ? 'Gemma offline' : 'Google'}, pesquisa ${cfg.modo || 'auto'} / ${cfg.profundidade || 'normal'}, GPU ${cfg.gpu === false ? 'desligada' : 'ligada'}.`;
}

export function prompt(pergunta, nomeModelo) {
  const secoes = secoesPara(pergunta);
  const lista = secoes.length ? secoes : SECOES.filter((s) => ['explorar', 'chat', 'ajustes:modelos'].includes(s.tela));
  const sis = `Você é o AuGPT, assistente que roda no celular do usuário. A pergunta é sobre como usar ou configurar o próprio AuGPT. Responda em português do Brasil, curto e prático: diga exatamente onde tocar (ex.: "Ajustes (engrenagem no topo) → Aparência → Tema → Claro") em passos numerados quando houver mais de um. Use SÓ o guia abaixo; se o guia não cobrir, diga que essa opção não existe no app (não invente telas nem botões). Não peça para o usuário procurar na internet.

Guia do app:
- O topo do chat tem: ☰ (conversas), o nome do modelo (toque para trocar), modo voz (ondas), + (nova conversa) e a engrenagem (Ajustes).
- A barra de baixo tem: Chat, Notas, Biblioteca e Explorar.
${lista.map((s) => `- ${s.texto}`).join('\n')}

${estadoAtual(nomeModelo)}`;
  return { sis, atalhos: lista.slice(0, 2).map(({ tela, rotulo }) => ({ tela, rotulo })) };
}
