package com.d4v1k1ngg.augpt

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.EOFException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URL
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Avisos do Jarvis do PC como notificação. Enquanto o celular está no Wi-Fi de casa, uma ligação cifrada fica aberta
 * (o mesmo protocolo de src/jarvis.js; o outro lado é jarvis/src/celular.js). Os lembretes marcados são guardados
 * aqui e tocam pelo alarme do Android: funcionam com o PC desligado e fora de casa.
 */
object JarvisAvisos {
    const val TAG = "AuGPT-jarvis"
    const val CANAL_LIGACAO = "jarvis-ligacao"
    private const val CANAL_WHATSAPP = "jarvis-whatsapp"
    private const val CANAL_AVISOS = "jarvis-avisos"
    private val sorte = SecureRandom()

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("jarvis", Context.MODE_PRIVATE)

    /** { ip, porta, nome, chave } do QR, ou null se os avisos estão desligados. */
    fun par(ctx: Context): JSONObject? = prefs(ctx).getString("par", null)?.let { try { JSONObject(it) } catch (_: Throwable) { null } }

    fun ligar(ctx: Context, par: JSONObject) {
        prefs(ctx).edit().putString("par", par.toString()).putLong("desde", 0).commit()
        ServicoJarvis.ligar(ctx, true)
    }

    fun desligar(ctx: Context) {
        prefs(ctx).edit().clear().commit()
        ctx.stopService(Intent(ctx, ServicoJarvis::class.java))
        Lembretes.receberDoJarvis(ctx, JSONArray())
    }

    /** O celular ligou ou o app abriu. */
    fun retomar(ctx: Context) {
        if (par(ctx) == null) return
        try { ServicoJarvis.ligar(ctx, false) } catch (t: Throwable) { Log.w(TAG, "os avisos não voltaram", t) }
    }

    fun criarCanais(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CANAL_LIGACAO, "Jarvis: ligação com o PC", NotificationManager.IMPORTANCE_MIN).apply {
            description = "Notificação fixa enquanto espera os avisos (exigência do Android). Pode desligar."
            setShowBadge(false)
        })
        nm.createNotificationChannel(NotificationChannel(CANAL_WHATSAPP, "Jarvis: WhatsApp", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Quando o Jarvis avisa que chegou mensagem"
        })
        nm.createNotificationChannel(NotificationChannel(CANAL_AVISOS, "Jarvis: avisos", NotificationManager.IMPORTANCE_HIGH))
    }

    /** Tocar num aviso abre a conversa por voz, onde o Jarvis responde. */
    fun abrirConversa(ctx: Context): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java).putExtra("augptAbrir", "voz").putExtra("augptTexto", "jarvis")
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(ctx, 8, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun avisar(ctx: Context, o: JSONObject) {
        val texto = o.optString("texto")
        val n = NotificationCompat.Builder(ctx, if (o.optString("canal") == "whatsapp") CANAL_WHATSAPP else CANAL_AVISOS)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(o.optString("titulo").ifBlank { "Jarvis" })
            .setContentText(texto)
            .setStyle(NotificationCompat.BigTextStyle().bigText(texto))
            .setContentIntent(abrirConversa(ctx))
            .setAutoCancel(true)
            .build()
        val id = 1_000_000 + (o.optLong("em") % 1_000_000).toInt() // cada aviso é uma notificação
        try { NotificationManagerCompat.from(ctx).notify(id, n) } catch (_: SecurityException) {}
    }

    /** Tocou em "Feito": o PC para de repetir. Sem resposta do PC, não faz falta. */
    fun feito(ctx: Context, id: String) {
        val par = par(ctx) ?: return
        Thread({ pedir(par, JSONObject().put("tipo", "feito").put("texto", id.removePrefix(Lembretes.DO_JARVIS)), 10_000) {} }, "augpt-jarvis-feito").start()
    }

    /** Fica na linha até a ligação cair. Devolve o status (0 = o PC não atendeu). */
    fun ouvir(ctx: Context, par: JSONObject, aoAbrir: (HttpURLConnection) -> Unit, aoMudar: (String) -> Unit): Int {
        val trava = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AuGPT:jarvis").apply { setReferenceCounted(false) }
        val pedido = JSONObject().put("tipo", "avisos").put("desde", prefs(ctx).getLong("desde", 0))
        // o PC dá sinal de vida a cada 3 min
        return pedir(par, pedido, 7 * 60_000, aoAbrir) { o ->
            trava.acquire(10_000L) // o celular pode estar dormindo: dá tempo de mostrar
            when (o.optString("tipo")) {
                "lembretes" -> { aoMudar("Ligado ao PC"); Lembretes.receberDoJarvis(ctx, o.getJSONArray("itens")) }
                "aviso" -> avisar(ctx, o)
                "erro" -> aoMudar(o.optString("texto"))
            }
            val em = o.optLong("em")
            // se ele desligou os avisos no meio, não grava de novo
            if (par(ctx) != null && em > prefs(ctx).getLong("desde", 0)) prefs(ctx).edit().putLong("desde", em).apply()
        }
    }

    /* ------------------------------ protocolo ------------------------------ */

    private fun cifra(modo: Int, par: JSONObject, iv: ByteArray, aad: String): Cipher {
        val chave = MessageDigest.getInstance("SHA-256").digest("jarvis-celular:${par.getString("chave")}".toByteArray())
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(modo, SecretKeySpec(chave, "AES"), GCMParameterSpec(128, iv))
            updateAAD(aad.toByteArray())
        }
    }

    private fun pedir(par: JSONObject, pedido: JSONObject, esperaMs: Int, aoAbrir: (HttpURLConnection) -> Unit = {}, aoReceber: (JSONObject) -> Unit): Int {
        val nome = par.optString("nome")
        for (host in listOfNotNull(par.getString("ip"), if (nome.isNotBlank()) "$nome.local" else null)) {
            var con: HttpURLConnection? = null
            var status = 0
            try {
                val ip = InetAddress.getAllByName(host).firstOrNull { it is Inet4Address && it.isSiteLocalAddress } ?: continue
                // número novo a cada tentativa: o PC recusa o repetido
                val n = ByteArray(16).also { sorte.nextBytes(it) }.joinToString("") { "%02x".format(it) }
                val iv = ByteArray(12).also { sorte.nextBytes(it) }
                val claro = JSONObject(pedido.toString()).put("q", System.currentTimeMillis()).put("n", n).toString().toByteArray()
                val corpo = iv + cifra(Cipher.ENCRYPT_MODE, par, iv, "pedido").doFinal(claro)
                con = URL("http", ip.hostAddress, par.getInt("porta"), "/jarvis").openConnection() as HttpURLConnection
                aoAbrir(con)
                con.connectTimeout = 2500
                con.readTimeout = esperaMs
                con.instanceFollowRedirects = false
                con.requestMethod = "POST"
                con.doOutput = true
                con.setFixedLengthStreamingMode(corpo.size)
                con.outputStream.use { it.write(corpo) }
                status = con.responseCode
                if (status == 200) DataInputStream(con.inputStream).use { entrada ->
                    var posicao = 0
                    while (true) {
                        val tamanho = entrada.readInt()
                        if (tamanho !in 29..1_000_000) break
                        val p = ByteArray(tamanho).also { entrada.readFully(it) }
                        val c = cifra(Cipher.DECRYPT_MODE, par, p.copyOf(12), "$n:${posicao++}").doFinal(p, 12, p.size - 12)
                        if (c[0].toInt() == 0) aoReceber(JSONObject(String(c, 1, c.size - 1, Charsets.UTF_8)))
                    }
                }
            } catch (_: EOFException) {
                // o PC encerrou
            } catch (e: GeneralSecurityException) {
                Log.w(TAG, "parte adulterada", e)
            } catch (_: Throwable) {
                // não atendeu, ou a ligação caiu: o status conta até onde chegou
            } finally {
                con?.disconnect()
            }
            if (status != 0) return status
        }
        return 0
    }
}

