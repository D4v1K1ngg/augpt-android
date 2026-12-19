package com.d4v1k1ngg.augpt

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Downloads dos modelos com velocidade, tempo restante, pausar e continuar de onde parou
 * (pedido com Range). Roda num serviço em primeiro plano, então continua com o app fechado.
 * Os downloads ficam salvos: ao reabrir o app aparecem pausados e continuam do mesmo ponto.
 */
object Baixador {
    class Tarefa(
        val id: String,
        val url: String,
        val destino: File,
        val titulo: String,
        val dadosMoveis: Boolean,
    ) {
        @Volatile var estado = "esperando" // esperando | baixando | pausado | ok | falhou
        @Volatile var motivo = ""
        @Volatile var bytes = destino.length()
        @Volatile var total = 0L
        @Volatile var velocidade = 0.0 // bytes/s (média suavizada)
        @Volatile var parar = false
        var linha: Thread? = null
    }

    private val tarefas = ConcurrentHashMap<String, Tarefa>()
    private lateinit var app: Context

    private fun prefs() = app.getSharedPreferences("baixador", Context.MODE_PRIVATE)

    private fun guardar() {
        val o = JSONObject()
        tarefas.values.filter { it.estado != "ok" }.forEach { t ->
            o.put(t.id, JSONObject().put("url", t.url).put("destino", t.destino.absolutePath).put("titulo", t.titulo)
                .put("dadosMoveis", t.dadosMoveis).put("total", t.total))
        }
        prefs().edit().putString("tarefas", o.toString()).apply()
    }

    /** Depois de reabrir o app: os downloads que estavam rodando voltam como pausados. */
    fun iniciar(ctx: Context) {
        if (::app.isInitialized) return
        app = ctx.applicationContext
        val o = try { JSONObject(prefs().getString("tarefas", "{}") ?: "{}") } catch (_: Throwable) { JSONObject() }
        o.keys().forEach { id ->
            val j = o.getJSONObject(id)
            val t = Tarefa(id, j.getString("url"), File(j.getString("destino")), j.optString("titulo"), j.optBoolean("dadosMoveis", true))
            t.total = j.optLong("total")
            t.estado = "pausado"
            t.motivo = "app foi fechado"
            tarefas[id] = t
        }
    }

    fun novo(ctx: Context, url: String, destino: File, titulo: String, dadosMoveis: Boolean): Tarefa {
        iniciar(ctx)
        destino.parentFile?.mkdirs()
        destino.delete()
        val t = Tarefa("b${System.currentTimeMillis()}", url, destino, titulo, dadosMoveis)
        tarefas[t.id] = t
        guardar()
        rodar(t)
        return t
    }

    fun pegar(ctx: Context, id: String): Tarefa? { iniciar(ctx); return tarefas[id] }

    fun pausar(id: String) {
        val t = tarefas[id] ?: return
        t.parar = true
        if (t.linha?.isAlive != true) { t.estado = "pausado"; t.motivo = "pausado por você" }
    }

    fun continuar(ctx: Context, id: String) {
        val t = pegar(ctx, id) ?: return
        if (t.linha?.isAlive == true) return
        rodar(t)
    }

    fun cancelar(id: String) {
        val t = tarefas.remove(id) ?: return
        t.parar = true
        t.linha?.join(1500)
        t.destino.delete()
        guardar()
        atualizarServico()
    }

    fun algumRodando() = tarefas.values.any { it.estado == "baixando" || it.estado == "esperando" }
    fun ativas() = tarefas.values.filter { it.estado == "baixando" || it.estado == "esperando" }

    private fun rodar(t: Tarefa) {
        t.parar = false
        t.estado = "esperando"
        t.motivo = ""
        t.velocidade = 0.0
        val linha = Thread {
            var tentativas = 0
            while (!t.parar) {
                try {
                    if (!t.dadosMoveis && (app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).isActiveNetworkMetered) {
                        t.estado = "esperando"; t.motivo = "esperando Wi-Fi"
                        Thread.sleep(3000); continue
                    }
                    baixar(t)
                    if (t.estado == "ok") break
                } catch (_: InterruptedException) {
                    break
                } catch (e: Throwable) {
                    if (t.parar) break
                    if (e is ErroDefinitivo) { t.estado = "falhou"; t.motivo = e.message ?: "erro"; break }
                    tentativas++
                    if (tentativas > 8) { t.estado = "falhou"; t.motivo = "a conexão caiu várias vezes (${e.message})"; break }
                    t.estado = "esperando"; t.motivo = "conexão caiu, tentando de novo"
                    try { Thread.sleep(minOf(30_000L, 2000L * tentativas)) } catch (_: InterruptedException) { break }
                }
            }
            if (t.parar && t.estado != "ok" && t.estado != "falhou") { t.estado = "pausado"; t.motivo = "pausado por você" }
            t.velocidade = 0.0
            if (t.estado == "ok" || t.estado == "falhou") { tarefas.remove(t.id); tarefasConcluidas[t.id] = t }
            guardar()
            atualizarServico()
        }
        t.linha = linha
        linha.start()
        atualizarServico()
    }

    /** Terminados ficam aqui um tempo para o app ler "ok" ou o motivo da falha. */
    val tarefasConcluidas = ConcurrentHashMap<String, Tarefa>()

    class ErroDefinitivo(msg: String) : Exception(msg)

