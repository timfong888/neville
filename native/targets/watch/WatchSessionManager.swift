import Foundation
import WatchConnectivity
import AVFoundation

/// Receives audio files from the paired iPhone via WCSession and plays them with AVAudioPlayer.
final class WatchSessionManager: NSObject, ObservableObject {
    static let shared = WatchSessionManager()

    @Published var receivedFiles: [URL] = []
    @Published var currentlyPlaying: URL?

    private var player: AVAudioPlayer?
    private let storageURL: URL

    override init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        storageURL = docs.appendingPathComponent("NevilleRecordings", isDirectory: true)
        super.init()
        try? FileManager.default.createDirectory(at: storageURL, withIntermediateDirectories: true)
        reloadFiles()
        activateSession()
    }

    // MARK: - Playback

    func toggle(url: URL) {
        if currentlyPlaying == url {
            player?.stop()
            player = nil
            currentlyPlaying = nil
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            return
        }
        player?.stop()
        do {
            // .longFormAudio route-sharing is required on watchOS to route to Bluetooth
            // headphones and keep playback alive when the screen turns off.
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, routeSharingPolicy: .longFormAudio)
            try AVAudioSession.sharedInstance().setActive(true)
            player = try AVAudioPlayer(contentsOf: url)
            player?.delegate = self
            player?.play()
            currentlyPlaying = url
        } catch {
            player = nil
            currentlyPlaying = nil
        }
    }

    // MARK: - Private helpers

    private func activateSession() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func reloadFiles() {
        let contents = (try? FileManager.default.contentsOfDirectory(
            at: storageURL,
            includingPropertiesForKeys: [.contentModificationDateKey]
        )) ?? []
        let audioExts: Set<String> = ["m4a", "mp3", "wav", "caf", "aac"]
        receivedFiles = contents
            .filter { audioExts.contains($0.pathExtension.lowercased()) }
            .sorted {
                let a = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
                let b = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
                return a > b
            }
    }
}

// MARK: - WCSessionDelegate

extension WatchSessionManager: WCSessionDelegate {
    func session(_ session: WCSession,
                 activationDidCompleteWith activationState: WCSessionActivationState,
                 error: Error?) {}

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        let dest = storageURL.appendingPathComponent(file.fileURL.lastPathComponent)
        try? FileManager.default.removeItem(at: dest)
        try? FileManager.default.moveItem(at: file.fileURL, to: dest)
        DispatchQueue.main.async { self.reloadFiles() }
    }
}

// MARK: - AVAudioPlayerDelegate

extension WatchSessionManager: AVAudioPlayerDelegate {
    func audioPlayerDidFinishPlaying(_: AVAudioPlayer, successfully _: Bool) {
        DispatchQueue.main.async {
            self.player = nil
            self.currentlyPlaying = nil
        }
    }
}