class ServicoJarvis : Service() {
    @Volatile private var rodando = false
    @Volatile private var wifi = false
    @Volatile private var aberta: HttpURLConnection? = null
    private val acordar = Semaphore(0)
    private var texto = "Procurando o PC"

    private val redes = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { wifi = true; acordar.release() }
        override fun onLost(network: Network) { wifi = false; largar() }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        JarvisAvisos.criarCanais(this)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, notificacao(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
            else startForeground(ID, notificacao())
        } catch (t: Throwable) {
            Log.w(JarvisAvisos.TAG, "não iniciou os avisos", t); stopSelf(); return START_NOT_STICKY
        }
        if (!rodando) iniciar()
        else if (intent?.getBooleanExtra("novo", false) == true) largar() // leu outro código: liga de novo com ele
        acordar.release()
        return START_STICKY
    }

    private fun iniciar() {
        rodando = true
        val pedido = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
        getSystemService(ConnectivityManager::class.java).registerNetworkCallback(pedido, redes)
        Thread({
            var falhas = 0
            while (rodando) {
                val par = JarvisAvisos.par(this) ?: break
                acordar.drainPermits()
                if (!wifi) { mostrar("Esperando o Wi-Fi de casa"); falhas = 0; esperar(null); continue }
                val status = JarvisAvisos.ouvir(this, par, { aberta = it }) { falhas = 0; mostrar(it) }
                aberta = null
                if (!rodando) break
                if (status == 403) mostrar("O código do Jarvis mudou. Leia o novo nos ajustes.")
                else if (falhas > 0 || status == 0) mostrar("O PC não está atendendo")
                falhas++
                // PC desligado o dia todo: no máximo uma tentativa a cada 5 min
                esperar(minOf(300L, 5L shl minOf(falhas, 6)))
            }
            stopSelf()
        }, "augpt-jarvis-avisos").start()
    }

    private fun esperar(segundos: Long?) {
        try { if (segundos == null) acordar.acquire() else acordar.tryAcquire(segundos, TimeUnit.SECONDS) } catch (_: InterruptedException) {}
    }

    private fun largar() { val c = aberta ?: return; Thread { c.disconnect() }.start() }

    private fun mostrar(t: String) {
        if (t == texto || !rodando) return
        texto = t
        try { NotificationManagerCompat.from(this).notify(ID, notificacao()) } catch (_: SecurityException) {}
    }

    private fun notificacao(): Notification = NotificationCompat.Builder(this, JarvisAvisos.CANAL_LIGACAO)
        .setSmallIcon(R.drawable.ic_notificacao)
        .setContentTitle("Avisos do Jarvis")
        .setContentText(texto)
        .setOngoing(true)
        .setSilent(true)
        .setContentIntent(AuGPTSistema.abrirApp(this))
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .build()

    override fun onDestroy() {
        if (rodando) try { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(redes) } catch (_: Throwable) {}
        rodando = false
        largar()
        acordar.release()
        super.onDestroy()
    }

    companion object {
        const val ID = 8
        fun ligar(ctx: Context, novo: Boolean) = ContextCompat.startForegroundService(ctx, Intent(ctx, ServicoJarvis::class.java).putExtra("novo", novo))
    }
}
