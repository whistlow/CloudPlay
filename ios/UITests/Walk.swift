// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Walks through the app in a simulator with stand-in PS5s on the Mac, and takes pictures. 127.0.0.1 plays the
// home network and 100.64.0.5, an alias of lo0, plays Tailscale. See .github/workflows/remoteplay5-ios.yml.

import XCTest

final class Walk: XCTestCase {
    private let app = XCUIApplication()
    private let out = ProcessInfo.processInfo.environment["SHOTS"] ?? "/tmp/shots"

    private func shot(_ name: String) {
        Thread.sleep(forTimeInterval: 0.8)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
    }

    private func element(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func see(_ text: String, _ wait: TimeInterval = 20, line: UInt = #line) {
        if !element(text).waitForExistence(timeout: wait) {
            shot("fail-line-\(line)")
            XCTFail("does not see \"\(text)\"", line: line)
        }
    }

    private func tap(_ text: String, line: UInt = #line) {
        let b = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", text)).firstMatch
        if !b.waitForExistence(timeout: 20) {
            shot("fail-line-\(line)")
            return XCTFail("no button \"\(text)\"", line: line)
        }
        b.tap()
    }

    /// Where it sits differs: an iPhone Duo keeps it beside the screen's content, not in a bar.
    private func back(line: UInt = #line) {
        let all = [app.buttons["BackButton"], app.buttons["Back"], app.navigationBars.buttons.firstMatch]
        guard let b = all.first(where: { $0.waitForExistence(timeout: 3) }) else {
            shot("fail-line-\(line)")
            return XCTFail("no way back: \(app.buttons.allElementsBoundByIndex.map { $0.label })", line: line)
        }
        b.tap()
    }

    /// Tells the script outside to start or stop one of the stand-ins.
    private func tell(_ what: String) {
        FileManager.default.createFile(atPath: "\(out)/do-\(what)", contents: nil)
        Thread.sleep(forTimeInterval: 2)
    }

    func testWalk() {
        continueAfterFailure = true
        app.launch()
        addUIInterruptionMonitor(withDescription: "local network") { alert in
            let allow = alert.buttons["Allow"]
            if allow.exists { allow.tap(); return true }
            return false
        }
        see("Add your PS5")
        shot("01-find")
        let field = app.textFields.firstMatch
        _ = field.waitForExistence(timeout: 10)
        for _ in 0..<3 where !app.keyboards.firstMatch.exists { // near the box's edge, above its text
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: -0.3)).tap()
            _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
        }
        field.typeText("127.0.0.1\n")
        tap("Use this address")
        see("It doesn't use PSN")
        shot("02-pair")
        tap("Pair")
        see("Ready, on your home network", 30)
        see("Set up for 100.64.0.5")
        shot("03-home")
        tap("Play away from home")
        see("Running at 100.64.0.5")
        tap("Test")
        see("You're set")
        shot("04-away")
        back()
        tap("Settings")
        see("Picture at home")
        shot("05-settings")
        back()
        tell("leave-home")
        see("Ready, away from home", 40)
        shot("06-ready-away")
        tap("Play")
        see("Still connecting", 30)
        see("Another device is already streaming", 80)
        shot("07-in-use")
        tell("hang")
        tap("Reconnect")
        see("Connecting to your PS5", 30)
        shot("08-connecting")
        let leave = app.buttons["Disconnect"]
        if leave.exists { XCTAssertTrue(app.frame.contains(leave.frame), "Disconnect is cut off: \(leave.frame)") }
        tap("Cancel")
        see("Ready, away from home", 30)
        tell("lose")
        see("Can't reach it", 60)
        shot("10-lost")
    }
}
