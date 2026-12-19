// SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
// Colors and building blocks shared by the screens.

import SwiftUI

enum Ink {
    private static func rgb(_ v: UInt32) -> Color {
        Color(.sRGB, red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255)
    }
    static let ground = rgb(0x0A0C10)
    static let raised = rgb(0x151920)
    static let field = rgb(0x1E242E)
    static let line = Color.white.opacity(0.12)
    static let text = rgb(0xF3F5F8)
    static let dim = rgb(0x9AA3B2)
    static let near = rgb(0x7FE0B8)   // at home
    static let far = rgb(0x8FB4FF)    // away from home
    static let lost = rgb(0xFFA583)   // not reachable
}

/// The room behind everything: dark, with a little light from the direction of the console.
struct Backdrop: View {
    var glow: Color = Ink.far
    var body: some View {
        ZStack {
            Ink.ground
            GeometryReader { g in
                RadialGradient(colors: [glow.opacity(0.20), .clear], center: UnitPoint(x: 0.78, y: 0.04),
                               startRadius: 0, endRadius: max(g.size.width, g.size.height) * 0.62)
            }
        }
        .ignoresSafeArea()
        .animation(.easeInOut(duration: 0.8), value: glow)
    }
}

extension View {
    /// Liquid Glass where the system has it.
    @ViewBuilder func panel(interactive: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)
        if #available(iOS 26.0, *) {
            glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            background(Ink.raised, in: shape)
        }
    }

    /// Keeps lines readable on a wide screen.
    func readable() -> some View { frame(maxWidth: 640).frame(maxWidth: .infinity) }
}

struct BigButton: View {
    let title: String
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled
    init(_ title: String, action: @escaping () -> Void) { self.title = title; self.action = action }

    var body: some View {
        let label = Text(title).font(.title3.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 40)
            .foregroundStyle(enabled ? Ink.ground : Ink.dim)
        if #available(iOS 26.0, *) {
            Button(action: action) { label }.buttonStyle(.glassProminent).controlSize(.large).tint(Ink.text)
        } else {
            Button(action: action) { label }.buttonStyle(.borderedProminent).controlSize(.large).tint(Ink.text)
        }
    }
}

struct QuietButton: View {
    let title: String
    var wide = false
    let action: () -> Void
    init(_ title: String, wide: Bool = false, action: @escaping () -> Void) { self.title = title; self.wide = wide; self.action = action }

    var body: some View {
        let label = Text(title).font(.body).frame(maxWidth: wide ? .infinity : nil, minHeight: 30)
        if #available(iOS 26.0, *) {
            Button(action: action) { label }.buttonStyle(.glass).controlSize(.large).tint(Ink.text)
        } else {
            Button(action: action) { label }.buttonStyle(.bordered).controlSize(.large).tint(Ink.text)
        }
    }
}

struct Panel<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10, content: content)
            .frame(maxWidth: .infinity, alignment: .leading).padding(18).panel()
    }
}

/// A line that leads somewhere: what it is, and how it stands.
struct LinkRow: View {
    let title: String
    let detail: String
    var detailColor = Ink.dim
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.body.weight(.medium)).foregroundStyle(Ink.text)
                    Text(detail).font(.subheadline).foregroundStyle(detailColor)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Ink.dim).accessibilityHidden(true)
            }
            .padding(.horizontal, 18).padding(.vertical, 14).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .panel(interactive: true)
    }
}

/// Busy, with words that say with what.
struct Busy: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        HStack(spacing: 12) {
            ProgressView().tint(Ink.far)
            Text(text).foregroundStyle(Ink.text)
        }
    }
}

struct Notice: View {
    let text: String
    var color = Ink.lost
    init(_ text: String, color: Color = Ink.lost) { self.text = text; self.color = color }
    var body: some View {
        Text(text).font(.callout).foregroundStyle(Ink.text).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading).padding(16)
            .background(color.opacity(0.08), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(color.opacity(0.4)))
    }
}

