package com.d4v1k1ngg.augpt

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Serviço em primeiro plano enquanto o AuGPT pesquisa/escreve: o Android não fecha o app nem
 * adormece o processador se o usuário sair da tela ou apagar o celular no meio da resposta.
 */
class ServicoResposta : Service() {

    private var trava: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        AuGPTSistema.criarCanais(this)
        val n = notificacao(this, intent?.getStringExtra("texto") ?: "Respondendo…")
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(ID, n)
        if (trava == null) {
            // no máximo 30 min: se algo der errado, a trava se solta sozinha
            trava = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AuGPT:resposta").apply { acquire(30 * 60 * 1000L) }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        try { trava?.takeIf { it.isHeld }?.release() } catch (_: Throwable) {}
        trava = null
        super.onDestroy()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    companion object {
        const val ID = 1

        fun notificacao(ctx: Context, texto: String): Notification =
            NotificationCompat.Builder(ctx, AuGPTSistema.CANAL_TRABALHO)
                .setSmallIcon(R.drawable.ic_notificacao)
                .setContentTitle("AuGPT")
                .setContentText(texto)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(0, 0, true)
                .setContentIntent(AuGPTSistema.abrirApp(ctx))
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build()

        fun atualizar(ctx: Context, texto: String) {
            try { NotificationManagerCompat.from(ctx).notify(ID, notificacao(ctx, texto)) } catch (_: SecurityException) {}
        }
    }
}

/** Mantém a gravação de reunião viva com a tela apagada ou o app fora da tela (o Android exige um serviço de microfone). */
class ServicoGravacao : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        AuGPTSistema.criarCanais(this)
        val n = NotificationCompat.Builder(this, AuGPTSistema.CANAL_TRABALHO)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle("AuGPT gravando")
            .setContentText("Toque para voltar e parar a gravação")
            .setOngoing(true)
            .setUsesChronometer(true)
            .setContentIntent(AuGPTSistema.abrirApp(this))
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(3, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(3, n)
        } catch (_: Throwable) { stopSelf() }
        return START_NOT_STICKY
    }
}
