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

/* ---------- 3. geração no Android ----------
 * O lado Android do plugin 0.1.5 está incompleto. Correções:
 *  - fim de resposta: só parava no token 2; agora usa llama_vocab_is_eog + textos de parada do formato;
 *  - texto: "byte: \xNN" no lugar de acentos partidos e NewStringUTF (fecha o app com emoji em APK debug);
 *  - streaming: não existia no Android; agora manda cada pedaço pelo evento @LlamaCpp_onToken;
 *  - a geração rodava na thread dos plugins e travava todo o resto (inclusive o botão de parar). */
const jni = path.join(raiz, 'src', 'main', 'jni.cpp');
const javaImpl = path.join(raiz, 'src', 'main', 'java', 'ai', 'annadata', 'plugin', 'capacitor', 'LlamaCpp.java');
const javaPlugin = path.join(raiz, 'src', 'main', 'java', 'ai', 'annadata', 'plugin', 'capacitor', 'LlamaCppPlugin.java');

const okJni = trocar(jni, [
  [
    'jstring string_to_jstring(JNIEnv* env, const std::string& str) {\n    return env->NewStringUTF(str.c_str());\n}',
    `jstring string_to_jstring(JNIEnv* env, const std::string& str) {
    // AuGPT: UTF-8 de verdade (NewStringUTF só aceita "modified UTF-8" e derruba o app com emoji)
    jbyteArray bytes = env->NewByteArray((jsize) str.size());
    env->SetByteArrayRegion(bytes, 0, (jsize) str.size(), (const jbyte*) str.data());
    jclass strClass = env->FindClass("java/lang/String");
    jmethodID ctor = env->GetMethodID(strClass, "<init>", "([BLjava/lang/String;)V");
    jstring cs = env->NewStringUTF("UTF-8");
    jstring out = (jstring) env->NewObject(strClass, ctor, bytes, cs);
    env->DeleteLocalRef(bytes);
    env->DeleteLocalRef(cs);
    env->DeleteLocalRef(strClass);
    return out;
}

// AuGPT: tamanho do maior prefixo com caracteres UTF-8 completos
static size_t augpt_utf8_completo(const std::string& s) {
    size_t i = s.size();
    size_t volta = 0;
    while (i > 0 && volta < 4) {
        unsigned char c = (unsigned char) s[i - 1];
        if ((c & 0xC0) == 0x80) { i--; volta++; continue; }
        size_t precisa = (c & 0x80) == 0 ? 1 : (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : (c & 0xF8) == 0xF0 ? 4 : 1;
        return (volta + 1 >= precisa) ? s.size() : i - 1;
    }
    return s.size();
}

// AuGPT: manda um pedaço de texto para o Java (LlamaCpp.onNativeToken)
static void augpt_emitir(JNIEnv* env, jobject thiz, const std::string& pedaco) {
    if (pedaco.empty()) return;
    jclass c = env->GetObjectClass(thiz);
    jmethodID m = env->GetMethodID(c, "onNativeToken", "(Ljava/lang/String;)V");
    if (m == nullptr) { env->ExceptionClear(); env->DeleteLocalRef(c); return; }
    jstring js = string_to_jstring(env, pedaco);
    env->CallVoidMethod(thiz, m, js);
    if (env->ExceptionCheck()) env->ExceptionClear();
    env->DeleteLocalRef(js);
    env->DeleteLocalRef(c);
}`,
  ],
  [
    `                    // Check for end-of-sequence (simplified check)
                    if (token_output.tok == 2) { // Most models use 2 as EOS token`,
    `                    // AuGPT: fim de geração de verdade (cada modelo tem o seu token de fim)
                    if (llama_vocab_is_eog(llama_model_get_vocab(ctx->model), token_output.tok)) {`,
  ],
  [
    `                    std::string token_text = capllama::tokens_to_output_formatted_string(ctx->ctx, token_output.tok);
                    generated_text += token_text;`,
    `                    std::string token_text = common_token_to_piece(ctx->ctx, token_output.tok);
                    generated_text += token_text;
                    // AuGPT: textos de parada dos formatos de conversa
                    {
                        static const char* paradas[] = {"<|im_end|>", "<end_of_turn>", "<|endoftext|>", "<|im_start|>", "<start_of_turn>"};
                        bool parou = false;
                        for (const char* p : paradas) {
                            size_t pos = generated_text.find(p);
                            if (pos != std::string::npos) { generated_text.erase(pos); parou = true; }
                        }
                        // streaming: só manda caracteres completos
                        size_t pronto = augpt_utf8_completo(generated_text);
                        if (pronto > augpt_emitido) {
                            augpt_emitir(env, thiz, generated_text.substr(augpt_emitido, pronto - augpt_emitido));
                            augpt_emitido = pronto;
                        }
                        if (parou) { tokens_generated++; break; }
                    }`,
  ],
  [
    `        std::string generated_text;
        int tokens_generated = 0;`,
    `        std::string generated_text;
        int tokens_generated = 0;
        size_t augpt_emitido = 0;`,
  ],
], '//');
console.log(okJni ? '[otimizar-llama] jni.cpp: fim de geração, UTF-8 e streaming corrigidos' : '[otimizar-llama] jni.cpp já estava ajustado');

const okImpl = trocar(javaImpl, [
  [
    '    // MARK: - Core initialization and management',
    `    // AuGPT: streaming — o JNI chama isto a cada pedaço de texto gerado
    public interface OuvinteToken { void aoToken(String texto); }
    public static volatile OuvinteToken ouvinteToken;
    public void onNativeToken(String texto) {
        OuvinteToken o = ouvinteToken;
        if (o != null) o.aoToken(texto);
    }

    // MARK: - Core initialization and management`,
  ],
], '//');
console.log(okImpl ? '[otimizar-llama] LlamaCpp.java: ponte de streaming adicionada' : '[otimizar-llama] LlamaCpp.java já estava ajustado');

const okPlugin = trocar(javaPlugin, [
  [
    `        implementation.completion(contextId, params, result -> {
            if (result.isSuccess()) {
                Map<String, Object> data = result.getData();
                JSObject jsResult = convertMapToJSObject(data);
                call.resolve(jsResult);
            } else {
                call.reject(result.getError().getMessage());
            }
        });`,
    `        // AuGPT: gera numa thread própria (antes travava todos os plugins, até o botão de parar)
        // e repassa cada pedaço para o JS no mesmo evento que o lado web do plugin já escuta
        final int idDoContexto = contextId;
        LlamaCpp.ouvinteToken = texto -> {
            JSObject tokenResult = new JSObject();
            tokenResult.put("token", texto);
            JSObject evento = new JSObject();
            evento.put("contextId", idDoContexto);
            evento.put("tokenResult", tokenResult);
            notifyListeners("@LlamaCpp_onToken", evento);
        };
        new Thread(() -> implementation.completion(idDoContexto, params, result -> {
            LlamaCpp.ouvinteToken = null;
            if (result.isSuccess()) {
                Map<String, Object> data = result.getData();
                JSObject jsResult = convertMapToJSObject(data);
                call.resolve(jsResult);
            } else {
                call.reject(result.getError().getMessage());
            }
        }), "augpt-llama").start();`,
  ],
], '//');
console.log(okPlugin ? '[otimizar-llama] LlamaCppPlugin.java: geração em thread própria + streaming' : '[otimizar-llama] LlamaCppPlugin.java já estava ajustado');
