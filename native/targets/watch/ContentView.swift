import SwiftUI

struct ContentView: View {
    @EnvironmentObject var sessionManager: WatchSessionManager

    var body: some View {
        NavigationStack {
            VStack {
                Button {
                    sessionManager.cycleMusic()
                } label: {
                    Label("Music: \(sessionManager.musicTitle)", systemImage: "music.note")
                        .font(.caption)
                }
                .disabled(!sessionManager.canCycleMusic)

                Group {
                if sessionManager.receivedFiles.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "arrow.down.to.phone")
                            .font(.largeTitle)
                            .foregroundStyle(.secondary)
                        Text("No recordings yet.")
                            .font(.caption)
                        Text("Open Neville on iPhone. Your recordings and playlist sync here on their own.")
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
                        Button {
                            sessionManager.togglePlaylist()
                        } label: {
                            Label(
                                sessionManager.currentlyPlaying == nil || sessionManager.isPaused ? "Play playlist" : "Pause playlist",
                                systemImage: sessionManager.currentlyPlaying == nil || sessionManager.isPaused ? "play.fill" : "pause.fill"
                            )
                        }
                        ForEach(sessionManager.receivedFiles, id: \.self) { url in
                            Button {
                                sessionManager.play(url)
                            } label: {
                                Text(sessionManager.title(for: url))
                                    .font(.caption)
                                    .lineLimit(2)
                            }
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
            }
            .navigationTitle("Neville")
        }
    }
}

#Preview {
    ContentView()
        .environmentObject(WatchSessionManager.shared)
}
