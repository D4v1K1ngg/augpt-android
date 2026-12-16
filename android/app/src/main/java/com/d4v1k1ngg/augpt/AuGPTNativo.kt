package com.d4v1k1ngg.augpt

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Peça nativa do AuGPT Android:
 *  - Termux: manda comandos para o Termux (instalar/iniciar o SearXNG) pelo RUN_COMMAND.
 *  - LiteRT-LM: roda o Gemma 4 com a GPU do aparelho (motor do Google, arquivos .litertlm).
 */
@CapacitorPlugin(
    name = "AuGPTNativo",
    permissions = [Permission(alias = "termux", strings = ["com.termux.permission.RUN_COMMAND"])],
)
class AuGPTNativo : Plugin() {

    /* ------------------------------ Termux ------------------------------ */

    private val termux = "com.termux"
    private val home = "/data/data/com.termux/files/home"
    private val bash = "/data/data/com.termux/files/usr/bin/bash"

    private fun termuxInstalado(): Boolean = try {
        context.packageManager.getPackageInfo(termux, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    private fun temPermissao() = getPermissionState("termux") == PermissionState.GRANTED

    @PluginMethod
    fun termuxEstado(call: PluginCall) {
        call.resolve(JSObject().put("instalado", termuxInstalado()).put("permissao", termuxInstalado() && temPermissao()))
    }

    @PluginMethod
    fun termuxPedirPermissao(call: PluginCall) {
        if (!termuxInstalado()) return call.reject("Instale o Termux primeiro.")
        if (temPermissao()) return call.resolve(JSObject().put("permissao", true))
        requestPermissionForAlias("termux", call, "retornoPermissao")
    }

    @PermissionCallback
    private fun retornoPermissao(call: PluginCall) {
        call.resolve(JSObject().put("permissao", temPermissao()))
    }

    /** Roda um script bash no Termux. segundoPlano=false abre o terminal para o usuário ver o andamento. */
    @PluginMethod
    fun termuxExecutar(call: PluginCall) {
        val script = call.getString("script") ?: return call.reject("script vazio")
        val segundoPlano = call.getBoolean("segundoPlano", true) ?: true
        if (!termuxInstalado()) return call.reject("Termux não está instalado.")
        if (!temPermissao()) return call.reject("Falta a permissão \"Executar comandos no ambiente Termux\".")
        val intent = Intent().apply {
            setClassName(termux, "com.termux.app.RunCommandService")
            action = "com.termux.RUN_COMMAND"
            putExtra("com.termux.RUN_COMMAND_PATH", bash)
            putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("-c", script))
            putExtra("com.termux.RUN_COMMAND_WORKDIR", home)
            putExtra("com.termux.RUN_COMMAND_BACKGROUND", segundoPlano)
            putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0") // abre a sessão nova na frente
        }
        try {
            context.startService(intent)
            call.resolve()
        } catch (e: Exception) {
            // o erro mais comum: allow-external-apps=true ainda não está no termux.properties
            call.reject("O Termux recusou o comando: ${e.message}")
        }
    }

    @PluginMethod
    fun termuxAbrir(call: PluginCall) {
        val i = context.packageManager.getLaunchIntentForPackage(termux) ?: return call.reject("Termux não está instalado.")
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    /** Abre a tela do app nas configurações (para tirar o Termux da otimização de bateria). */
    @PluginMethod
    fun abrirConfiguracoesDoApp(call: PluginCall) {
        val pacote = call.getString("pacote") ?: termux
        val i = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pacote"))
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    /* ------------------------------ LiteRT-LM (Gemma 4) ------------------------------ */

    private val escopo = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var motor: Engine? = null
    private var chaveCarregada: String? = null
    private var backendAtual = ""
    private var geracao: Job? = null

    /** Carrega um .litertlm. Tenta a GPU e cai para a CPU se a GPU não iniciar. */
    @PluginMethod
    fun litertCarregar(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("caminho vazio")
        val querGpu = call.getBoolean("gpu", true) ?: true
        val tokens = call.getInt("contexto", 8192) ?: 8192
        val chave = "$caminho|$querGpu|$tokens"
        escopo.launch {
            if (motor != null && chave == chaveCarregada) {
                call.resolve(JSObject().put("backend", backendAtual))
                return@launch
            }
            liberarMotor()
            val tentativas = if (querGpu) listOf("gpu", "cpu") else listOf("cpu")
            var erro: Throwable? = null
            for (b in tentativas) {
                var e: Engine? = null
                try {
                    e = Engine(
                        EngineConfig(
                            modelPath = caminho,
                            backend = if (b == "gpu") Backend.GPU() else Backend.CPU(),
                            maxNumTokens = tokens,
                            cacheDir = context.cacheDir.path,
                        ),
                    )
                    e.initialize()
                    motor = e
                    chaveCarregada = chave
                    backendAtual = b
                    call.resolve(JSObject().put("backend", b).put("erroGpu", erro?.message))
                    return@launch
                } catch (t: Throwable) {
                    erro = t
                    try { e?.close() } catch (_: Throwable) {}
                }
            }
            call.reject("Não foi possível carregar o modelo: ${erro?.message}")
        }
    }

    /**
     * Gera uma resposta. Manda o texto acumulado no evento "litertToken" ({ id, texto }) e
     * resolve com { texto, parado } no fim.
     */
    @PluginMethod
    fun litertGerar(call: PluginCall) {
        val m = motor ?: return call.reject("Nenhum modelo LiteRT carregado.")
        val id = call.getString("id") ?: ""
        val sistema = call.getString("sistema")?.takeIf { it.isNotBlank() } ?: "Você é um assistente útil."
        val mensagem = call.getString("mensagem") ?: ""
        val temperatura = call.getDouble("temperatura") ?: 0.6
        val maxTokens = call.getInt("maxTokens", 1024) ?: 1024
        val historico = call.getArray("historico")
        val iniciais = mutableListOf<Message>()
        if (historico != null) {
            for (i in 0 until historico.length()) {
                val o = historico.getJSONObject(i)
                val texto = o.optString("content")
                iniciais.add(if (o.optString("role") == "assistant") Message.model(texto) else Message.user(texto))
            }
        }
        geracao?.cancel()
        geracao = escopo.launch {
            val config = ConversationConfig(
                systemInstruction = Contents.of(sistema),
                initialMessages = iniciais,
                samplerConfig = SamplerConfig(topK = 64, topP = 0.95, temperature = temperatura),
                maxOutputToken = maxTokens,
            )
            val conversa = m.createConversation(config)
            val texto = StringBuilder()
            try {
                conversa.sendMessageAsync(mensagem).collect { pedaco ->
                    texto.append(pedaco.toString())
                    notifyListeners("litertToken", JSObject().put("id", id).put("texto", texto.toString()))
                }
                call.resolve(JSObject().put("texto", texto.toString()).put("parado", false))
            } catch (c: CancellationException) {
                call.resolve(JSObject().put("texto", texto.toString()).put("parado", true))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            } finally {
                try { conversa.close() } catch (_: Throwable) {}
            }
        }
    }

    @PluginMethod
    fun litertParar(call: PluginCall) {
        geracao?.cancel()
        call.resolve()
    }

    @PluginMethod
    fun litertLiberar(call: PluginCall) {
        escopo.launch {
            liberarMotor()
            call.resolve()
        }
    }

    private fun liberarMotor() {
        geracao?.cancel()
        try { motor?.close() } catch (_: Throwable) {}
        motor = null
        chaveCarregada = null
        backendAtual = ""
    }

    override fun handleOnDestroy() {
        liberarMotor()
        super.handleOnDestroy()
    }
}
