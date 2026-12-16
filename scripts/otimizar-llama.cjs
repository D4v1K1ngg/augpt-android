'use strict';
/**
 * Roda sozinho depois do `npm install` (postinstall).
 *
 * O plugin llama-cpp-capacitor 0.1.5 compila o llama.cpp no modo "genérico" (-march=armv8-a +
 * LM_GGML_CPU_GENERIC): sem as instruções dotprod/i8mm dos processadores ARM modernos. No S26 Ultra isso
 * deixa a geração várias vezes mais lenta. Este script:
 *   1. liga os kernels ARM do ggml (arch/arm/quants.c, repack.cpp, cpu-feats.cpp) e o -march com dotprod+i8mm;
 *   2. deixa o build.gradle do plugin compatível com o Android Gradle Plugin 9 do Capacitor 9.
 *
 * Para voltar ao build original (se algum celular antigo não abrir o app): AUGPT_LLAMA_GENERICO=1 npm install
 */
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..', 'node_modules', 'llama-cpp-capacitor', 'android');
const cmake = path.join(raiz, 'src', 'main', 'CMakeLists.txt');
const gradle = path.join(raiz, 'build.gradle');

if (!fs.existsSync(cmake)) {
  console.log('[otimizar-llama] plugin não encontrado — nada a fazer');
  process.exit(0);
}

const MARCA = 'augpt-ajustado';
function trocar(arquivo, pares, comentario) {
  let t = fs.readFileSync(arquivo, 'utf8');
  if (t.includes(MARCA)) return false; // já ajustado (o postinstall roda a cada npm install)
  const antes = t;
  for (const [de, para] of pares) {
    if (typeof de === 'string' ? t.includes(de) : de.test(t)) t = t.replace(de, para);
  }
  if (t !== antes) fs.writeFileSync(arquivo, `${comentario} ${MARCA}\n${t}`);
  return t !== antes;
}

/* ---------- 1. kernels ARM ---------- */
const generico = process.env.AUGPT_LLAMA_GENERICO === '1';
const paresCmake = [
  // a .so compilada ia parar dentro de src/main/jniLibs do próprio plugin, e o Gradle a empacotava duas vezes
  ['        LIBRARY_OUTPUT_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/jniLibs/arm64-v8a"\n', ''],
];
if (generico) {
  console.log('[otimizar-llama] AUGPT_LLAMA_GENERICO=1 — mantendo o build genérico do plugin');
} else {
  paresCmake.push(
    [
      '    ${LLAMACPP_LIB_DIR}/ggml-cpu/ops.cpp\n',
      '    ${LLAMACPP_LIB_DIR}/ggml-cpu/ops.cpp\n' +
        '    # AuGPT: kernels otimizados para ARM (dotprod / i8mm)\n' +
        '    ${LLAMACPP_LIB_DIR}/ggml-cpu/arch/arm/quants.c\n' +
        '    ${LLAMACPP_LIB_DIR}/ggml-cpu/arch/arm/repack.cpp\n' +
        '    ${LLAMACPP_LIB_DIR}/ggml-cpu/arch/arm/cpu-feats.cpp\n',
    ],
    ['        -march=armv8-a\n', '        -march=armv8.2-a+dotprod+i8mm+fp16\n'],
    ['        -DLM_GGML_CPU_GENERIC\n', ''],
  );
}
const mudou = trocar(cmake, paresCmake, '#');
console.log(mudou ? `[otimizar-llama] CMakeLists ajustado${generico ? '' : ' para ARM (dotprod+i8mm)'}` : '[otimizar-llama] CMakeLists já estava ajustado');

/* ---------- 1b. sem a .so pré-compilada do plugin ----------
 * O pacote traz uma libllama-cpp-arm64.so pronta em src/main/jniLibs/arm64-v8a. Ela ganhava da compilada
 * pelo CMake (então nenhuma otimização entrava) e depende de libc++_shared.so, que não vai no APK — o app
 * fechava ao abrir com UnsatisfiedLinkError. Apagando, entra só a compilada aqui (com a libc++ estática). */
const preCompilada = path.join(raiz, 'src', 'main', 'jniLibs');
if (fs.existsSync(preCompilada)) {
  fs.rmSync(preCompilada, { recursive: true, force: true });
  console.log('[otimizar-llama] .so pré-compilada do plugin removida');
}

/* ---------- 2. build.gradle compatível com AGP 9 ---------- */
const mudouGradle = trocar(gradle, [
  // o plugin lia project.hasProperty (sempre falso) e caía no SDK 35 fixo
  [/project\.hasProperty\('(compileSdkVersion|minSdkVersion|targetSdkVersion)'\)/g, "rootProject.hasProperty('$1')"],
  // o AGP 9 não aceita mais o proguard-android.txt antigo
  ["getDefaultProguardFile('proguard-android.txt')", "getDefaultProguardFile('proguard-android-optimize.txt')"],
  // ndkVersion pertence ao bloco android {}, não ao cmake {}
  ['            ndkVersion "29.0.13113456"\n', ''],
  ['    namespace "ai.annadata.plugin.capacitor"\n', '    namespace "ai.annadata.plugin.capacitor"\n    ndkVersion "29.0.13113456"\n    packaging { jniLibs { pickFirsts += [\'**/libllama-cpp-arm64.so\'] } }\n'],
  // libc++ estática: a .so não depende de libc++_shared.so
  ['        ndk {\n            abiFilters \'arm64-v8a\'\n        }\n', "        ndk {\n            abiFilters 'arm64-v8a'\n        }\n        externalNativeBuild { cmake { arguments '-DANDROID_STL=c++_static' } }\n"],
  // targetSdkVersion em biblioteca foi removido no AGP 9
  [/\n\s*targetSdkVersion [^\n]+/, ''],
], '//');
console.log(mudouGradle ? '[otimizar-llama] build.gradle do plugin ajustado para o AGP 9' : '[otimizar-llama] build.gradle já estava ajustado');
