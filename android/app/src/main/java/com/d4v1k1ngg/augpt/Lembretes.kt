package com.d4v1k1ngg.augpt

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CalendarContract
import android.content.ContentUris
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/**
 * Lembretes do AuGPT (notas com horário) e o "Resumo do dia".
 *
 * O JavaScript é dono das notas; aqui fica só o necessário para tocar na hora certa, mesmo com o app fechado
 * ou depois de reiniciar o celular: { id, titulo, texto, quando (ms), repetir, tipo }.
 * repetir: nao | diario | semanal | mensal | anual. tipo: lembrete | resumo.
 * Ações da notificação: Feito (marca e o app sincroniza ao abrir) e Adiar 10 min.
 */
object Lembretes {
    const val CANAL = "lembretes"
    const val CANAL_RESUMO = "resumo-dia"
    const val ACAO_TOCAR = "com.d4v1k1ngg.augpt.LEMBRETE"
    const val ACAO_FEITO = "com.d4v1k1ngg.augpt.LEMBRETE_FEITO"
    const val ACAO_ADIAR = "com.d4v1k1ngg.augpt.LEMBRETE_ADIAR"
    private const val PREFS = "lembretes"
    const val DO_JARVIS = "jarvis-" // começo do id dos que vieram do Jarvis do PC

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun lista(ctx: Context): MutableList<JSONObject> {
        val a = try { JSONArray(prefs(ctx).getString("itens", "[]")) } catch (_: Throwable) { JSONArray() }
        return MutableList(a.length()) { a.getJSONObject(it) }
    }

    private fun gravar(ctx: Context, itens: List<JSONObject>) {
        prefs(ctx).edit().putString("itens", JSONArray(itens).toString()).apply()
    }

    @Synchronized fun salvar(ctx: Context, item: JSONObject) {
        val itens = lista(ctx).filter { it.optString("id") != item.optString("id") }.toMutableList()
        // se o horário já passou e repete, pula para a próxima vez
        var quando = item.optLong("quando")
        val repetir = item.optString("repetir", "nao")
        // mensal: guarda o dia escolhido (dia 31 toca no último dia dos meses curtos e volta para 31 depois)
        if (repetir == "mensal" && !item.has("dia")) item.put("dia", Calendar.getInstance().apply { timeInMillis = quando }.get(Calendar.DAY_OF_MONTH))
        val dia = item.optInt("dia", 0)
        while (repetir != "nao" && quando < System.currentTimeMillis() - 60_000) quando = proxima(quando, repetir, dia)
        item.put("quando", quando)
        itens.add(item)
        gravar(ctx, itens)
        agendar(ctx, item)
        WidgetAuGPT.atualizar(ctx)
    }

    @Synchronized fun remover(ctx: Context, id: String) {
        gravar(ctx, lista(ctx).filter { it.optString("id") != id })
        alarmes(ctx).cancel(pendente(ctx, id))
        NotificationManagerCompat.from(ctx).cancel(id.hashCode())
        WidgetAuGPT.atualizar(ctx)
    }

    fun item(ctx: Context, id: String) = lista(ctx).firstOrNull { it.optString("id") == id }

    /** Ids marcados como "Feito" pela notificação desde a última vez que o app perguntou (e limpa). */
    @Synchronized fun tirarFeitos(ctx: Context): JSONArray {
        val s = prefs(ctx).getString("feitos", "[]") ?: "[]"
        prefs(ctx).edit().putString("feitos", "[]").apply()
        return try { JSONArray(s) } catch (_: Throwable) { JSONArray() }
    }

    private fun anotarFeito(ctx: Context, id: String) {
        val a = try { JSONArray(prefs(ctx).getString("feitos", "[]")) } catch (_: Throwable) { JSONArray() }
        a.put(JSONObject().put("id", id).put("em", System.currentTimeMillis()))
        prefs(ctx).edit().putString("feitos", a.toString()).apply()
    }