struct Step<Content: View>: View {
    let number: Int
    let title: String
    let done: Bool
    @ViewBuilder let content: () -> Content

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            ZStack {
                Circle().fill(done ? Ink.near : Ink.field)
                if done { Image(systemName: "checkmark").font(.footnote.bold()).foregroundStyle(Ink.ground) }
                else { Text("\(number)").font(.footnote.bold()).foregroundStyle(Ink.text) }
            }
            .frame(width: 28, height: 28)
            .accessibilityLabel(done ? "Done" : "Step \(number)")
            VStack(alignment: .leading, spacing: 10) {
                Text(title).font(.headline).foregroundStyle(Ink.text).padding(.top, 3)
                content()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

extension Text {
    func quiet() -> some View { font(.subheadline).foregroundStyle(Ink.dim).fixedSize(horizontal: false, vertical: true) }
}

/// This phone on the left, the console on the right, and the way between them: straight across the room at
/// home, over the horizon when away, broken when there is none.
struct LinkPicture: View {
    enum Link { case looking, near, far, lost }
    let link: Link
    @Environment(\.accessibilityReduceMotion) private var still

    static func color(_ l: Link) -> Color {
        switch l { case .looking: return Ink.dim; case .near: return Ink.near; case .far: return Ink.far; case .lost: return Ink.lost }
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: still || link == .lost)) { t in
            Way(lift: link == .far ? 1 : 0, link: link,
                phase: still ? 1 : t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: link == .far ? 2.6 : 1.7) / (link == .far ? 2.6 : 1.7))
        }
        .animation(.easeInOut(duration: 0.7), value: link)
        .accessibilityHidden(true)
    }

    private struct Way: View, Animatable {
        var lift: Double
        let link: Link
        let phase: Double
        var animatableData: Double { get { lift } set { lift = newValue } }

        var body: some View {
            Canvas { c, size in
                let base = size.height * 0.72, edge = 12.0
                let phone = CGSize(width: 26, height: 46), box = CGSize(width: 30, height: 66)
                let a = CGPoint(x: edge + phone.width + 12, y: base)
                let b = CGPoint(x: size.width - edge - box.width - 12, y: base)
                let mid = size.width / 2
                let color = LinkPicture.color(link)
                let known = link == .near || link == .far

                // The ground between here and there, seen once it is far
                if lift > 0 {
                    var ground = Path()
                    ground.move(to: CGPoint(x: a.x - 12, y: base + 26))
                    ground.addQuadCurve(to: CGPoint(x: b.x + 12, y: base + 26), control: CGPoint(x: mid, y: base + 26 - size.height * 0.34 * lift))
                    c.stroke(ground, with: .color(.white.opacity(0.16 * lift)), lineWidth: 1.5)
                }
                var way = Path()
                way.move(to: a)
                way.addQuadCurve(to: b, control: CGPoint(x: mid, y: base - size.height * 1.15 * lift))
                c.stroke(way, with: .color(color.opacity(known ? 0.45 : 0.5)), style: StrokeStyle(lineWidth: 2.5, lineCap: .round,
                    dash: known ? [] : [2, 11], dashPhase: link == .looking ? -phase * 26 : 0))
                if known {
                    c.stroke(way.trimmedPath(from: max(0, phase - 0.16), to: phase), with: .color(color), style: StrokeStyle(lineWidth: 3.5, lineCap: .round))
                }

                let ink = GraphicsContext.Shading.color(Ink.text)
                let here = CGRect(origin: CGPoint(x: edge, y: base - phone.height / 2), size: phone)
                c.stroke(Path(roundedRect: here, cornerRadius: 6), with: ink, lineWidth: 2)
                var bar = Path()
                bar.move(to: CGPoint(x: here.minX + phone.width * 0.36, y: here.maxY - 5))
                bar.addLine(to: CGPoint(x: here.minX + phone.width * 0.64, y: here.maxY - 5))
                c.stroke(bar, with: ink, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                let there = CGRect(origin: CGPoint(x: size.width - edge - box.width, y: base - box.height + phone.height / 2), size: box)
                c.stroke(Path(roundedRect: there, cornerRadius: 5), with: ink, lineWidth: 2)
                c.fill(Path(ellipseIn: CGRect(x: there.midX - 3, y: there.minY + 9, width: 6, height: 6)), with: .color(known ? color : Ink.dim))
            }
        }
    }
}
