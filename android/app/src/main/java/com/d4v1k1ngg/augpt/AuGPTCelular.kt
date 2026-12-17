package com.d4v1k1ngg.augpt

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * O AuGPT agindo nos apps do celular. Tudo aqui roda só depois que o usuário confirma no cartão do chat.
 * Ações abrem o app certo já preenchido (alarme, agenda, WhatsApp, discador, mapas, música);
 * leituras (agenda, contatos) precisam da permissão do Android.
 */
@CapacitorPlugin(
    name = "AuGPTCelular",
    permissions = [
        Permission(alias = "agenda", strings = [Manifest.permission.READ_CALENDAR]),
        Permission(alias = "contatos", strings = [Manifest.permission.READ_CONTACTS]),
    ],
)
class AuGPTCelular : Plugin() {

    private fun tem(p: String) = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED

    /* ------------------------------ permissões ------------------------------ */

    @PluginMethod
    fun permissoes(call: PluginCall) {
        call.resolve(JSObject().put("agenda", tem(Manifest.permission.READ_CALENDAR)).put("contatos", tem(Manifest.permission.READ_CONTACTS)))
    }

    @PluginMethod
    fun pedirPermissao(call: PluginCall) {
        val qual = call.getString("qual") ?: return call.reject("qual?")
        if (qual !in listOf("agenda", "contatos")) return call.reject("permissão desconhecida")
        requestPermissionForAlias(qual, call, "retornoPermissao")
    }

    @PermissionCallback
    private fun retornoPermissao(call: PluginCall) = permissoes(call)

    /* ------------------------------ ações ------------------------------ */

