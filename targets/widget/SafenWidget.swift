import SwiftUI
import WidgetKit

private enum SafenLinks {
    static let home = URL(string: "safen://")!
    static let contacts = URL(string: "safen://contacts")!
    static let updates = URL(string: "safen://updates")!
    static let report = URL(string: "safen://report")!
}

private enum SafenPalette {
    static let forestTop = Color(red: 10/255, green: 70/255, blue: 39/255)      // #0A4627
    static let forestBottom = Color(red: 4/255, green: 35/255, blue: 19/255)   // #042313
    static let forestBorder = Color(red: 30/255, green: 107/255, blue: 66/255) // #1E6B42
    static let mint = Color(red: 209/255, green: 239/255, blue: 224/255)       // #D1EFE0
    static let statusDot = Color(red: 52/255, green: 211/255, blue: 153/255)   // #34D399
    static let sosRed = Color(red: 224/255, green: 43/255, blue: 43/255)       // #E02B2B
}

struct SafenEntry: TimelineEntry {
    let date: Date
}

struct SafenProvider: TimelineProvider {
    func placeholder(in context: Context) -> SafenEntry {
        SafenEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (SafenEntry) -> Void) {
        completion(SafenEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SafenEntry>) -> Void) {
        let entry = SafenEntry(date: Date())
        let nextRefresh = Calendar.current.date(byAdding: .hour, value: 6, to: Date()) ?? Date()
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }
}

private var safenBackgroundGradient: LinearGradient {
    LinearGradient(
        colors: [SafenPalette.forestTop, SafenPalette.forestBottom],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
}

private struct QuickActionTile: View {
    let label: String
    let systemImage: String
    let destination: URL

    var body: some View {
        Link(destination: destination) {
            HStack(spacing: 5) {
                Image(systemName: systemImage)
                    .font(.system(size: 11, weight: .semibold))
                Text(label)
                    .font(.system(size: 12, weight: .bold))
                    .lineLimit(1)
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 9)
            .background(Color.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .stroke(Color.white.opacity(0.16), lineWidth: 1)
            )
        }
    }
}

struct SafenWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: SafenEntry

    var body: some View {
        switch family {
        case .systemSmall:
            smallHomeView
        case .systemMedium:
            mediumHomeView
        case .accessoryRectangular:
            lockRectangularView
        case .accessoryCircular:
            lockCircularView
        case .accessoryInline:
            lockInlineView
        default:
            smallHomeView
        }
    }

    private var smallHomeView: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 5) {
                Circle()
                    .fill(SafenPalette.statusDot)
                    .frame(width: 6, height: 6)
                Text("SAFEN")
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.8)
                    .foregroundStyle(SafenPalette.mint)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(SafenPalette.mint.opacity(0.14), in: Capsule())

            Spacer()

            VStack(alignment: .leading, spacing: 2) {
                Text("Protected")
                    .font(.system(size: 17, weight: .heavy, design: .rounded))
                    .foregroundStyle(.white)
                Text("Quick access ready")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(SafenPalette.mint.opacity(0.88))
            }

            Spacer(minLength: 10)

            HStack {
                Spacer()
                Text("OPEN SOS")
                    .font(.system(size: 12, weight: .heavy))
                    .tracking(0.6)
                    .foregroundStyle(.white)
                Spacer()
            }
            .padding(.vertical, 8)
            .background(SafenPalette.sosRed, in: Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.28), lineWidth: 0.75))
        }
        .padding(14)
        .widgetURL(SafenLinks.home)
    }

    private var mediumHomeView: some View {
        VStack(spacing: 14) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(SafenPalette.statusDot)
                            .frame(width: 8, height: 8)
                        Text("SAFEN · Protected")
                            .font(.system(size: 16, weight: .heavy, design: .rounded))
                            .foregroundStyle(.white)
                    }
                    Text("Emergency shield · Ready")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(SafenPalette.mint.opacity(0.88))
                }

                Spacer()

                Link(destination: SafenLinks.home) {
                    Text("SOS")
                        .font(.system(size: 13, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 18)
                        .padding(.vertical, 9)
                        .background(SafenPalette.sosRed, in: Capsule())
                        .overlay(Capsule().stroke(Color.white.opacity(0.28), lineWidth: 0.75))
                }
            }

            HStack(spacing: 8) {
                QuickActionTile(label: "Contacts", systemImage: "person.2.fill", destination: SafenLinks.contacts)
                QuickActionTile(label: "Updates", systemImage: "newspaper.fill", destination: SafenLinks.updates)
                QuickActionTile(label: "Report", systemImage: "exclamationmark.triangle.fill", destination: SafenLinks.report)
            }
        }
        .padding(16)
        .widgetURL(SafenLinks.home)
    }

    private var lockRectangularView: some View {
        HStack(spacing: 8) {
            Image(systemName: "shield.checkered")
                .font(.system(size: 20, weight: .semibold))
            VStack(alignment: .leading, spacing: 1) {
                Text("SAFEN · SOS Ready")
                    .font(.system(size: 13, weight: .bold))
                Text("Tap to unlock & open")
                    .font(.system(size: 11))
                    .opacity(0.8)
            }
            Spacer()
        }
        .widgetURL(SafenLinks.home)
    }

    private var lockCircularView: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 1) {
                Image(systemName: "shield.fill")
                    .font(.system(size: 14, weight: .bold))
                Text("SOS")
                    .font(.system(size: 10, weight: .heavy))
            }
        }
        .widgetURL(SafenLinks.home)
    }

    private var lockInlineView: some View {
        Label("SAFEN · SOS Ready", systemImage: "shield.fill")
            .widgetURL(SafenLinks.home)
    }
}

struct SafenWidget: Widget {
    let kind = "SafenWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SafenProvider()) { entry in
            if #available(iOS 17.0, *) {
                SafenWidgetEntryView(entry: entry)
                    .containerBackground(for: .widget) {
                        safenBackgroundGradient
                    }
            } else {
                SafenWidgetEntryView(entry: entry)
                    .background(safenBackgroundGradient)
            }
        }
        .configurationDisplayName("SAFEN Safety")
        .description("Quick access to SOS, trusted contacts, local updates, and reporting.")
        .supportedFamilies([
            .systemSmall,
            .systemMedium,
            .accessoryRectangular,
            .accessoryCircular,
            .accessoryInline,
        ])
    }
}
