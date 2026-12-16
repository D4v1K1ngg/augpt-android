# AuGPT Android

Versão enxuta do AuGPT para celular. Ela tem só quatro coisas: **pesquisa na web**, **voz (ditado)**, **áudio (leitura das respostas)** e **o modelo principal rodando no próprio aparelho** (llama.cpp, sem PC e sem servidor).

- **Modelo local, com dois motores:**
  - **Gemma 4 E4B / E2B na GPU** pelo LiteRT-LM, o motor do Google. É o recomendado: lê as fontes da pesquisa várias vezes mais rápido. Se a GPU não iniciar, o app usa o processador.
  - **llama.cpp no processador**, para Qwen3 4B/8B, Gemma 3n, LFM2 ou qualquer `.gguf` colado por URL. Também aceita qualquer `.litertlm` por URL.
- **Pesquisa:** o app entende o pedido, busca no SearXNG (se estiver ligado) ou no DuckDuckGo (com o Bing de reserva), lê de 3 a 8 páginas (no máximo uma por site) e escreve a resposta com citações `[1]`. No Reddit, ele lê o tópico e os comentários mais votados pela API `.json`.
- **Voz:** o microfone usa o reconhecedor de voz do Android em pt-BR. Por padrão, a pergunta é enviada assim que você para de falar, e a resposta é lida em voz alta quando a pergunta foi falada (dá para mudar nos Ajustes).
- **Cockpit:** mostra cada etapa enquanto o agente trabalha (entendendo → buscando → lendo → escrevendo).

## Gerar o APK

### Pelo GitHub (dá para fazer tudo pelo celular)
1. Crie um repositório (por exemplo `augpt-android`) e suba esta pasta inteira, **sem** `node_modules`.
2. O GitHub Actions roda o workflow **Gerar APK** sozinho a cada push. Também dá para rodar à mão em *Actions → Gerar APK → Run workflow*.
3. A primeira compilação leva uns 15–25 min, porque o llama.cpp é compilado. Quando terminar, abra a execução e baixe **AuGPT-apk** em *Artifacts*.
4. Descompacte o arquivo e instale o `app-debug.apk`. O Android vai pedir para permitir a instalação de fontes desconhecidas.

### Pelo Android Studio (no PC)
Você precisa do Node 24 ou mais novo, do JDK 21 e do Android Studio com o **NDK 29.0.13113456** e o **CMake 3.22.1** (instale em *SDK Manager → SDK Tools*).
```
npm install          # o postinstall já otimiza o llama.cpp para ARM
npm run sync         # gera www/app.js e copia para o projeto Android
npx cap open android # abre no Android Studio → Run no S26 Ultra
```

## Primeiro uso
1. Abra o app, toque em **Escolher modelo** e depois em **Baixar** no Qwen3 4B. Use Wi-Fi e deixe o app aberto até o download acabar.
2. Quando o download termina, o modelo carrega sozinho. A bolinha verde no topo indica que está pronto.
3. Pergunte digitando ou pelo microfone. A pílula **Pesquisa** troca entre automática, sempre e desligada.

## SearXNG (opcional)
Ligue em *Ajustes → Pesquisa → SearXNG*:
- **Termux:** o AuGPT instala, configura e inicia o SearXNG no próprio celular, ouvindo só em `127.0.0.1:8888`. Você faz quatro coisas uma única vez, todas guiadas pelo app: instalar o Termux pelo F-Droid, colar um comando de liberação no Termux, dar a permissão ao AuGPT e tirar o Termux da economia de bateria. Depois disso, o app inicia o servidor sozinho toda vez que é aberto.
  - Desde 03/09/2026 o SearXNG depende do `curl_cffi`, que no Android só tem versão beta. Se ele não instalar, o script volta sozinho para o último commit do SearXNG que usava `httpx`. Os dois caminhos foram testados num Linux comum; no Termux de verdade, ainda não.
- **Servidor:** use o endereço de um SearXNG em outro aparelho, como o seu PC (`http://IP:8888`). Esse SearXNG precisa ter `bind_address: 0.0.0.0` e o formato `json` ligado. Fora de casa, use o endereço do Tailscale.

Se o SearXNG falhar, a busca cai no DuckDuckGo e no Bing e só tenta o SearXNG de novo depois de 2 minutos.

## Limitações (leia antes)
- **O Qwen 3.5 ainda não roda.** O `llama-cpp-capacitor` 0.1.5 traz um llama.cpp anterior à arquitetura do Qwen 3.5, e o Gemma 4 só roda aqui porque usa o LiteRT-LM.
- **O llama.cpp roda só no processador.** Para compensar, o `scripts/otimizar-llama.cjs` liga os kernels ARM com dotprod e i8mm, que vêm desligados no plugin. Num celular sem essas instruções, rode `AUGPT_LLAMA_GENERICO=1 npm install`. A GPU fica só para o Gemma 4, pelo LiteRT-LM.
- **O LiteRT-LM entra como `latest.release`** em `android/app/build.gradle`. Se uma versão nova mudar a API e quebrar a compilação, fixe a última versão que funcionou.
- **O download precisa do app aberto.** Se ele for interrompido, toque em Baixar de novo. O arquivo parcial é descartado e nunca fica parecendo um modelo pronto.
- **Pesquisa sem SearXNG:** sem o SearXNG, a busca depende do DuckDuckGo e do Bing. Se os dois bloquearem por excesso de buscas, o app avisa e responde só com o que o modelo sabe.
- **Ainda não foi testado num aparelho de verdade.** A interface e a pesquisa foram testadas no navegador, e o llama.cpp com as otimizações ARM foi compilado para arm64. A compilação do APK e o desempenho no S26 Ultra ainda precisam ser conferidos.

## Estrutura
```
src/main.js       interface (conversa, cockpit, ajustes, download)
src/agente.js     entender → buscar → ler → escrever
src/pesquisa.js   DuckDuckGo/Bing, leitura de páginas e do Reddit, diversidade de sites
src/motor.js      download, carregamento e geração (llama.cpp ou LiteRT-LM)
src/searxng.js    instalação e início do SearXNG pelo Termux
src/nativo.js     ponte para o plugin nativo do app
src/voz.js        ditado e leitura em voz alta
src/modelos.js    catálogo de modelos
www/              index.html + estilo.css (+ app.js gerado pelo esbuild)
android/          projeto Android (Capacitor 9) já ajustado: microfone, ícone, tema escuro e
                  AuGPTNativo.kt (plugin próprio: comandos no Termux + Gemma 4 no LiteRT-LM)
scripts/otimizar-llama.cjs   kernels ARM + compatibilidade do plugin com o AGP 9
```