    /**
     * Os lembretes marcados no Jarvis do PC: a lista inteira, toda vez que muda. O id leva a hora, então o que já
     * estava aqui não muda. O que sumiu antes da hora foi cancelado no PC; o que já tocou fica até "Feito", ou um dia.
     */
    @Synchronized fun receberDoJarvis(ctx: Context, itens: JSONArray) {
        val agora = System.currentTimeMillis()
        val novos = (0 until itens.length()).map { itens.getJSONObject(it) }.associateBy { DO_JARVIS + it.getString("id") }
        val antes = prefs(ctx).getStringSet("jarvis", emptySet())!!.toSet()
        for (x in lista(ctx)) {
            val id = x.optString("id")
            val quando = x.optLong("quando")
            if ((id in antes && id !in novos && quando > agora) || (id.startsWith(DO_JARVIS) && quando < agora - 24 * 3600_000L)) remover(ctx, id)
        }
        for ((id, x) in novos) if (id !in antes) {
            salvar(ctx, JSONObject().put("id", id).put("titulo", x.optString("titulo")).put("texto", x.optString("texto"))
                .put("quando", x.getLong("quando")).put("repetir", "nao").put("tipo", "jarvis"))
        }
        prefs(ctx).edit().putStringSet("jarvis", novos.keys.toSet()).apply()
    }

    /** Pendências que o app manda para o Resumo do dia (textos curtos). */
    fun guardarPendencias(ctx: Context, textos: JSONArray) {
        prefs(ctx).edit().putString("pendencias", textos.toString()).apply()
    }

    fun proxima(quando: Long, repetir: String, dia: Int = 0): Long {
        val c = Calendar.getInstance().apply { timeInMillis = quando }
        when (repetir) {
            "diario" -> c.add(Calendar.DAY_OF_YEAR, 1)
            "semanal" -> c.add(Calendar.WEEK_OF_YEAR, 1)
            "mensal" -> {
                val alvo = if (dia > 0) dia else c.get(Calendar.DAY_OF_MONTH)
                c.set(Calendar.DAY_OF_MONTH, 1)
                c.add(Calendar.MONTH, 1)
                c.set(Calendar.DAY_OF_MONTH, minOf(alvo, c.getActualMaximum(Calendar.DAY_OF_MONTH)))
            }
            "anual" -> c.add(Calendar.YEAR, 1)
            else -> return quando
        }
        return c.timeInMillis
    }

    private fun alarmes(ctx: Context) = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager

    fun podeExato(ctx: Context) = Build.VERSION.SDK_INT < 31 || alarmes(ctx).canScheduleExactAlarms()

    private fun pendente(ctx: Context, id: String): PendingIntent {
        val i = Intent(ctx, ReceptorLembrete::class.java).setAction(ACAO_TOCAR).putExtra("id", id)
        return PendingIntent.getBroadcast(ctx, id.hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun agendar(ctx: Context, item: JSONObject) {
        val id = item.optString("id")
        val quando = item.optLong("quando")
        if (quando <= 0) return
        val am = alarmes(ctx)
        val pi = pendente(ctx, id)
        try {
            if (podeExato(ctx)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi)
        }
    }

    @Synchronized fun reagendarTodos(ctx: Context) {
        val agora = System.currentTimeMillis()
        val itens = lista(ctx)
        for (it in itens) {
            if (it.optBoolean("tocou")) continue
            val repetir = it.optString("repetir", "nao")
            var q = it.optLong("quando")
            while (repetir != "nao" && q < agora - 60_000) q = proxima(q, repetir, it.optInt("dia", 0))
            it.put("quando", q)
            // um lembrete único que passou com o celular desligado ainda toca (logo depois de ligar)
            if (repetir == "nao" && q < agora) it.put("quando", agora + 30_000)
            agendar(ctx, it)
        }
        gravar(ctx, itens)
    }

    fun criarCanais(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CANAL, "Lembretes", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Lembretes que você pediu ao AuGPT"
            enableVibration(true)
        })
        nm.createNotificationChannel(NotificationChannel(CANAL_RESUMO, "Resumo do dia", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Agenda, lembretes e pendências do dia, de manhã"
        })
    }

