// Lamp Studio for Mac: a small AppKit shell around the hub.
//
// On launch it starts the bundled hub (Resources/node Resources/lamp-hub.mjs, which serves the web
// app and drives the lamp), waits for http://127.0.0.1:8080/hub.json, then shows the web app in a
// WKWebView. Loopback with the hub's own Origin makes this window the hub's owner. If a hub is
// already running (the .command, or a second copy of the app), it shows that one instead of
// starting another. On quit the hub gets SIGTERM (it disarms the lamp and saves) and up to 3 s.
//
// Once per launch it asks for the administrator password to run smooth-wifi.sh as root, which turns
// AirDrop's awdl0 off while the app runs (its Wi-Fi gaps show as hitches on the lamp). Cancelling
// is fine: the app runs on, and the Lamp menu offers it again.
//
// Built by mac/build.sh with plain swiftc (no Xcode project), signed ad-hoc.
import AppKit
import WebKit

let hubPort = 8080
let hubBase = URL(string: "http://127.0.0.1:\(hubPort)")!
let appName = "Lamp Studio"
let accent = NSColor(srgbRed: 0.93, green: 0.13, blue: 0.16, alpha: 1)

// MARK: - Hub process

final class Hub {
    private(set) var process: Process?
    private(set) var startedByUs = false
    private(set) var friendsLink: String?
    private(set) var pairCode: String?
    private(set) var tail: [String] = []
    var onExit: ((Int32) -> Void)?
    private var partial = ""
    private let logHandle: FileHandle?
    let logURL: URL

    init() {
        let logs = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Logs/\(appName)", isDirectory: true)
        try? FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true)
        logURL = logs.appendingPathComponent("hub.log")
        if let size = (try? FileManager.default.attributesOfItem(atPath: logURL.path)[.size] as? NSNumber)?.intValue, size > 2_000_000 {
            try? FileManager.default.removeItem(at: logURL)
        }
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
        logHandle = try? FileHandle(forWritingTo: logURL)
        logHandle?.seekToEndOfFile()
    }

    func start() throws {
        guard let res = Bundle.main.resourceURL else { throw NSError(domain: appName, code: 1) }
        let p = Process()
        p.executableURL = res.appendingPathComponent("node")
        p.arguments = [res.appendingPathComponent("lamp-hub.mjs").path, "--port", String(hubPort)]
        p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        var env = ProcessInfo.processInfo.environment
        env["NODE_ENV"] = "production"
        env["NO_COLOR"] = "1"
        p.environment = env
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            DispatchQueue.main.async { self?.consume(data) }
        }
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.write("[app] hub exited with status \(proc.terminationStatus)\n")
                self.onExit?(proc.terminationStatus)
            }
        }
        write("[app] starting hub \(Date())\n")
        try p.run()
        process = p
        startedByUs = true
    }

    /// SIGTERM, then up to `timeout` seconds for the hub to disarm the lamp, save and exit.
    func stop(timeout: TimeInterval = 3) {
        guard let p = process, p.isRunning else { return }
        p.terminationHandler = nil
        p.terminate()
        let deadline = Date().addingTimeInterval(timeout)
        while p.isRunning && Date() < deadline {
            usleep(50_000)
        }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
        logHandle?.synchronizeFile()
    }

    private func write(_ text: String) {
        if let data = text.data(using: .utf8) { logHandle?.write(data) }
    }

    private func consume(_ data: Data) {
        logHandle?.write(data)
        guard let text = String(data: data, encoding: .utf8) else { return }
        partial += text
        var lines = partial.components(separatedBy: "\n")
        partial = lines.removeLast()
        for raw in lines {
            let line = stripAnsi(raw)
            if line.isEmpty { continue }
            tail.append(line)
            if tail.count > 12 { tail.removeFirst(tail.count - 12) }
            parse(line)
        }
    }

    private func stripAnsi(_ s: String) -> String {
        s.replacingOccurrences(of: "\u{1B}\\[[0-9;]*m", with: "", options: .regularExpression)
    }

    /// "Lamp hub running. Open http://name.local:8080 or http://192.168.1.5:8080" and "Pairing code: 123456".
    private func parse(_ line: String) {
        if line.hasPrefix("Lamp hub running.") {
            let links = line.components(separatedBy: " ").filter { $0.hasPrefix("http://") }
            friendsLink = links.first { $0.range(of: #"^http://\d+\.\d+\.\d+\.\d+"#, options: .regularExpression) != nil } ?? links.first
        } else if line.hasPrefix("Pairing code: ") {
            pairCode = String(line.dropFirst("Pairing code: ".count)).trimmingCharacters(in: .whitespaces)
        }
    }
}

/// Asks the hub for /hub.json; `done(true)` when it answers.
func probeHub(_ done: @escaping (Bool) -> Void) {
    var req = URLRequest(url: hubBase.appendingPathComponent("hub.json"))
    req.timeoutInterval = 1
    req.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: req) { _, response, _ in
        let ok = (response as? HTTPURLResponse)?.statusCode == 200
        DispatchQueue.main.async { done(ok) }
    }.resume()
}

