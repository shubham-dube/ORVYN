package app.dubey.orvyn

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

/**
 * The phone's contacts, for adding IPO partners several at once (spec 0035 §9). Read only when asked, only names and
 * phone numbers, and handed to the Dart side, which shows them for picking; nothing is sent until people are picked.
 */
object Contacts {
    private const val CODE = 4517
    private var waiting: MethodChannel.Result? = null
    private var activity: Activity? = null

    fun bind(messenger: BinaryMessenger, activity: Activity) {
        this.activity = activity
        MethodChannel(messenger, "orvyn/contacts").setMethodCallHandler { call, result ->
            if (call.method != "list") return@setMethodCallHandler result.notImplemented()
            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.READ_CONTACTS) ==
                PackageManager.PERMISSION_GRANTED
            ) {
                read(activity, result)
            } else {
                waiting?.error("replaced", null, null)
                waiting = result
                ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.READ_CONTACTS), CODE)
            }
        }
    }

    /** From MainActivity: the answer to the permission ask. */
    fun onPermission(code: Int, granted: Boolean) {
        if (code != CODE) return
        val r = waiting ?: return
        waiting = null
        val a = activity
        if (granted && a != null) read(a, r) else r.error("denied", "Contacts permission not given", null)
    }

    private fun read(activity: Activity, result: MethodChannel.Result) {
        val main = Handler(Looper.getMainLooper())
        Thread {
            val out = runCatching {
                val seen = HashSet<String>()
                val list = ArrayList<Map<String, String>>()
                activity.contentResolver.query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    arrayOf(
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                        ContactsContract.CommonDataKinds.Phone.NUMBER,
                    ),
                    null,
                    null,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC",
                )?.use { c ->
                    while (c.moveToNext()) {
                        val name = c.getString(0)?.trim().orEmpty()
                        val phone = c.getString(1)?.trim().orEmpty()
                        if (name.isEmpty()) continue
                        val key = name.lowercase() + "|" + phone.filter { it.isDigit() }.takeLast(10)
                        if (seen.add(key)) list.add(mapOf("name" to name, "phone" to phone))
                    }
                }
                list
            }
            main.post {
                out.onSuccess { result.success(it) }.onFailure { result.error("read", it.message, null) }
            }
        }.start()
    }
}
