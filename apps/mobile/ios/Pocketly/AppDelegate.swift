import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    window = UIWindow(frame: UIScreen.main.bounds)

    factory.startReactNative(
      withModuleName: "Pocketly",
      in: window,
      launchOptions: launchOptions
    )

    return true
  }

  // FR-LOCK-03: iOS takes the app-switcher snapshot after the app resigns active, before JS can
  // draw anything. Cover the window natively (the theme's background) until it's active again.
  private var privacyCover: UIView?

  func applicationWillResignActive(_ application: UIApplication) {
    guard let window = window, privacyCover == nil else { return }
    let cover = UIView(frame: window.bounds)
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    cover.backgroundColor = pocketlyBackground
    window.addSubview(cover)
    privacyCover = cover
  }

  func applicationDidBecomeActive(_ application: UIApplication) {
    privacyCover?.removeFromSuperview()
    privacyCover = nil
  }

  // pocketly://dev/... developer links (ADR-0008) → React Native's Linking.
  func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    RCTLinkingManager.application(app, open: url, options: options)
  }
}

/// ADR-0023: the theme's background, light or dark with the system (Images.xcassets/LaunchBackground,
/// = colors.background in src/theme/tokens.ts). The launch screen, the root view and the covers use it.
let pocketlyBackground = UIColor(named: "LaunchBackground")
  ?? UIColor(red: 0x09 / 255.0, green: 0x0D / 255.0, blue: 0x16 / 255.0, alpha: 1)

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  // Between the launch screen and React Native's first frame the root view shows: same color, no flash.
  override func customize(_ rootView: RCTRootView) {
    super.customize(rootView)
    rootView.backgroundColor = pocketlyBackground
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
