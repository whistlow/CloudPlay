import UIKit
import WebKit
import GameController

/// Forwards page messages without the web view keeping the screen alive.
final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// Xbox full screen, with cloudplay.js added to every Xbox page, the same way the Android app does.
final class WebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private var webView: WKWebView!
    private let gear = UIButton(type: .custom)
    private var streaming = false
    private var padTimer: Timer?
    private var viewHeldFor: TimeInterval = 0
    private var viewHandled = false
    private var refreshQueued = false
    private var lastSize = CGSize.zero
    private var warnedLowPower = false
    private var lastLowPower: Bool?
    // Black-screen recovery
    private var loadWatch: DispatchWorkItem?
    private var loadTries = 0
    private var pageCommitted = false
    private var reloadWhenBack = false
    private var lastRecovery = Date.distantPast

    override var prefersStatusBarHidden: Bool { return true }
    override var prefersHomeIndicatorAutoHidden: Bool { return true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { return .all }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { return .landscape }

    static var safariVersion: String {
        return UIDevice.current.systemVersion.split(separator: ".").prefix(2).joined(separator: ".")
    }

    static var userAgent: String {
        let os = UIDevice.current.systemVersion.replacingOccurrences(of: ".", with: "_")
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "iPad; CPU OS" : "iPhone; CPU iPhone OS"
        return "Mozilla/5.0 (" + device + " " + os + " like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/" +
            safariVersion + " Mobile/15E148 Safari/604.1"
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsPictureInPictureMediaPlayback = false
        // Xbox only supports real browsers, so the page sees Safari's usual name.
        config.applicationNameForUserAgent = "Version/" + Self.safariVersion + " Mobile/15E148 Safari/604.1"
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.userContentController.add(WeakMessageHandler(self), name: "cp")

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        view.addSubview(webView)

        setUpGear()
        installScripts()
        DebugLog.add("app", "===== app opened =====")
        loadStart()
        startControllerWatch()

        NotificationCenter.default.addObserver(self, selector: #selector(appBackground), name: UIScene.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appForeground), name: UIScene.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(powerChanged), name: Notification.Name.NSProcessInfoPowerStateDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(heatChanged), name: ProcessInfo.thermalStateDidChangeNotification, object: nil)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        UIApplication.shared.isIdleTimerDisabled = true
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        powerChanged()
    }

    /// The page goes inside the safe area at the sides and top, so nothing sits under the Dynamic
    /// Island or notch (a 16:9 game still uses the full height). The bottom stays full height: the
    /// home indicator hides while playing. "Use the area around the camera" turns this off.
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let b = view.bounds
        if Prefs.bool("edge_to_edge") {
            webView.frame = b
        } else {
            let i = view.safeAreaInsets
            webView.frame = CGRect(x: i.left, y: i.top, width: max(0, b.width - i.left - i.right), height: max(0, b.height - i.top))
        }
        if b.size != lastSize {
            // On iPhone Duo this is folding or unfolding; the game keeps running and the page re-fits.
            if lastSize != .zero {
                let large = traitCollection.horizontalSizeClass == .regular && traitCollection.verticalSizeClass == .regular
                DebugLog.add("screen", "now \(Int(b.width))x\(Int(b.height)) points, page \(Int(webView.frame.width))x\(Int(webView.frame.height))" + (large ? " (large screen)" : ""))
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.checkPage("the screen changed") }
            }
            lastSize = b.size
        }
        layoutGear()
    }

    // MARK: - Scripts

    private static func resource(_ name: String, _ ext: String) -> String {
        guard let url = Bundle.main.url(forResource: name, withExtension: ext),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return text
    }

    private var startURL: String {
        let s = Prefs.string("start_url").trimmingCharacters(in: .whitespacesAndNewlines)
        if let u = URL(string: s), u.scheme == "https", let host = u.host, host == "xbox.com" || host.hasSuffix(".xbox.com") {
            return s
        }
        return "https://www.xbox.com/en-us/play"
    }

    /// Adds the scripts every Xbox page gets at its very start. Called again after a setting
    /// changes, so the next page load uses it.
    private func installScripts() {
        let ucc = webView.configuration.userContentController
        ucc.removeAllUserScripts()
        let onXbox = "if (/(^|\\.)xbox\\.com$/.test(location.hostname)) {\n"
        let bridge = Self.resource("ios-bridge", "js")
        let main = onXbox + "window.__CP_CFG=" + Prefs.json(Prefs.config(startUrl: startURL)) + ";\n" +
            Self.resource("cloudplay", "js") + "\n}\n"
        ucc.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.addUserScript(WKUserScript(source: main, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if Prefs.string("engine") == "betterxcloud" {
            let flags: [String: Any] = ["CheckForUpdate": false,
                                        "DeviceInfo": ["deviceType": "unknown", "userAgent": Self.userAgent]]
            let bx = "\"use strict\";\n" +
                "if (window.top !== window) throw 'skip-frame';\n" +
                "if (!/(^|\\.)xbox\\.com$/.test(location.hostname)) throw 'skip-host';\n" +
                "if (window.__cpPureRemote) throw 'skip-remote-play';\n" +
                "function __cpAppendRoot(el) {\n" +
                "  if (document.documentElement) return document.documentElement.appendChild(el);\n" +
                "  new MutationObserver(function (m, o) {\n" +
                "    if (document.documentElement) { o.disconnect(); document.documentElement.appendChild(el); }\n" +
                "  }).observe(document, { childList: true });\n" +
                "  return el;\n" +
                "}\n" +
                "window.BX_FLAGS=" + Prefs.json(flags) + ";\n" +
                Self.resource("better-xcloud.user", "js") + "\n;window.__bxMainOk = true;"
            ucc.addUserScript(WKUserScript(source: bx, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
    }

    private func scheduleScriptRefresh() {
        if refreshQueued { return }
        refreshQueued = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            self?.refreshQueued = false
            self?.installScripts()
        }
    }

    private func loadStart() {
        if let url = URL(string: startURL) {
            webView.load(URLRequest(url: url))
        }
    }

    private func run(_ js: String) {
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - Messages from the page (window.CloudPlayNative in ios-bridge.js)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        let host = message.frameInfo.securityOrigin.host
        guard host == "xbox.com" || host.hasSuffix(".xbox.com") else { return }
        guard let body = message.body as? [String: Any], let kind = body["k"] as? String else { return }
        switch kind {
        case "log":
            DebugLog.add(body["t"] as? String ?? "", body["m"] as? String ?? "")
        case "pref":
            if let key = body["key"] as? String, let value = body["value"] as? String {
                Prefs.set(key, value, type: body["type"] as? String ?? "s")
                scheduleScriptRefresh()
                if key == "floating_gear" || key == "settings_button_pos" { updateGear() }
            }
        case "clarity":
            if let preset = body["v"] as? String {
                Prefs.setString("clarity_preset", preset)
                scheduleScriptRefresh()
                run("window.__cpSetVideo && __cpSetVideo(" + Prefs.json(Prefs.videoConfig()) + ")")
            }
        case "regions":
            if let list = body["v"] as? String { Prefs.addRegions(list) }
        case "streaming":
            streaming = body["v"] as? Bool ?? false
            updateGear()
        case "settings":
            showSettings()
        case "debug":
            showDebug()
        case "exit":
            // iPhone apps can't close themselves: go back to the start page instead.
            loadStart()
        default:
            break
        }
    }

    // MARK: - Menu button and controller

    private func setUpGear() {
        let symbol = UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
        gear.setImage(UIImage(systemName: "gearshape.fill", withConfiguration: symbol), for: .normal)
        gear.tintColor = .white
        gear.backgroundColor = UIColor(white: 0.08, alpha: 0.72)
        gear.frame = CGRect(x: 0, y: 0, width: 40, height: 40)
        gear.layer.cornerRadius = 20
        gear.addTarget(self, action: #selector(gearTapped), for: .touchUpInside)
        gear.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(gearHeld(_:))))
        view.addSubview(gear)
        updateGear()
    }

    private func layoutGear() {
        let insets = view.safeAreaInsets
        let size = gear.bounds.size
        let margin: CGFloat = 10
        let pos = Prefs.string("settings_button_pos")
        let x = pos.hasSuffix("left") ? insets.left + margin : view.bounds.width - insets.right - margin - size.width
        let y = pos.hasPrefix("top") ? insets.top + margin : view.bounds.height - insets.bottom - margin - size.height
        gear.frame.origin = CGPoint(x: x, y: y)
    }

    private func updateGear() {
        let mode = Prefs.string("floating_gear")
        gear.isHidden = !(mode == "always" || (mode == "auto" && !streaming))
        gear.alpha = streaming ? 0.35 : 0.9
        layoutGear()
    }

    @objc private func gearTapped() {
        toggleMenu()
    }

    @objc private func gearHeld(_ gesture: UILongPressGestureRecognizer) {
        if gesture.state == .began { showSettings() }
    }

    private func toggleMenu() {
        webView.evaluateJavaScript("window.__cpMenu ? (__cpMenu.toggle(), 'ok') : 'missing'") { [weak self] result, _ in
            if (result as? String) != "ok" { self?.showSettings() }
        }
    }

    /// Holding View on a controller for a second opens the CloudPlay menu, like on Android.
    /// The controller is only read here, never taken over, so the game still gets every press.
    private func startControllerWatch() {
        padTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            self?.checkControllers()
        }
    }

    private func checkControllers() {
        let held = GCController.controllers().contains { $0.extendedGamepad?.buttonOptions?.isPressed == true }
        if !held {
            viewHeldFor = 0
            viewHandled = false
            return
        }
        viewHeldFor += 0.1
        if viewHeldFor >= 1.0 && !viewHandled {
            viewHandled = true
            if presentedViewController == nil { toggleMenu() }
        }
    }

    // MARK: - Screens

    private func showSettings() {
        guard presentedViewController == nil else { return }
        let settings = SettingsViewController()
        settings.onClose = { [weak self] changed in self?.settingsClosed(changed) }
        settings.onAction = { [weak self] action in
            guard action == "clear_data" else { return }
            self?.dismiss(animated: true) { self?.clearData() }
        }
        let nav = UINavigationController(rootViewController: settings)
        nav.modalPresentationStyle = .formSheet
        nav.isModalInPresentation = true
        present(nav, animated: true)
    }

    private func showDebug() {
        guard presentedViewController == nil else { return }
        let nav = UINavigationController(rootViewController: DebugViewController())
        nav.modalPresentationStyle = .formSheet
        present(nav, animated: true)
    }

    private func settingsClosed(_ changed: Bool) {
        guard changed else { return }
        installScripts()
        updateGear()
        view.setNeedsLayout()
        if streaming {
            // Don't drop the game: apply what can change live, the rest applies next time.
            run("window.__cpApplyCfg && __cpApplyCfg(" + Prefs.json(Prefs.config(startUrl: startURL)) + ")")
            run("window.__cpSetVideo && __cpSetVideo(" + Prefs.json(Prefs.videoConfig()) + ")")
        } else {
            webView.reload()
        }
    }

    private func clearData() {
        let store = WKWebsiteDataStore.default()
        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: Date.distantPast) { [weak self] in
            DebugLog.add("app", "signed out and cleared data")
            self?.loadStart()
        }
    }

    // MARK: - Power and heat

    /// In Low Power Mode iOS runs web pages at 30 frames a second, so frame generation can't make 60.
    @objc private func powerChanged() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let low = ProcessInfo.processInfo.isLowPowerModeEnabled
            if low == self.lastLowPower { return }
            let first = self.lastLowPower == nil
            self.lastLowPower = low
            if first && !low { return }
            DebugLog.add(low ? "!power" : "power", low ? "Low Power Mode is on: iOS limits the page to 30 fps, so frame generation can't reach 60" : "Low Power Mode is off")
            if !low { self.warnedLowPower = false }
            if low && !self.warnedLowPower && self.presentedViewController == nil && self.view.window != nil {
                self.warnedLowPower = true
                let alert = UIAlertController(title: "Low Power Mode is on",
                                              message: "iOS limits web pages to 30 frames a second in Low Power Mode, so games can't run at 60 and frame generation can't help. Turn it off in Settings > Battery for smooth play.",
                                              preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default, handler: nil))
                self.present(alert, animated: true)
            }
        }
    }

    @objc private func heatChanged() {
        let state = ProcessInfo.processInfo.thermalState
        let name: String
        switch state {
        case .nominal: name = "normal"
        case .fair: name = "warm"
        case .serious: name = "hot: iOS may slow the phone down"
        case .critical: name = "very hot: iOS is slowing the phone down"
        @unknown default: name = "unknown"
        }
        DebugLog.add(state == .serious || state == .critical ? "!heat" : "heat", "phone is " + name)
    }

    // MARK: - App in the background

    @objc private func appBackground() {
        webView.evaluateJavaScript("!!(window.__cpBackground && (__cpBackground(true), true))") { result, _ in
            // The page logs this itself; only log here when it can't.
            if (result as? Bool) != true { DebugLog.add("app", "went to the background (page not running)") }
        }
    }

    @objc private func appForeground() {
        if reloadWhenBack {
            reloadWhenBack = false
            DebugLog.add("!app", "iOS closed the page while the app was away, loading it again")
            reloadPage()
            return
        }
        webView.evaluateJavaScript("!!(window.__cpBackground && (__cpBackground(false), true))") { result, _ in
            if (result as? Bool) != true { DebugLog.add("app", "back on screen (page not running)") }
        }
        run("window.__cpApplyCfg && __cpApplyCfg(" + Prefs.json(Prefs.config(startUrl: startURL)) + ")")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in self?.checkPage("coming back") }
    }

    // MARK: - Black-screen recovery

    private var inBackground: Bool {
        return view.window?.windowScene?.activationState == .background
    }

    /// Loads the page again: the current page if there is one, otherwise the start page.
    private func reloadPage() {
        lastRecovery = Date()
        if webView.url == nil || webView.url?.absoluteString == "about:blank" { loadStart() } else { webView.reload() }
    }

    /// Makes sure the page is alive and showing something. If it doesn't answer, or it finished loading
    /// with nothing on it, load it again (at most once every 30 seconds so it can't loop).
    private func checkPage(_ why: String) {
        guard !inBackground else { return }
        if webView.url == nil {
            DebugLog.add("!page", "no page after " + why + ", loading Xbox again")
            lastRecovery = Date()
            loadStart()
            return
        }
        if webView.isLoading { return }
        var answered = false
        webView.evaluateJavaScript("document.readyState + '|' + (document.body ? document.body.childElementCount : -1)") { [weak self] result, error in
            answered = true
            guard let self = self else { return }
            let state = result as? String ?? ""
            if let error = error {
                self.recover("page was blank after " + why + " (" + (error as NSError).localizedDescription + ")")
            } else if state == "complete|0" || state == "complete|-1" {
                self.recover("page was blank after " + why)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            if !answered { self?.recover("page not responding after " + why) }
        }
    }

    private func recover(_ why: String) {
        guard Date().timeIntervalSince(lastRecovery) > 30 else {
            DebugLog.add("!page", why + " (just reloaded, waiting)")
            return
        }
        DebugLog.add("!page", why + ", reloading")
        reloadPage()
    }

    /// If Xbox doesn't answer at all, try again instead of sitting on a black screen.
    private func watchLoad() {
        loadWatch?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self = self, !self.pageCommitted else { return }
            if self.inBackground { self.reloadWhenBack = true; return }
            self.loadTries += 1
            let host = self.webView.url?.host ?? "Xbox"
            if self.loadTries <= 2 {
                DebugLog.add("!load", host + " didn't answer in 20 seconds, trying again (\(self.loadTries) of 2)")
                self.webView.stopLoading()
                self.lastRecovery = Date()
                if let url = self.webView.url, url.absoluteString != "about:blank" { self.webView.load(URLRequest(url: url)) } else { self.loadStart() }
            } else {
                DebugLog.add("!load", host + " still isn't answering")
                self.loadTries = 0
                self.showLoadProblem("Xbox isn't answering. Check your internet connection and try again.")
            }
        }
        loadWatch = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: item)
    }

    private func showLoadProblem(_ message: String) {
        let alert = UIAlertController(title: "Couldn't open Xbox", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Try again", style: .default) { [weak self] _ in self?.loadStart() })
        alert.addAction(UIAlertAction(title: "Debug log", style: .default) { [weak self] _ in self?.showDebug() })
        if presentedViewController == nil { present(alert, animated: true) }
    }

    // MARK: - Navigation

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
            decisionHandler(.allow)
            return
        }
        if ["http", "https", "about", "blob", "data"].contains(scheme) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if let url = webView.url { DebugLog.add("load", "page started " + (url.host ?? "") + url.path) }
        pageCommitted = false
        watchLoad()
    }

    func webView(_ webView: WKWebView, didReceiveServerRedirectForProvisionalNavigation navigation: WKNavigation!) {
        if let host = webView.url?.host { DebugLog.add("load", "sent on to " + host) }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        pageCommitted = true
        loadWatch?.cancel()
        loadTries = 0
        if let url = webView.url { DebugLog.add("load", "page arrived " + (url.host ?? "") + url.path) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let url = webView.url { DebugLog.add("load", "page finished " + (url.host ?? "") + url.path) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code == NSURLErrorCancelled { return }
        DebugLog.add("!load", "page stopped loading: " + e.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code == NSURLErrorCancelled { return }
        loadWatch?.cancel()
        DebugLog.add("!load", "couldn't open the page: " + e.localizedDescription)
        showLoadProblem(e.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // iOS often closes a web page while its app is in the background. Reloading then can fail,
        // which left a black screen, so wait until the app is back on screen.
        if inBackground {
            reloadWhenBack = true
            return
        }
        DebugLog.add("!app", "the page stopped (out of memory?), reloading")
        reloadPage()
    }

    // Links that open a new window open here instead.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            webView.load(URLRequest(url: url))
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        if presentedViewController == nil { present(alert, animated: true) } else { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        if presentedViewController == nil { present(alert, animated: true) } else { completionHandler(false) }
    }
}
