import Foundation
import WatchConnectivity
import AVFoundation

/// Receives audio files from the paired iPhone via WCSession and plays them with AVAudioPlayer.
final class WatchSessionManager: NSObject, ObservableObject {
    static let shared = WatchSessionManager()

    @Published var receivedFiles: [URL] = []
    @Published var currentlyPlaying: URL?
    /// One line for the screen: what the watch is doing, or why playback did not start.
    @Published var status: String = ""

    private var player: AVAudioPlayer?
    private let storageURL: URL
    private let titlesKey = "recordingTitles"

    override init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        storageURL = docs.appendingPathComponent("NevilleRecordings", isDirectory: true)
        super.init()
        try? FileManager.default.createDirectory(at: storageURL, withIntermediateDirectories: true)
        reloadFiles()
        activateSession()
    }

    // MARK: - Titles

    /// The recording's title as the iPhone sent it in the transfer metadata; the file name otherwise.
    func title(for url: URL) -> String {
        titles[url.lastPathComponent] ?? url.deletingPathExtension().lastPathComponent
    }

    private var titles: [String: String] {
        get { (UserDefaults.standard.dictionary(forKey: titlesKey) as? [String: String]) ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: titlesKey) }
    }

    // MARK: - Playback

    func toggle(url: URL) {
        if currentlyPlaying == url {
            stop()
            return
        }
        player?.stop()
        player = nil
        currentlyPlaying = nil

        let session = AVAudioSession.sharedInstance()
        do {
            // .longFormAudio is required on watchOS to route to Bluetooth headphones and keep
            // playback alive when the screen turns off. The watch speaker is not a supported route.
            try session.setCategory(.playback, mode: .default, policy: .longFormAudio, options: [])
        } catch {
            status = "Audio session failed: \(error.localizedDescription)"
            return
        }
        status = "Connecting to headphones…"
        // watchOS long-form activation is asynchronous: when no Bluetooth output is selected the
        // system shows its route picker first, and only the completion tells us whether a route
        // was chosen. A synchronous setActive(true) would throw here and leave playback stopped.
        session.activate(options: []) { [weak self] success, error in
            DispatchQueue.main.async {
                guard let self else { return }
                guard success else {
                    self.status = error?.localizedDescription ?? "No headphones were chosen."
                    return
                }
                do {
                    let p = try AVAudioPlayer(contentsOf: url)
                    p.delegate = self
                    p.play()
                    self.player = p
                    self.currentlyPlaying = url
                    self.status = ""
                } catch {
                    self.status = "Could not play: \(error.localizedDescription)"
                }
            }
        }
    }

    private func stop() {
        player?.stop()
        player = nil
        currentlyPlaying = nil
        status = ""
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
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

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let name = userInfo["removeFile"] as? String else { return }
        let dest = storageURL.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: dest)
        DispatchQueue.main.async {
            var t = self.titles
            t.removeValue(forKey: name)
            self.titles = t
            self.reloadFiles()
            if self.currentlyPlaying?.lastPathComponent == name { self.stop() }
        }
    }

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        // The system deletes file.fileURL when this returns, so the move happens synchronously.
        let name = file.fileURL.lastPathComponent
        let title = file.metadata?["title"] as? String
        let dest = storageURL.appendingPathComponent(name)
        // Stage first, replace second: the bytes land as "<name>.incoming" (reloadFiles ignores that
        // extension), and the old offline copy is swapped out only once the staged move succeeded. A
        // full watch or a failed move keeps the previous copy playable.
        let staged = storageURL.appendingPathComponent(name + ".incoming")
        do {
            try? FileManager.default.removeItem(at: staged)
            try FileManager.default.moveItem(at: file.fileURL, to: staged)
            if FileManager.default.fileExists(atPath: dest.path) {
                _ = try FileManager.default.replaceItemAt(dest, withItemAt: staged)
            } else {
                try FileManager.default.moveItem(at: staged, to: dest)
            }
        } catch {
            try? FileManager.default.removeItem(at: staged)
            // The phone's didFinish only means the system delivered the bytes. Tell the phone the watch
            // could not keep them, so its sync marks the transfer failed instead of delivered.
            session.transferUserInfo(["receiveFailed": name, "error": error.localizedDescription])
            DispatchQueue.main.async {
                self.status = "Could not save “\(title ?? name)”: \(error.localizedDescription)"
            }
            return
        }
        DispatchQueue.main.async {
            if let title, !title.isEmpty {
                var t = self.titles
                t[name] = title
                self.titles = t
            }
            self.reloadFiles()
            self.status = "Received “\(title ?? name)”"
        }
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