    private fun abrirNotas(ctx: Context, req: Int): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java).putExtra("augptAbrir", "notas")
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun acao(ctx: Context, acao: String, id: String): PendingIntent {
        val i = Intent(ctx, ReceptorLembrete::class.java).setAction(acao).putExtra("id", id)
        return PendingIntent.getBroadcast(ctx, (acao + id).hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun podeNotificar(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Hora de tocar: mostra a notificação e, se repete, agenda a próxima. */
    @Synchronized fun tocar(ctx: Context, id: String) {
        val item = item(ctx, id) ?: return
        criarCanais(ctx)
        when (item.optString("tipo")) {
            "resumo" -> mostrarResumo(ctx, item)
            "rotina" -> mostrarRotina(ctx, item)
            else -> mostrarLembrete(ctx, item)
        }
        val repetir = item.optString("repetir", "nao")
        if (repetir != "nao") {
            val dia = item.optInt("dia", 0)
            var q = proxima(item.optLong("quando"), repetir, dia)
            while (q < System.currentTimeMillis()) q = proxima(q, repetir, dia)
            item.put("quando", q)
            salvar(ctx, item)
        } else if (id.endsWith("~adiado") && !id.startsWith(DO_JARVIS)) {
            remover(ctx, id)
        } else if (id.startsWith(DO_JARVIS)) {
            gravar(ctx, lista(ctx).onEach { if (it.optString("id") == id) it.put("tocou", true) }) // não toca de novo ao reiniciar
        }
    }

    private fun mostrarLembrete(ctx: Context, item: JSONObject) {
        if (!podeNotificar(ctx)) return
        val id = item.optString("id")
        val doJarvis = id.startsWith(DO_JARVIS)
        val titulo = item.optString("titulo").ifBlank { "Lembrete" }
        val texto = item.optString("texto")
        val n = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(texto.ifBlank { if (doJarvis) "Jarvis" else "Toque para ver suas notas" })
            .setStyle(NotificationCompat.BigTextStyle().bigText(texto.ifBlank { titulo }))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(if (doJarvis) JarvisAvisos.abrirConversa(ctx) else abrirNotas(ctx, id.hashCode()))
            .setAutoCancel(true)
            .addAction(0, "Feito", acao(ctx, ACAO_FEITO, id))
            .addAction(0, "Adiar 10 min", acao(ctx, ACAO_ADIAR, id))
            .build()
        try { NotificationManagerCompat.from(ctx).notify(id.hashCode(), n) } catch (_: SecurityException) {}
    }

    /** Hora de uma rotina: avisa; ao tocar, o app abre e roda a rotina. */
    private fun mostrarRotina(ctx: Context, item: JSONObject) {
        if (!podeNotificar(ctx)) return
        val id = item.optString("id")
        val i = Intent(ctx, MainActivity::class.java).putExtra("augptAbrir", "rotina").putExtra("augptTexto", id.removePrefix("rotina-"))
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pi = PendingIntent.getActivity(ctx, id.hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(item.optString("titulo").ifBlank { "Rotina" })
            .setContentText(item.optString("texto").ifBlank { "Toque para rodar" })
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .addAction(0, "Rodar agora", pi)
            .build()
        try { NotificationManagerCompat.from(ctx).notify(id.hashCode(), n) } catch (_: SecurityException) {}
    }

    private fun mostrarResumo(ctx: Context, item: JSONObject) {
        if (!podeNotificar(ctx)) return
        val hoje = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
        val ini = hoje.timeInMillis
        val fim = ini + 24 * 3600 * 1000L
        val hora = SimpleDateFormat("HH:mm", Locale("pt", "BR"))
        val linhas = mutableListOf<String>()

        val eventos = agendaDoDia(ctx, ini, fim)
        if (eventos.isNotEmpty()) {
            linhas.add("📅 Agenda")
            eventos.take(6).forEach { linhas.add("• $it") }
        }
        val doDia = lista(ctx).filter { it.optString("tipo") == "lembrete" && it.optLong("quando") in ini until fim }.sortedBy { it.optLong("quando") }
        if (doDia.isNotEmpty()) {
            linhas.add("⏰ Lembretes")
            doDia.take(6).forEach { linhas.add("• ${hora.format(it.optLong("quando"))} ${it.optString("titulo")}") }
        }
        val pend = try { JSONArray(prefs(ctx).getString("pendencias", "[]")) } catch (_: Throwable) { JSONArray() }
        if (pend.length() > 0) {
            linhas.add("📝 Pendências (${pend.length()})")
            for (i in 0 until minOf(5, pend.length())) linhas.add("• ${pend.getString(i)}")
        }
        val dia = SimpleDateFormat("EEEE, d 'de' MMMM", Locale("pt", "BR")).format(ini).replaceFirstChar { it.uppercase() }
        val resumo = if (linhas.isEmpty()) "Nada na agenda nem lembretes para hoje." else linhas.joinToString("\n")
        val curto = listOfNotNull(
            if (eventos.isNotEmpty()) "${eventos.size} compromisso${if (eventos.size > 1) "s" else ""}" else null,
            if (doDia.isNotEmpty()) "${doDia.size} lembrete${if (doDia.size > 1) "s" else ""}" else null,
            if (pend.length() > 0) "${pend.length()} pendência${if (pend.length() > 1) "s" else ""}" else null,
        ).joinToString(" · ").ifBlank { "Dia livre" }
        val n = NotificationCompat.Builder(ctx, CANAL_RESUMO)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle("Bom dia! $dia")
            .setContentText(curto)
            .setStyle(NotificationCompat.BigTextStyle().bigText(resumo))
            .setContentIntent(abrirNotas(ctx, 77))
            .setAutoCancel(true)
            .build()
        try { NotificationManagerCompat.from(ctx).notify(77, n) } catch (_: SecurityException) {}
    }

    private fun agendaDoDia(ctx: Context, ini: Long, fim: Long): List<String> {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) return emptyList()
        val b = CalendarContract.Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(b, ini)
        ContentUris.appendId(b, fim)
        val hora = SimpleDateFormat("HH:mm", Locale("pt", "BR"))
        val r = mutableListOf<String>()
        try {
            ctx.contentResolver.query(b.build(), arrayOf(CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.ALL_DAY), null, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { c ->
                while (c.moveToNext() && r.size < 20) {
                    val t = c.getString(0) ?: "(sem título)"
                    r.add(if (c.getInt(2) == 1) "$t (dia todo)" else "${hora.format(c.getLong(1))} $t")
                }
            }
        } catch (_: Throwable) {}
        return r
    }

    @Synchronized fun feito(ctx: Context, id: String) {
        NotificationManagerCompat.from(ctx).cancel(id.hashCode())
        val base = id.removeSuffix("~adiado")
        if (id.startsWith(DO_JARVIS)) JarvisAvisos.feito(ctx, base) else anotarFeito(ctx, base)
        if (id.endsWith("~adiado")) remover(ctx, id)
        val item = item(ctx, base)
        if (item != null && item.optString("repetir", "nao") == "nao") remover(ctx, base)
    }

    @Synchronized fun adiar(ctx: Context, id: String, minutos: Int = 10) {
        NotificationManagerCompat.from(ctx).cancel(id.hashCode())
        val base = item(ctx, id) ?: return
        val copia = JSONObject(base.toString())
            .put("id", if (id.endsWith("~adiado")) id else "$id~adiado")
            .put("repetir", "nao")
            .put("tocou", false)
            .put("quando", System.currentTimeMillis() + minutos * 60_000L)
        salvar(ctx, copia)
    }
}

class ReceptorLembrete : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: ""
        when (intent.action) {
            Lembretes.ACAO_TOCAR -> Lembretes.tocar(ctx, id)
            Lembretes.ACAO_FEITO -> Lembretes.feito(ctx, id)
            Lembretes.ACAO_ADIAR -> Lembretes.adiar(ctx, id)
        }
    }
}

/** Celular ligou, app atualizou ou a permissão de alarme exato mudou: agenda tudo de novo. */
class ReceptorInicio : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Lembretes.reagendarTodos(ctx)
        JarvisAvisos.retomar(ctx)
    }
}
