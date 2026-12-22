package app.dubey.orvyn

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import androidx.core.content.FileProvider
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import java.io.File

/**
 * Card details on this phone (spec 0034 §4, ADR-0025): no screenshots or screen recording while they show, and
 * sharing a message with photos to WhatsApp or another app. The photos are written to the app's own cache only for
 * the hand-over, read through a FileProvider, and deleted after 10 minutes.
 */
object CardShare {
    private const val KEEP_MS = 10 * 60 * 1000L
    private const val WHATSAPP = "com.whatsapp"
    private const val WHATSAPP_BUSINESS = "com.whatsapp.w4b"

    fun bind(messenger: BinaryMessenger, activity: Activity) {
        MethodChannel(messenger, "orvyn/cards").setMethodCallHandler { call, result ->
            when (call.method) {
                "secure" -> {
                    if (call.arguments == true) {
                        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    } else {
                        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    }
                    result.success(null)
                }
                "whatsapp" -> result.success(whatsApp(activity) != null)
                "share" -> {
                    @Suppress("UNCHECKED_CAST")
                    val args = call.arguments as Map<String, Any?>
                    val photos = (args["photos"] as? List<Map<String, Any?>>).orEmpty()
                    result.success(
                        runCatching {
                            share(activity, args["text"] as String, photos, args["whatsapp"] == true)
                        }.getOrDefault(false),
                    )
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun whatsApp(activity: Activity): String? =
        listOf(WHATSAPP, WHATSAPP_BUSINESS).firstOrNull {
            runCatching { activity.packageManager.getPackageInfo(it, 0) }.isSuccess
        }

    private fun share(activity: Activity, text: String, photos: List<Map<String, Any?>>, whatsapp: Boolean): Boolean {
        val dir = File(activity.cacheDir, "cards").apply { mkdirs() }
        tidy(dir)
        val authority = "${activity.packageName}.cards"
        val uris = ArrayList<Uri>()
        for (p in photos) {
            val bytes = p["bytes"] as? ByteArray ?: continue
            val f = File(dir, "${System.currentTimeMillis()}-${p["name"] ?: "card.jpg"}")
            f.writeBytes(bytes)
            uris.add(FileProvider.getUriForFile(activity, authority, f))
        }
        val intent = if (uris.isEmpty()) {
            Intent(Intent.ACTION_SEND).setType("text/plain")
        } else {
            Intent(if (uris.size == 1) Intent.ACTION_SEND else Intent.ACTION_SEND_MULTIPLE).apply {
                type = "image/*"
                if (uris.size == 1) {
                    putExtra(Intent.EXTRA_STREAM, uris[0])
                } else {
                    putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                }
                clipData = ClipData.newRawUri("", uris[0]).also { c -> uris.drop(1).forEach { c.addItem(ClipData.Item(it)) } }
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }
        intent.putExtra(Intent.EXTRA_TEXT, text)
        if (whatsapp) {
            intent.setPackage(whatsApp(activity) ?: return false)
            activity.startActivity(intent)
        } else {
            activity.startActivity(Intent.createChooser(intent, "Share card details"))
        }
        Handler(Looper.getMainLooper()).postDelayed({ tidy(dir, 0) }, KEEP_MS)
        return true
    }

    /** Photos handed over earlier than [olderThan] are deleted. */
    private fun tidy(dir: File, olderThan: Long = KEEP_MS) {
        val now = System.currentTimeMillis()
        dir.listFiles()?.forEach { if (now - it.lastModified() >= olderThan) it.delete() }
    }
}
