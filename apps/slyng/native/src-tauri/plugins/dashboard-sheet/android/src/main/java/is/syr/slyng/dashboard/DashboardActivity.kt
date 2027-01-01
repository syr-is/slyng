package `is`.syr.slyng.dashboard

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * The site's page around a dashboard, under a bar that only the app can draw.
 *
 * It is a plain web view with nothing added to it that a page could call, in a
 * process and a data directory of its own, which is emptied every time.
 */
class DashboardActivity : Activity() {
  private lateinit var page: Uri
  private var web: WebView? = null
  private var closing = false

  private val closer = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = finish()
  }

  override fun onCreate(saved: Bundle?) {
    super.onCreate(null)
    val address = intent.getStringExtra(PAGE)
    // Brought back after Android ended the process: its ticket is used up.
    if (saved != null || address == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      finish()
      return
    }
    page = Uri.parse(address)
    ContextCompat.registerReceiver(
      this, closer, IntentFilter(CLOSE), ContextCompat.RECEIVER_NOT_EXPORTED
    )
    registered = true
    try {
      if (!separated) WebView.setDataDirectorySuffix("dashboard")
      separated = true
      show(intent.getStringExtra(DOMAIN).orEmpty(), intent.getBooleanExtra(DARK, false))
    } catch (err: Exception) {
      // Nothing was loaded, so the ticket still works in a browser.
      openOutside(page)
      finish()
    }
  }

  private var registered = false

  override fun onDestroy() {
    if (registered) unregisterReceiver(closer)
    web?.destroy()
    super.onDestroy()
  }

  private fun show(domain: String, dark: Boolean) {
    val background = if (dark) Color.rgb(2, 6, 24) else Color.WHITE
    val text = if (dark) Color.rgb(248, 250, 252) else Color.rgb(2, 6, 24)
    val dp = resources.displayMetrics.density

    val label = TextView(this).apply {
      // Always in full: it says whose website this is.
      this.text = domain
      setTextColor(text)
      textSize = 15f
    }
    val button = Button(this, null, android.R.attr.borderlessButtonStyle).apply {
      this.text = "Close"
      isAllCaps = false
      setTextColor(text)
      minHeight = (48 * dp).toInt()
      setOnClickListener { closePressed() }
    }
    val bar = LinearLayout(this).apply {
      gravity = Gravity.CENTER_VERTICAL
      setPaddingRelative((16 * dp).toInt(), 0, (4 * dp).toInt(), 0)
      addView(label, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
      addView(button, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
    }
    val view = WebView(this).apply {
      setBackgroundColor(background)
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      settings.allowFileAccess = false
      settings.allowContentAccess = false
      settings.setGeolocationEnabled(false)
      webViewClient = Client()
    }
    web = view
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(background)
      addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
      addView(view, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
    }
    setContentView(root)

    WindowCompat.setDecorFitsSystemWindows(window, false)
    WindowCompat.getInsetsController(window, root).apply {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
    ViewCompat.setOnApplyWindowInsetsListener(root) { it, insets ->
      val space = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      it.setPadding(space.left, space.top, space.right, space.bottom)
      WindowInsetsCompat.CONSUMED
    }

    // What the last dashboard left behind.
    WebStorage.getInstance().deleteAllData()
    view.clearCache(true)
    CookieManager.getInstance().removeAllCookies {
      if (!isDestroyed) view.loadUrl(page.toString())
    }
  }

  /** The page gives the dashboard a second to save. A second press doesn't wait. */
  private fun closePressed() {
    val view = web
    if (closing || view == null) return finish()
    closing = true
    view.evaluateJavascript("document.getElementById('close').click()", null)
    view.postDelayed({ finish() }, 1500)
  }

  private fun isSite(url: Uri): Boolean {
    fun port(of: Uri) = if (of.port != -1) of.port else if (of.scheme == "https") 443 else 80
    return url.scheme == page.scheme && url.host == page.host && port(url) == port(page)
  }

  private fun openOutside(url: Uri) {
    try {
      startActivity(
        Intent(Intent.ACTION_VIEW, url)
          .addCategory(Intent.CATEGORY_BROWSABLE)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    } catch (_: Exception) {
      // No browser, so there is nowhere to go.
    }
  }

  private inner class Client : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val to = request.url
      if (!request.isForMainFrame) return to.scheme !in FRAME_SCHEMES
      // Only the page itself can move the whole view: the dashboard's frame is
      // sandboxed. It does so to close, and for a link the person agreed to open.
      if (isSite(to)) {
        if (to.path == "/dashboards/closed") finish()
        return to.path?.startsWith("/api/dashboards/frame/") != true
      }
      if (to.scheme == "https") openOutside(to)
      return true
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      val now = Uri.parse(url)
      if (now.scheme != "about" && !isSite(now)) finish()
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      finish()
      return true
    }
  }

  companion object {
    const val PAGE = "page"
    const val DOMAIN = "domain"
    const val DARK = "dark"
    const val CLOSE = "is.syr.slyng.dashboard.CLOSE"
    private val FRAME_SCHEMES = setOf("https", "http", "about", "blob", "data")

    /** Can only be set once in a process, before its first web view. */
    private var separated = false
  }
}
