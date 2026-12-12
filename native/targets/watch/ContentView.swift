import SwiftUI

struct ContentView: View {
    @EnvironmentObject var sessionManager: WatchSessionManager

    var body: some View {
        NavigationStack {
            Group {
                if sessionManager.receivedFiles.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "arrow.down.to.phone")
                            .font(.largeTitle)
                            .foregroundStyle(.secondary)
                        Text("No recordings yet.")
                            .font(.caption)
                        Text("Open Neville on iPhone. Your newest recording syncs here on its own.")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        if !sessionManager.status.isEmpty {
                            Text(sessionManager.status)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                        }
                    }
                } else {
                    List {
                        ForEach(sessionManager.receivedFiles, id: \.self) { url in
                            Button {
                                sessionManager.toggle(url: url)
                            } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: sessionManager.currentlyPlaying == url ? "pause.fill" : "play.fill")
                                        .font(.body)
                                        .foregroundStyle(.primary)
                                    Text(sessionManager.title(for: url))
                                        .font(.caption)
                                        .lineLimit(2)
                                }
                            }
                            .buttonStyle(.plain)
                            .listRowBackground(
                                sessionManager.currentlyPlaying == url
                                    ? Color.accentColor.opacity(0.2)
                                    : Color.clear
                            )
                        }
                        if !sessionManager.status.isEmpty {
                            Text(sessionManager.status)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                                .listRowBackground(Color.clear)
                        }
                    }
                }
            }
            .navigationTitle("Neville")
        }
    }
}

#Preview {
    ContentView()
        .environmentObject(WatchSessionManager.shared)
}