// MARK: - Starting screen (dark, with the red lamp glow)

final class StartingView: NSView {
    let label = NSTextField(labelWithString: "Starting")
    let detail = NSTextField(wrappingLabelWithString: "")
    let retry = NSButton(title: "Try again", target: nil, action: nil)
    let logButton = NSButton(title: "Show log", target: nil, action: nil)
    private let glow = CAGradientLayer()

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.backgroundColor = NSColor(srgbRed: 0.04, green: 0.03, blue: 0.035, alpha: 1).cgColor
        glow.type = .radial
        glow.colors = [accent.withAlphaComponent(0.55).cgColor, accent.withAlphaComponent(0.12).cgColor, NSColor.clear.cgColor]
        glow.locations = [0, 0.45, 1]
        glow.startPoint = CGPoint(x: 0.5, y: 0.5)
        glow.endPoint = CGPoint(x: 1, y: 1)
        layer?.addSublayer(glow)

        label.font = NSFont.systemFont(ofSize: 22, weight: .semibold)
        label.textColor = NSColor.white.withAlphaComponent(0.92)
        label.alignment = .center
        detail.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        detail.textColor = NSColor.white.withAlphaComponent(0.6)
        detail.alignment = .center
        detail.maximumNumberOfLines = 8
        retry.bezelStyle = .rounded
        retry.isHidden = true
        logButton.bezelStyle = .rounded
        logButton.isHidden = true

