package `is`.syr.slyng.push

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONException
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/** Also runs with the app closed. The library has opened the message already. */
class PushReceiver : PushService() {
  override fun onMessage(message: PushMessage, instance: String) {
    // What wasn't encrypted for this app didn't come from the site.
    if (!message.decrypted || PushPlugin.inFront) return
    try {
      show(JSONObject(String(message.content)))
    } catch (err: JSONException) {
      // Nothing this version can show.
    }
  }

  override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) =
    PushPlugin.arrived(instance, endpoint)

  override fun onRegistrationFailed(reason: FailedReason, instance: String) =
    PushPlugin.failed(instance, reason)

  override fun onUnregistered(instance: String) = PushPlugin.ended(instance)

  @SuppressLint("MissingPermission")
  private fun show(message: JSONObject) {
    val manager = NotificationManagerCompat.from(this)
    if (!manager.areNotificationsEnabled()) return
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName("Messages")
        .build()
    )
    val tag = message.getString("tag")
    val open = packageManager.getLaunchIntentForPackage(packageName)
      ?.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
      ?.putExtra(PushPlugin.URL, message.getString("url"))
      ?.putExtra(PushPlugin.SHOWN_AT, System.currentTimeMillis())
      ?: return
    val body = message.getString("body")
    manager.notify(
      tag, 0,
      NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.ic_push)
        .setContentTitle(message.getString("title"))
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .setContentIntent(
          PendingIntent.getActivity(
            this, tag.hashCode(), open,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
        )
        .build()
    )
  }

  private companion object {
    const val CHANNEL = "messages"
  }
}
