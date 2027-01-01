import UIKit
import WebKit

/// The site's page around a dashboard, under a bar that only the app can draw.
///
/// The web view has no script message handlers, so there is nothing in it that
/// a page could call, and its cookies and storage are gone when it closes.
final class DashboardSheet: UIViewController, WKNavigationDelegate, WKUIDelegate {
  private let url: URL
  private let domain: String
  private var web: WKWebView?
  private var closing = false

  init(url: URL, domain: String, dark: Bool) {
    self.url = url
    self.domain = domain
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
    overrideUserInterfaceStyle = dark ? .dark : .light
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("Made in code only") }

  override func viewDidLoad() {
    super.viewDidLoad()
    // The same as the page, so that the two look like one.
    let dark = overrideUserInterfaceStyle == .dark
    let background =
      dark ? UIColor(red: 2 / 255, green: 6 / 255, blue: 24 / 255, alpha: 1) : .white
    view.backgroundColor = background

    let label = UILabel()
    label.text = domain
    label.font = .preferredFont(forTextStyle: .subheadline)
    label.adjustsFontForContentSizeCategory = true
    // Always in full: it says whose website this is.
    label.numberOfLines = 0
    label.lineBreakMode = .byCharWrapping

    let button = UIButton(type: .system)
    button.setTitle("Close", for: .normal)
    button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
    button.titleLabel?.adjustsFontForContentSizeCategory = true
    button.setContentCompressionResistancePriority(.required, for: .horizontal)
    button.setContentHuggingPriority(.required, for: .horizontal)
    button.addTarget(self, action: #selector(closePressed), for: .touchUpInside)

    let bar = UIStackView(arrangedSubviews: [label, button])
    bar.spacing = 12
    bar.alignment = .center
    bar.isLayoutMarginsRelativeArrangement = true
    bar.directionalLayoutMargins = .init(top: 0, leading: 16, bottom: 0, trailing: 16)

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.allowsInlineMediaPlayback = true
    let web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsLinkPreview = false
    web.isOpaque = false
    web.backgroundColor = background
    self.web = web

    for part in [bar, web] {
      part.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(part)
    }
    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      bar.topAnchor.constraint(equalTo: safe.topAnchor),
      bar.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      bar.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      web.topAnchor.constraint(equalTo: bar.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
    ])
    web.load(URLRequest(url: url))
  }

  /// The page gives the dashboard a second to save. A second press doesn't wait.
  @objc private func closePressed() {
    if closing { return leave() }
    closing = true
    web?.evaluateJavaScript("document.getElementById('close').click()") { _, _ in }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.leave() }
  }

  /// The page ends at once, also while the app is in the background.
  func leave(then next: @escaping () -> Void = {}) {
    web?.removeFromSuperview()
    web = nil
    guard presentingViewController != nil, !isBeingDismissed else { return next() }
    let seen = UIApplication.shared.applicationState == .active
    dismiss(animated: seen, completion: next)
  }

  private func isSite(_ other: URL) -> Bool {
    let port = { (url: URL) in url.port ?? (url.scheme == "https" ? 443 : 80) }
    return other.scheme == url.scheme && other.host == url.host && port(other) == port(url)
  }

  // MARK: Where it may go

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let to = action.request.url, let frame = action.targetFrame, !action.shouldPerformDownload
    else { return decisionHandler(.cancel) }
    if !frame.isMainFrame {
      let fine = ["https", "http", "about", "blob", "data"].contains(to.scheme ?? "")
      return decisionHandler(fine ? .allow : .cancel)
    }
    // Only the page itself can move the whole view: the dashboard's frame is
    // sandboxed. It does so to close, and for a link the person agreed to open.
    if isSite(to), to.path.hasPrefix("/api/dashboards/frame/") { return decisionHandler(.allow) }
    decisionHandler(.cancel)
    if isSite(to) {
      if to.path == "/dashboards/closed" { leave() }
    } else if to.scheme == "https" {
      UIApplication.shared.open(to)
    }
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    let headers = response.response as? HTTPURLResponse
    let disposition = headers?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
    let isFile = disposition.lowercased().hasPrefix("attachment")
    decisionHandler(response.canShowMIMEType && !isFile ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if let now = webView.url, now.scheme != "about", !isSite(now) { leave() }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { leave() }

  // MARK: What it may use

  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for action: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? { nil }

  func webView(
    _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) { decisionHandler(.deny) }
}
