package com.d4v1k1ngg.augpt

import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.PermissionState
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Liga o modo voz ao Jarvis do PC na rede de casa. Aqui só passam bytes já cifrados (src/jarvis.js); o plugin só
 * fala com endereços da rede local.
 */
@CapacitorPlugin(name = "AuGPTJarvis", permissions = [Permission(alias = "rede", strings = ["android.permission.ACCESS_LOCAL_NETWORK"])])
class AuGPTJarvis : Plugin() {
    private val abertos = ConcurrentHashMap<String, HttpURLConnection>()
    private val parados: MutableSet<String> = ConcurrentHashMap.newKeySet()

    override fun load() = JarvisAvisos.retomar(context)

    /** Liga os avisos com o PC do código: { ip, porta, nome, chave }. */
    @PluginMethod
    fun avisosLigar(call: PluginCall) {
        val chave = call.getString("chave") ?: return call.reject("sem código")
        val par = JSONObject().put("ip", call.getString("ip")).put("porta", call.getInt("porta")).put("nome", call.getString("nome") ?: "").put("chave", chave)
        try { JarvisAvisos.ligar(context, par); call.resolve() } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
    }

    @PluginMethod
    fun avisosDesligar(call: PluginCall) { JarvisAvisos.desligar(context); call.resolve() }

    @PluginMethod
    fun avisosEstado(call: PluginCall) = call.resolve(JSObject().put("ligado", JarvisAvisos.par(context) != null))

    /** Lê o QR com o leitor do Google Play Services (não precisa da permissão da câmera). */
    @PluginMethod
    fun lerCodigo(call: PluginCall) {
        val opc = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).enableAutoZoom().build()
        GmsBarcodeScanning.getClient(activity, opc).startScan()
            .addOnSuccessListener { call.resolve(JSObject().put("texto", it.rawValue ?: "")) }
            .addOnCanceledListener { call.resolve(JSObject().put("texto", "")) }
            .addOnFailureListener { call.reject("O leitor de QR não abriu. Cole o código no lugar.") }
    }

    /** Só o Android 17 ou mais novo pergunta; nos anteriores a rede local é livre. */
    private fun podeRede() = android.os.Build.VERSION.SDK_INT < 37 || getPermissionState("rede") == PermissionState.GRANTED

    @PluginMethod
    fun permitirRede(call: PluginCall) {
        if (podeRede()) call.resolve(JSObject().put("ok", true)) else requestPermissionForAlias("rede", call, "redeRespondida")
    }

    @PermissionCallback
    private fun redeRespondida(call: PluginCall) = call.resolve(JSObject().put("ok", podeRede()))

    /** POST cifrado; a resposta chega em eventos "dados" e o status no fim (0 = o PC não atendeu). */
    @PluginMethod
    fun pedir(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("sem id")
        val hosts = call.getArray("hosts")?.toList<String>() ?: return call.reject("sem endereço")
        val porta = call.getInt("porta") ?: return call.reject("sem porta")
        val corpo = Base64.decode(call.getString("corpo") ?: "", Base64.DEFAULT)
        Thread({
            var status = 0
            for (host in hosts) {
                if (parados.contains(id)) break
                var con: HttpURLConnection? = null
                try {
                    val ip = InetAddress.getAllByName(host).firstOrNull { it is Inet4Address && it.isSiteLocalAddress } ?: continue
                    if (parados.contains(id)) break
                    con = URL("http", ip.hostAddress, porta, "/jarvis").openConnection() as HttpURLConnection
                    abertos[id] = con
                    con.connectTimeout = 2500
                    con.readTimeout = 30000 // o PC dá sinal de vida a cada 8 s
                    con.instanceFollowRedirects = false
                    con.requestMethod = "POST"
                    con.doOutput = true
                    con.setFixedLengthStreamingMode(corpo.size)
                    con.outputStream.use { it.write(corpo) }
                    status = con.responseCode
                    if (status == 200) con.inputStream.use { entrada ->
                        val buf = ByteArray(32768)
                        while (!parados.contains(id)) {
                            val n = entrada.read(buf)
                            if (n < 0) break
                            notifyListeners("dados", JSObject().put("id", id).put("b64", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)))
                        }
                    }
                } catch (_: Throwable) {
                    // sem resposta, ou a ligação caiu: o status conta até onde chegou
                } finally {
                    abertos.remove(id)
                    con?.disconnect()
                }
                if (status != 0) break
            }
            parados.remove(id)
            call.resolve(JSObject().put("status", status))
        }, "augpt-jarvis").start()
    }

    @PluginMethod
    fun parar(call: PluginCall) {
        call.getString("id")?.let { id ->
            parados.add(id)
            abertos[id]?.let { con -> Thread { con.disconnect() }.start() }
        }
        call.resolve()
    }
}
