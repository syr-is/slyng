package `is`.syr.slyng.dashboard

import android.app.Activity
import android.content.Intent
import android.os.Build
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class OpenArgs {
  lateinit var url: String
  lateinit var domain: String
  var dark: Boolean = false
}

@TauriPlugin
class SheetPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun open(invoke: Invoke) {
    // Before Android 9 a second process would share the app's cookies.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      invoke.reject("Needs Android 9")
      return
    }
    try {
      val args = invoke.parseArgs(OpenArgs::class.java)
      activity.startActivity(
        Intent(activity, DashboardActivity::class.java)
          .putExtra(DashboardActivity.PAGE, args.url)
          .putExtra(DashboardActivity.DOMAIN, args.domain)
          .putExtra(DashboardActivity.DARK, args.dark)
      )
      invoke.resolve()
    } catch (err: Exception) {
      invoke.reject(err.message)
    }
  }

  /** The sheet is in another process, so it has to be told. */
  @Command
  fun close(invoke: Invoke) {
    activity.sendBroadcast(Intent(DashboardActivity.CLOSE).setPackage(activity.packageName))
    invoke.resolve()
  }
}