    private fun abrir(i: Intent): Boolean = try {
        activity.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    /** { tipo, ... } → { ok, detalhe } */
    @PluginMethod
    fun executar(call: PluginCall) {
        val tipo = call.getString("tipo") ?: return call.reject("sem tipo")
        val ok = when (tipo) {
            "alarme" -> {
                val i = Intent(AlarmClock.ACTION_SET_ALARM)
                    .putExtra(AlarmClock.EXTRA_HOUR, call.getInt("hora", 7) ?: 7)
                    .putExtra(AlarmClock.EXTRA_MINUTES, call.getInt("minuto", 0) ?: 0)
                    .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                call.getString("rotulo")?.takeIf { it.isNotBlank() }?.let { i.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
                val dias = call.getArray("dias")
                if (dias != null && dias.length() > 0) i.putExtra(AlarmClock.EXTRA_DAYS, ArrayList((0 until dias.length()).map { dias.getInt(it) }))
                abrir(i) || abrir(i.putExtra(AlarmClock.EXTRA_SKIP_UI, false))
            }
            "timer" -> {
                val i = Intent(AlarmClock.ACTION_SET_TIMER)
                    .putExtra(AlarmClock.EXTRA_LENGTH, (call.getInt("segundos", 60) ?: 60).coerceIn(1, 86399))
                    .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                call.getString("rotulo")?.takeIf { it.isNotBlank() }?.let { i.putExtra(AlarmClock.EXTRA_MESSAGE, it) }
                abrir(i)
            }
            "evento" -> {
                // abre a agenda já preenchida: o usuário vê e salva (não precisa de permissão para escrever)
                val inicio = call.data.optLong("inicio", System.currentTimeMillis())
                val fim = call.data.optLong("fim", 0L).takeIf { it > inicio } ?: (inicio + 60 * 60 * 1000)
                val i = Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.Events.TITLE, call.getString("titulo") ?: "Compromisso")
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, inicio)
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, fim)
                    .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, call.getBoolean("diaInteiro", false) ?: false)
                call.getString("local")?.takeIf { it.isNotBlank() }?.let { i.putExtra(CalendarContract.Events.EVENT_LOCATION, it) }
                call.getString("descricao")?.takeIf { it.isNotBlank() }?.let { i.putExtra(CalendarContract.Events.DESCRIPTION, it) }
                abrir(i)
            }
            "whatsapp" -> {
                val numero = (call.getString("numero") ?: "").filter { it.isDigit() }
                val texto = call.getString("texto") ?: ""
                if (numero.isNotEmpty()) {
                    val u = Uri.parse("https://wa.me/$numero?text=${Uri.encode(texto)}")
                    abrir(Intent(Intent.ACTION_VIEW, u).setPackage("com.whatsapp")) ||
                        abrir(Intent(Intent.ACTION_VIEW, u).setPackage("com.whatsapp.w4b")) ||
                        abrir(Intent(Intent.ACTION_VIEW, u))
                } else {
                    // sem número: abre o WhatsApp com o texto para o usuário escolher a conversa
                    val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, texto)
                    abrir(Intent(i).setPackage("com.whatsapp")) || abrir(Intent.createChooser(i, "Enviar por"))
                }
            }
            "sms" -> {
                val numero = call.getString("numero") ?: ""
                abrir(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${Uri.encode(numero)}")).putExtra("sms_body", call.getString("texto") ?: ""))
            }
            "ligar" -> abrir(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${Uri.encode(call.getString("numero") ?: "")}")))
            "navegar" -> {
                val destino = call.getString("destino") ?: ""
                val app = call.getString("app") ?: ""
                val modo = when (call.getString("modo")) { "a pe" -> "w"; "bicicleta" -> "b"; else -> "d" }
                when (app) {
                    "waze" -> abrir(Intent(Intent.ACTION_VIEW, Uri.parse("https://waze.com/ul?q=${Uri.encode(destino)}&navigate=yes")))
                    else -> abrir(Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(destino)}&mode=$modo")).setPackage("com.google.android.apps.maps")) ||
                        abrir(Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=${Uri.encode(destino)}")))
                }
            }
            "musica" -> {
                val busca = call.getString("busca") ?: ""
                val app = call.getString("app") ?: ""
                val tocar = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).putExtra(android.app.SearchManager.QUERY, busca)
                when (app) {
                    "spotify" -> abrir(Intent(tocar).setPackage("com.spotify.music")) || abrir(Intent(Intent.ACTION_VIEW, Uri.parse("spotify:search:${Uri.encode(busca)}")))
                    "youtube" -> abrir(Intent(Intent.ACTION_VIEW, Uri.parse("https://music.youtube.com/search?q=${Uri.encode(busca)}")))
                    else -> abrir(tocar) || abrir(Intent(Intent.ACTION_VIEW, Uri.parse("spotify:search:${Uri.encode(busca)}")))
                }
            }
            "abrir" -> {
                val pacote = call.getString("pacote") ?: ""
                val i = context.packageManager.getLaunchIntentForPackage(pacote)
                i != null && abrir(i)
            }
            "link" -> abrir(Intent(Intent.ACTION_VIEW, Uri.parse(call.getString("url") ?: "")))
            else -> return call.reject("ação desconhecida: $tipo")
        }
        call.resolve(JSObject().put("ok", ok))
    }

    /** Apps que dá para abrir: [{ nome, pacote }] (para "abre o Instagram"). */
    @PluginMethod
    fun apps(call: PluginCall) {
        val pm = context.packageManager
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val lista = JSArray()
        @Suppress("DEPRECATION")
        for (r in pm.queryIntentActivities(i, 0).distinctBy { it.activityInfo.packageName }) {
            lista.put(JSObject().put("nome", r.loadLabel(pm).toString()).put("pacote", r.activityInfo.packageName))
        }
        call.resolve(JSObject().put("apps", lista))
    }

    /* ------------------------------ leituras ------------------------------ */

    /** Eventos entre { de, ate } (ms). [{ titulo, inicio, fim, diaInteiro, local, agenda }] */
    @PluginMethod
    fun agenda(call: PluginCall) {
        if (!tem(Manifest.permission.READ_CALENDAR)) return call.reject("sem permissão da agenda")
        val de = call.data.optLong("de", System.currentTimeMillis())
        val ate = call.data.optLong("ate", de + 24 * 3600 * 1000L)
        val b = CalendarContract.Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(b, de)
        ContentUris.appendId(b, ate)
        val campos = arrayOf(
            CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.END,
            CalendarContract.Instances.ALL_DAY, CalendarContract.Instances.EVENT_LOCATION, CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
        )
        val lista = JSArray()
        try {
            context.contentResolver.query(b.build(), campos, null, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { c ->
                while (c.moveToNext() && lista.length() < 60) {
                    lista.put(
                        JSObject().put("titulo", c.getString(0) ?: "(sem título)").put("inicio", c.getLong(1)).put("fim", c.getLong(2))
                            .put("diaInteiro", c.getInt(3) == 1).put("local", c.getString(4) ?: "").put("agenda", c.getString(5) ?: ""),
                    )
                }
            }
        } catch (t: Throwable) {
            return call.reject(t.message ?: t.toString())
        }
        call.resolve(JSObject().put("eventos", lista))
    }

    /** Contatos pelo nome. [{ nome, numeros: [{ numero, tipo }] }] */
    @PluginMethod
    fun contatos(call: PluginCall) {
        if (!tem(Manifest.permission.READ_CONTACTS)) return call.reject("sem permissão dos contatos")
        val nome = (call.getString("nome") ?: "").trim()
        val porContato = LinkedHashMap<String, JSObject>()
        val campos = arrayOf(
            ContactsContract.CommonDataKinds.Phone.CONTACT_ID, ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER, ContactsContract.CommonDataKinds.Phone.TYPE,
        )
        try {
            context.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI, campos,
                "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?", arrayOf("%$nome%"),
                "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC",
            )?.use { c ->
                while (c.moveToNext() && porContato.size < 12) {
                    val id = c.getString(0)
                    val o = porContato.getOrPut(id) { JSObject().put("nome", c.getString(1) ?: "").put("numeros", JSArray()) }
                    val tipo = when (c.getInt(3)) {
                        ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE -> "celular"
                        ContactsContract.CommonDataKinds.Phone.TYPE_HOME -> "casa"
                        ContactsContract.CommonDataKinds.Phone.TYPE_WORK -> "trabalho"
                        else -> "outro"
                    }
                    val numero = c.getString(2) ?: continue
                    val arr = o.getJSONArray("numeros")
                    val so = numero.filter { it.isDigit() }
                    if ((0 until arr.length()).none { arr.getJSONObject(it).optString("numero").filter { ch -> ch.isDigit() } == so }) {
                        arr.put(JSObject().put("numero", numero).put("tipo", tipo))
                    }
                }
            }
        } catch (t: Throwable) {
            return call.reject(t.message ?: t.toString())
        }
        val lista = JSArray()
        porContato.values.forEach { lista.put(it) }
        call.resolve(JSObject().put("contatos", lista))
    }
}
