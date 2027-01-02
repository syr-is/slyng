package `is`.syr.slyng.push

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint

@InvokeArg
class ListenArgs {
  lateinit var handler: Channel
}

@InvokeArg
class AccountArgs {
  lateinit var account: String
}

@InvokeArg
class EnableArgs {
  lateinit var account: String
  lateinit var key: String
  var way: String? = null
}

@TauriPlugin(
  permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "show")]
)
class PushPlugin(private val activity: Activity) : Plugin(activity) {
  override fun load(webView: WebView) {
    super.load(webView)
    inFront = true
    take(activity.intent)
  }

  override fun onNewIntent(intent: Intent) {
    if (take(intent)) tell("opened")
  }

  override fun onResume(activity: AppCompatActivity) {
    inFront = true
  }

  override fun onPause(activity: AppCompatActivity) {
    inFront = false
  }

  private fun take(intent: Intent): Boolean {
    val url = intent.getStringExtra(URL) ?: return false
    // Android keeps what started the app, and gives it again after a restart.
    val tap = intent.getLongExtra(SHOWN_AT, 0)
    val seen = activity.getSharedPreferences("push", Activity.MODE_PRIVATE)
    if (seen.getLong(SHOWN_AT, 0) == tap) return false
    seen.edit().putLong(SHOWN_AT, tap).apply()
    opened = url
    return true
  }

  @Command
  fun listen(invoke: Invoke) {
    channel = invoke.parseArgs(ListenArgs::class.java).handler
    invoke.resolve()
  }

  @Command
  fun opened(invoke: Invoke) {
    val url = opened
    opened = null
    invoke.resolve(JSObject().apply { put("url", url) })
  }

  @Command
  fun ways(invoke: Invoke) {
    val ways = JSArray()
    for (id in UnifiedPush.getDistributors(activity)) {
      ways.put(JSObject().apply {
        put("id", id)
        put("name", nameOf(id))
      })
    }
    invoke.resolve(JSObject().apply {
      put("ways", ways)
      put("chosen", UnifiedPush.getSavedDistributor(activity))
      put("allowed", allowed())
    })
  }

  @Command
  fun enable(invoke: Invoke) {
    if (allowed()) return register(invoke)
    val canAsk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      getPermissionState("show") != PermissionState.GRANTED
    if (canAsk) requestPermissionForAlias("show", invoke, "asked") else invoke.reject(BLOCKED)
  }

  @PermissionCallback
  fun asked(invoke: Invoke) {
    if (allowed()) register(invoke) else invoke.reject(BLOCKED)
  }

  @Command
  fun disable(invoke: Invoke) {
    val account = invoke.parseArgs(AccountArgs::class.java).account
    given.remove(account)
    UnifiedPush.unregister(activity, account)
    NotificationManagerCompat.from(activity).cancelAll()
    invoke.resolve()
  }

  private fun register(invoke: Invoke) {
    val args = invoke.parseArgs(EnableArgs::class.java)
    val ways = UnifiedPush.getDistributors(activity)
    // Who installed an app for this wants it used, rather than Google.
    val way = args.way?.takeIf { it in ways }
      ?: UnifiedPush.getSavedDistributor(activity)
      ?: ways.firstOrNull { it != activity.packageName }
      ?: ways.firstOrNull()
      ?: return invoke.reject("No app on this phone can deliver notifications")
    waiting.put(args.account, invoke)?.reject("Asked again")
    try {
      if (way != UnifiedPush.getSavedDistributor(activity)) {
        UnifiedPush.saveDistributor(activity, way)
      }
      UnifiedPush.register(activity, args.account, "Slyng", args.key)
    } catch (err: Exception) {
      waiting.remove(args.account)
      return invoke.reject(err.message)
    }
    Handler(Looper.getMainLooper()).postDelayed({
      if (waiting.remove(args.account, invoke)) {
        invoke.reject("${nameOf(way)} didn't answer. Open it once and try again.")
      }
    }, ANSWER_MS)
  }

  private fun allowed() = NotificationManagerCompat.from(activity).areNotificationsEnabled()

  private fun nameOf(id: String): String {
    if (id == activity.packageName) return "Google"
    val packages = activity.packageManager
    return try {
      packages.getApplicationLabel(packages.getApplicationInfo(id, 0)).toString()
    } catch (err: Exception) {
      id
    }
  }

  /** What the library reports comes to a service, which finds the app here if it runs. */
  companion object {
    const val URL = "is.syr.slyng.push.URL"
    const val SHOWN_AT = "is.syr.slyng.push.SHOWN_AT"
    private const val ANSWER_MS = 30_000L
    private const val BLOCKED = "Android is blocking notifications. Allow them in the settings of this app."

    /** Whether someone is looking at the app, whose own badges are enough then. */
    @Volatile var inFront = false
      private set

    private var opened: String? = null
    private var channel: Channel? = null
    private val waiting = java.util.concurrent.ConcurrentHashMap<String, Invoke>()
    /** The last address of each account, to tell a new one from a repeated one. */
    private val given = java.util.concurrent.ConcurrentHashMap<String, String>()

    private fun tell(kind: String, more: JSObject = JSObject()) {
      channel?.send(more.apply { put("kind", kind) })
    }

    fun arrived(account: String, endpoint: PushEndpoint) {
      val keys = endpoint.pubKeySet ?: return
      val sameAsBefore = given.put(account, endpoint.url) == endpoint.url
      val address = JSObject().apply {
        put("endpoint", endpoint.url)
        put("keys", JSObject().apply {
          put("p256dh", keys.pubKey)
          put("auth", keys.auth)
        })
      }
      val asked = waiting.remove(account)
      if (asked != null) {
        asked.resolve(address)
      } else if (!sameAsBefore) {
        tell("changed", JSObject().apply {
          put("account", account)
          put("address", address)
        })
      }
    }

    fun failed(account: String, reason: FailedReason) {
      waiting.remove(account)?.reject(
        when (reason) {
          FailedReason.NETWORK -> "No connection. Try again when you are online."
          FailedReason.ACTION_REQUIRED -> "The app that delivers notifications isn't set up yet. Open it first."
          else -> "Couldn't sign up for notifications. Try again in a moment."
        }
      )
    }

    fun ended(account: String) {
      given.remove(account)
      tell("ended", JSObject().apply { put("account", account) })
    }
  }
}