    private fun baixar(t: Tarefa) {
        val ja = if (t.destino.exists()) t.destino.length() else 0L
        var url = URL(t.url)
        var con: HttpURLConnection
        var saltos = 0
        while (true) {
            con = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 20_000
                readTimeout = 30_000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "AuGPT-Android")
                if (ja > 0) setRequestProperty("Range", "bytes=$ja-")
            }
            val cod = con.responseCode
            if (cod in 300..399 && saltos < 8) {
                val prox = con.getHeaderField("Location") ?: throw ErroDefinitivo("redirecionamento sem destino")
                url = URL(url, prox)
                con.disconnect()
                saltos++
                continue
            }
            if (cod == 416 && ja > 0) {
                // o arquivo já estava completo
                con.disconnect()
                t.bytes = ja; if (t.total <= 0) t.total = ja
                t.estado = "ok"
                return
            }
            if (cod == 401 || cod == 403 || cod == 404) throw ErroDefinitivo("o servidor respondeu HTTP $cod")
            if (cod !in 200..299) throw java.io.IOException("HTTP $cod")
            break
        }
        val parcial = con.responseCode == 206
        val tamanho = con.getHeaderFieldLong("Content-Length", -1L)
        val faixa = con.getHeaderField("Content-Range") // bytes 100-999/1000
        t.total = when {
            parcial && faixa != null -> faixa.substringAfter('/').toLongOrNull() ?: (ja + tamanho)
            tamanho > 0 -> (if (parcial) ja else 0L) + tamanho
            else -> t.total
        }
        guardar()
        var feitos = if (parcial) ja else 0L
        t.bytes = feitos
        t.estado = "baixando"; t.motivo = ""
        val trava = (app.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AuGPT:download")
        trava.acquire(6 * 60 * 60 * 1000L)
        try {
            con.inputStream.use { ins ->
                FileOutputStream(t.destino, parcial).use { out ->
                    val buf = ByteArray(256 * 1024)
                    var marca = System.nanoTime()
                    var naMarca = feitos
                    while (true) {
                        if (t.parar) return
                        val n = ins.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        feitos += n
                        t.bytes = feitos
                        val agora = System.nanoTime()
                        val dt = (agora - marca) / 1e9
                        if (dt >= 0.5) {
                            val v = (feitos - naMarca) / dt
                            t.velocidade = if (t.velocidade <= 0) v else t.velocidade * 0.7 + v * 0.3
                            marca = agora; naMarca = feitos
                        }
                    }
                }
            }
        } finally {
            if (trava.isHeld) trava.release()
            con.disconnect()
        }
        if (t.total > 0 && feitos < t.total) throw java.io.IOException("terminou antes do fim ($feitos de ${t.total})")
        if (t.total <= 0) t.total = feitos
        t.estado = "ok"
    }

    private fun atualizarServico() {
        if (!::app.isInitialized) return
        val i = Intent(app, ServicoDownload::class.java)
        try {
            if (algumRodando()) androidx.core.content.ContextCompat.startForegroundService(app, i)
            else app.startService(i.setAction(ServicoDownload.ACAO_CONFERIR))
        } catch (_: Throwable) { /* app em segundo plano sem permissão para iniciar serviço: segue sem notificação */ }
    }
}

/** Mantém os downloads vivos com o app fechado e mostra o andamento na notificação. */
class ServicoDownload : Service() {
    companion object {
        const val ACAO_CONFERIR = "com.d4v1k1ngg.augpt.DL_CONFERIR"
        const val ACAO_PAUSAR = "com.d4v1k1ngg.augpt.DL_PAUSAR"
        const val CANAL = "downloads_modelos"
        const val ID = 7401
    }

    private val laco = android.os.Handler(android.os.Looper.getMainLooper())
    private var ligado = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Baixador.iniciar(this)
        if (intent?.action == ACAO_PAUSAR) Baixador.ativas().forEach { Baixador.pausar(it.id) }
        if (!Baixador.algumRodando()) {
            if (ligado) ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        if (Build.VERSION.SDK_INT >= 26) {
            val nm = getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CANAL) == null) nm.createNotificationChannel(NotificationChannel(CANAL, "Downloads de modelos", NotificationManager.IMPORTANCE_LOW))
        }
        ServiceCompat.startForeground(this, ID, notificacao(), if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0)
        if (!ligado) { ligado = true; atualizar() }
        return START_NOT_STICKY
    }

    private fun notificacao(): android.app.Notification {
        val t = Baixador.ativas().firstOrNull()
        val pausar = PendingIntent.getService(this, 3, Intent(this, ServicoDownload::class.java).setAction(ACAO_PAUSAR), PendingIntent.FLAG_IMMUTABLE)
        val abrir = PendingIntent.getActivity(this, 4, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(abrir)
            .addAction(0, "Pausar", pausar)
        if (t == null) return b.setContentTitle("AuGPT · downloads").build()
        val pct = if (t.total > 0) (t.bytes * 100 / t.total).toInt() else 0
        val vel = if (t.velocidade > 0) " · %.1f MB/s".format(t.velocidade / 1e6) else ""
        return b.setContentTitle("AuGPT · ${t.titulo}")
            .setContentText(if (t.estado == "baixando") "$pct% · ${t.bytes / 1_000_000} de ${t.total / 1_000_000} MB$vel" else t.motivo.ifBlank { "Começando…" })
            .setProgress(100, pct, t.total <= 0)
            .build()
    }

    private fun atualizar() {
        laco.postDelayed({
            if (!Baixador.algumRodando()) {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                ligado = false
                stopSelf()
                return@postDelayed
            }
            getSystemService(NotificationManager::class.java).notify(ID, notificacao())
            atualizar()
        }, 1000)
    }

    override fun onDestroy() {
        laco.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
