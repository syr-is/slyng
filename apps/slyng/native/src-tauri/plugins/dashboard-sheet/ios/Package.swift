// swift-tools-version:5.5

import PackageDescription

let package = Package(
  name: "tauri-plugin-dashboard-sheet",
  platforms: [.iOS(.v15)],
  products: [
    .library(
      name: "tauri-plugin-dashboard-sheet",
      type: .static,
      targets: ["tauri-plugin-dashboard-sheet"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-dashboard-sheet",
      dependencies: [.byName(name: "Tauri")],
      path: "Sources")
  ]
)
