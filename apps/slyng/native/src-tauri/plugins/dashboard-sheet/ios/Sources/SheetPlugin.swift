import SwiftRs
import Tauri
import UIKit
import WebKit

struct OpenArgs: Decodable {
  let url: String
  let domain: String
  let dark: Bool
}

class SheetPlugin: Plugin {
  private weak var sheet: DashboardSheet?

  @objc public func open(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OpenArgs.self)
    guard let url = URL(string: args.url) else { return invoke.reject("Not an address") }
    DispatchQueue.main.async {
      self.closeSheet {
        // With something else on top, such as a file picker, this would never answer.
        guard let app = self.manager.viewController, app.presentedViewController == nil
        else { return invoke.reject("Something else is open") }
        let sheet = DashboardSheet(url: url, domain: args.domain, dark: args.dark)
        self.sheet = sheet
        app.present(sheet, animated: true) { invoke.resolve() }
      }
    }
  }

  @objc public func close(_ invoke: Invoke) {
    DispatchQueue.main.async {
      self.closeSheet { invoke.resolve() }
    }
  }

  private func closeSheet(then next: @escaping () -> Void) {
    guard let sheet = sheet else { return next() }
    sheet.leave(then: next)
  }
}

@_cdecl("init_plugin_dashboard_sheet")
func initPlugin() -> Plugin {
  return SheetPlugin()
}