        let stack = NSStackView(views: [label, detail, retry, logButton])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, multiplier: 0.8),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        let size = max(bounds.width, bounds.height) * 1.1
        glow.frame = CGRect(x: bounds.midX - size / 2, y: bounds.midY - size / 2 - bounds.height * 0.15, width: size, height: size)
    }

    func showFailure(_ lines: [String]) {
        label.stringValue = "The lamp hub did not start"
        detail.stringValue = lines.suffix(6).joined(separator: "\n")
        retry.isHidden = false
        logButton.isHidden = false
    }

    func showStarting() {
        label.stringValue = "Starting"
        detail.stringValue = ""
        retry.isHidden = true
        logButton.isHidden = true
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
    let hub = Hub()
    var window: NSWindow!
    var webView: WKWebView!
    var starting: StartingView!
    var pollDeadline = Date()
    var smoothAsked = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        buildMenu()
        buildWindow()
        begin()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        hub.stop()
        return .terminateNow
    }

    // MARK: Window

    private func buildWindow() {
        let frame = NSRect(x: 0, y: 0, width: 1180, height: 820)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = appName
        window.minSize = NSSize(width: 420, height: 600)
        window.backgroundColor = NSColor(srgbRed: 0.04, green: 0.03, blue: 0.035, alpha: 1)
        window.titlebarAppearsTransparent = true
        window.setFrameAutosaveName("LampStudioMain")
        if !window.setFrameUsingName("LampStudioMain") { window.center() }

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.websiteDataStore = .default()
        webView = WKWebView(frame: frame, configuration: config)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.allowsBackForwardNavigationGestures = false
        webView.autoresizingMask = [.width, .height]

        starting = StartingView(frame: frame)
        starting.autoresizingMask = [.width, .height]
        starting.retry.target = self
        starting.retry.action = #selector(retry)
        starting.logButton.target = self
        starting.logButton.action = #selector(showLog)

        let content = NSView(frame: frame)
        content.addSubview(webView)
        content.addSubview(starting)
        window.contentView = content
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // MARK: Hub lifecycle

    private func begin() {
        starting.showStarting()
        starting.isHidden = false
        probeHub { [weak self] running in
            guard let self = self else { return }
            if running {
                self.showApp()
            } else {
                self.startHub()
            }
        }
    }

    private func startHub() {
        hub.onExit = { [weak self] status in
            guard let self = self, self.starting.isHidden == false || status != 0 else { return }
            self.starting.isHidden = false
            self.starting.showFailure(self.hub.tail + ["exit status \(status)"])
        }
        do {
            try hub.start()
        } catch {
            starting.showFailure(["could not start node: \(error.localizedDescription)"])
            return
        }
        pollDeadline = Date().addingTimeInterval(15)
        poll()
    }

    private func poll() {
        probeHub { [weak self] running in
            guard let self = self else { return }
            if running {
                self.showApp()
            } else if let p = self.hub.process, !p.isRunning {
                return // onExit shows the failure
            } else if Date() > self.pollDeadline {
                self.starting.showFailure(self.hub.tail + ["no answer from the hub after 15 s"])
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.poll() }
            }
        }
    }

    private func showApp() {
        webView.load(URLRequest(url: hubBase))
        if !smoothAsked {
            smoothAsked = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.smoothWifi(interactive: false) }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        starting.isHidden = true
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        starting.isHidden = false
        starting.showFailure(["the page did not load: \(error.localizedDescription)"])
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFail: navigation, withError: error)
    }

    @objc func retry() {
        if let p = hub.process, p.isRunning { hub.stop() }
        begin()
    }

    // MARK: WKUIDelegate: alerts and new windows from the web app

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Links away from the hub open in the default browser; the app stays on the hub.
        if let url = navigationAction.request.url, let host = url.host, navigationAction.navigationType == .linkActivated, host != hubBase.host {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: Menu

    private func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)

        let lampItem = NSMenuItem()
        let lamp = NSMenu(title: "Lamp")
        lamp.addItem(withTitle: "Copy Link for Friends", action: #selector(copyFriendsLink), keyEquivalent: "l")
        lamp.addItem(withTitle: "Show Pairing Code", action: #selector(showPairCode), keyEquivalent: "")
        lamp.addItem(withTitle: "Open in Browser", action: #selector(openInBrowser), keyEquivalent: "")
        lamp.addItem(.separator())
        lamp.addItem(withTitle: "Smooth Wi-Fi (turn AirDrop off while running)", action: #selector(smoothWifiMenu), keyEquivalent: "")
        lamp.addItem(.separator())
        lamp.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r")
        lamp.addItem(withTitle: "Show Hub Log", action: #selector(showLog), keyEquivalent: "")
        lampItem.submenu = lamp
        main.addItem(lampItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowItem.submenu = windowMenu
        main.addItem(windowItem)
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = main
    }

    @objc func copyFriendsLink() {
        let link = hub.friendsLink ?? lanLink()
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(link, forType: .string)
        notify("Link copied", "\(link)\nAnyone on your Wi-Fi can open it.")
    }

    @objc func showPairCode() {
        if let code = hub.pairCode {
            notify("Pairing code", "\(code)\nType it on a phone or browser to make it the owner.")
        } else if !hub.startedByUs {
            notify("Pairing code", "The hub was started outside this app: its code is in that Terminal window.")
        } else {
            notify("Pairing code", "Not printed yet. Try again in a moment.")
        }
    }

    @objc func openInBrowser() {
        NSWorkspace.shared.open(URL(string: hub.friendsLink ?? lanLink()) ?? hubBase)
    }

    @objc func reload() {
        webView.reload()
    }

    @objc func showLog() {
        NSWorkspace.shared.open(hub.logURL)
    }

    @objc func smoothWifiMenu() {
        smoothWifi(interactive: true)
    }

    /// The Mac's Wi-Fi address as a link, when the hub has not printed one (yet).
    private func lanLink() -> String {
        var addr: String?
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        if getifaddrs(&ifaddr) == 0 {
            var p = ifaddr
            while let cur = p {
                let flags = Int32(cur.pointee.ifa_flags)
                if let sa = cur.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET), (flags & IFF_LOOPBACK) == 0, (flags & IFF_UP) != 0 {
                    var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                    if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                        let name = String(cString: host)
                        let ifname = String(cString: cur.pointee.ifa_name)
                        if addr == nil || ifname == "en0" { addr = name }
                    }
                }
                p = cur.pointee.ifa_next
            }
            freeifaddrs(ifaddr)
        }
        return "http://\(addr ?? "127.0.0.1"):\(hubPort)"
    }

    private func notify(_ title: String, _ text: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window, completionHandler: nil)
    }

    // MARK: Smooth Wi-Fi (awdl0 off while the app runs)

    private func awdlIsUp() -> Bool {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/sbin/ifconfig")
        p.arguments = ["awdl0"]
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return false }
        p.waitUntilExit()
        let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        return out.range(of: #"flags=[0-9a-fA-F]+<UP[,>]"#, options: .regularExpression) != nil
    }

    private func smoothWifi(interactive: Bool) {
        guard let script = Bundle.main.resourceURL?.appendingPathComponent("smooth-wifi.sh").path else { return }
        if !awdlIsUp() {
            if interactive { notify("Smooth Wi-Fi", "AirDrop's Wi-Fi scanning is already off.") }
            return
        }
        // One macOS password dialog; the helper runs in the background as root until this app quits.
        let shell = "nohup /bin/bash '\(script.replacingOccurrences(of: "'", with: "'\\''"))' \(ProcessInfo.processInfo.processIdentifier) >/dev/null 2>&1 &"
        let apple = "do shell script \"\(shell.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\""))\" with administrator privileges with prompt \"Lamp Studio turns off AirDrop's Wi-Fi scanning while it runs so the lamp stays smooth.\""
        DispatchQueue.global().async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            p.arguments = ["-e", apple]
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            do {
                try p.run()
                p.waitUntilExit()
            } catch {
                return
            }
            if interactive {
                let ok = p.terminationStatus == 0
                DispatchQueue.main.async {
                    self.notify("Smooth Wi-Fi", ok ? "AirDrop's Wi-Fi scanning is off until you quit." : "Not changed. The lamp may stutter while AirDrop scans.")
                }
            }
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
