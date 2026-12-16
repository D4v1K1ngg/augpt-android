package com.d4v1k1ngg.augpt

import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Process
import java.io.PrintWriter
import java.io.StringWriter
import kotlin.system.exitProcess

/**
 * Pega qualquer erro que derrube o app e mostra numa tela própria (ErroActivity, em outro processo),
 * com botão de copiar. Também mostra, na abertura seguinte, um travamento nativo (C/C++) da última vez.
 */
class AuGPTApp : Application() {

    override fun onCreate() {
        super.onCreate()
        // o processo da tela de erro não precisa de nada disto
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && getProcessName().endsWith(":erro")) return
        val anterior = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, erro ->
            try {
                val sw = StringWriter()
                erro.printStackTrace(PrintWriter(sw))
                mostrarErro(this, "Erro Java na thread \"${thread.name}\"\n\n$sw")
                Process.killProcess(Process.myPid())
                exitProcess(10)
            } catch (_: Throwable) {
                anterior?.uncaughtException(thread, erro)
            }
        }
        verificarTravamentoNativo()
    }

    /** Android 11+: se a última execução morreu num erro nativo (ex.: instrução não suportada), mostra o motivo. */
    private fun verificarTravamentoNativo() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        try {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val ultima = am.getHistoricalProcessExitReasons(packageName, 0, 1).firstOrNull() ?: return
            if (ultima.reason != ApplicationExitInfo.REASON_CRASH_NATIVE) return
            val prefs = getSharedPreferences("augpt-erros", MODE_PRIVATE)
            if (prefs.getLong("ultimo", 0L) == ultima.timestamp) return
            prefs.edit().putLong("ultimo", ultima.timestamp).apply()
            val trilha = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) ultima.traceInputStream?.bufferedReader()?.use { it.readText().take(20000) } else null
            } catch (_: Throwable) { null }
            mostrarErro(this, "Travamento nativo na última execução\n${ultima.description ?: ""}\n\n${trilha ?: "(sem trilha disponível)"}")
        } catch (_: Throwable) {
        }
    }

    companion object {
        fun mostrarErro(ctx: Context, texto: String) {
            val info = "AuGPT · ${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) · " +
                "ABIs ${Build.SUPPORTED_ABIS.joinToString()} · ${Build.HARDWARE}\n\n"
            ctx.startActivity(
                Intent(ctx, ErroActivity::class.java)
                    .putExtra("erro", info + texto)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
            )
        }
    }
}
