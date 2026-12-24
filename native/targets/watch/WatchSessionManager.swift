import Foundation
import WatchConnectivity
import AVFoundation

/// Receives audio files from the paired iPhone and plays them offline.
final class WatchSessionManager: NSObject, ObservableObject {
    static let shared = WatchSessionManager()

    @Published var receivedFiles: [URL] = []
    @Published var currentlyPlaying: URL?
    @Published var isPaused = false
    @Published var status: String = ""

    private struct Settings: Codable {
        var loop: String = "all"
        var sessionMode: String = "until-stopped"
        var sessionTarget: Double = 1
        var musicFile: String? = nil
        var musicGain: Float = 1
        // nil means settings have not specified an order; an empty array is intentional.
        var playlist: [String]? = nil

        init() {}

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            loop = try values.decodeIfPresent(String.self, forKey: .loop) ?? "all"
            sessionMode = try values.decodeIfPresent(String.self, forKey: .sessionMode) ?? "until-stopped"
            sessionTarget = try values.decodeIfPresent(Double.self, forKey: .sessionTarget) ?? 1
            musicFile = try values.decodeIfPresent(String.self, forKey: .musicFile)
            musicGain = try values.decodeIfPresent(Float.self, forKey: .musicGain) ?? 1
            playlist = try values.decodeIfPresent([String].self, forKey: .playlist)
        }
    }

    private var player: AVAudioPlayer?
    private var musicPlayer: AVAudioPlayer?
    private let storageURL: URL
    private let musicURL: URL
    private let titlesKey = "recordingTitles"
    private let settingsKey = "watchSettings"
    private var settings: Settings
    private var playbackGeneration = 0
    private var completedLoops = 0
    private var elapsedRecordingTime: TimeInterval = 0
    private var pendingNext: URL?

    override init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        storageURL = docs.appendingPathComponent("NevilleRecordings", isDirectory: true)
        musicURL = docs.appendingPathComponent("NevilleMusic", isDirectory: true)
        if let data = UserDefaults.standard.data(forKey: "watchSettings"),
           let saved = try? JSONDecoder().decode(Settings.self, from: data) {
            settings = saved
        } else {
            settings = Settings()
        }
        super.init()
        try? FileManager.default.createDirectory(at: storageURL, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: musicURL, withIntermediateDirectories: true)
        reloadFiles()
        activateSession()
    }

    func title(for url: URL) -> String {
        titles[url.lastPathComponent] ?? url.deletingPathExtension().lastPathComponent
    }

    private var titles: [String: String] {
        get { (UserDefaults.standard.dictionary(forKey: titlesKey) as? [String: String]) ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: titlesKey) }
    }

    func togglePlaylist() {
        if currentlyPlaying != nil {
            if isPaused {
                isPaused = false
                musicPlayer?.play()
                if let next = pendingNext {
                    scheduleNext(next)
                } else {
                    player?.play()
                }
            } else {
                isPaused = true
                playbackGeneration += 1
                player?.pause()
                musicPlayer?.pause()
            }
            return
        }
        stop()
        guard playlistIsComplete else {
            status = "Waiting for playlist recordings to sync."
            return
        }
        guard let url = receivedFiles.first else { return }
        guard musicIsAvailable else {
            status = "Waiting for background music to sync."
            return
        }
        completedLoops = 0
        elapsedRecordingTime = 0
        let generation = playbackGeneration
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, policy: .longFormAudio, options: [])
        } catch {
            status = "Audio session failed: \(error.localizedDescription)"
            return
        }
        // Long-form activation presents the system output picker when needed.
        status = hasAudioOutput(session) ? "" : "Connect Bluetooth headphones to play."
        session.activate(options: []) { [weak self] success, error in
            DispatchQueue.main.async {
                guard let self, self.playbackGeneration == generation else { return }
                guard success, self.hasAudioOutput(session) else {
                    self.stop()
                    self.status = "Connect Bluetooth headphones to play."
                    return
                }
                guard self.playlistIsComplete, self.receivedFiles.contains(url) else {
                    self.stop()
                    self.status = "Waiting for playlist recordings to sync."
                    return
                }
                guard self.musicIsAvailable else {
                    self.stop()
                    self.status = "Waiting for background music to sync."
                    return
                }
                guard self.startMusic() else {
                    self.stop()
                    self.status = "Could not play background music."
                    return
                }
                self.playRecording(url)
            }
        }
    }

    @discardableResult
    private func playRecording(_ url: URL) -> Bool {
        do {
            let next = try AVAudioPlayer(contentsOf: url)
            next.delegate = self
            guard next.play() else {
                stop()
                status = "Could not start playback."
                return false
            }
            player = next
            currentlyPlaying = url
            status = ""
            return true
        } catch {
            stop()
            status = "Could not play: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    private func startMusic() -> Bool {
        musicPlayer?.stop()
        musicPlayer = nil
        guard let name = settings.musicFile else { return true }
        guard isBasename(name) else { return false }
        do {
            let music = try AVAudioPlayer(contentsOf: musicURL.appendingPathComponent(name))
            music.numberOfLoops = -1
            music.volume = min(1, max(0, settings.musicGain))
            guard music.play() else { return false }
            musicPlayer = music
            return true
        } catch {
            return false
        }
    }

    private func hasAudioOutput(_ session: AVAudioSession) -> Bool {
        session.currentRoute.outputs.contains {
            $0.portType == .bluetoothA2DP || $0.portType == .bluetoothHFP || $0.portType == .bluetoothLE
        }
    }

    private var musicIsAvailable: Bool {
        guard let name = settings.musicFile else { return true }
        return isBasename(name) && FileManager.default.fileExists(atPath: musicURL.appendingPathComponent(name).path)
    }

    private var playlistIsComplete: Bool {
        guard let playlist = settings.playlist else { return true }
        let available = Set(receivedFiles.map { $0.lastPathComponent })
        return playlist.allSatisfy { available.contains($0) }
    }

    private func stop() {
        playbackGeneration += 1
        player?.stop()
        player = nil
        musicPlayer?.stop()
        musicPlayer = nil
        currentlyPlaying = nil
        isPaused = false
        pendingNext = nil
        status = ""
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func advance() {
        guard let current = currentlyPlaying, let index = receivedFiles.firstIndex(of: current) else {
            stop()
            return
        }
        let wraps = settings.loop == "one" || index == receivedFiles.count - 1
        if wraps {
            completedLoops += 1
            if settings.sessionMode == "loops", settings.sessionTarget > 0,
               Double(completedLoops) >= settings.sessionTarget {
                stop()
                return
            }
        }
        let next: URL
        if settings.loop == "one" {
            next = current
        } else if index + 1 < receivedFiles.count {
            next = receivedFiles[index + 1]
        } else if (settings.loop == "all" || settings.sessionMode == "loops" || settings.sessionMode == "time"),
                  let first = receivedFiles.first {
            next = first
        } else {
            stop()
            return
        }
        if settings.sessionMode == "time", settings.sessionTarget > 0 {
            // Match the phone's fixed-time rule, including its four-second inter-item gap.
            guard let duration = try? AVAudioPlayer(contentsOf: next).duration else {
                stop()
                status = "Could not read the next recording."
                return
            }
            if elapsedRecordingTime + 4 + duration > settings.sessionTarget * 60 {
                stop()
                return
            }
            elapsedRecordingTime += 4
        }
        pendingNext = next
        scheduleNext(next)
    }

    private func scheduleNext(_ next: URL) {
        let generation = playbackGeneration
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self, self.playbackGeneration == generation else { return }
            guard self.playlistIsComplete, self.receivedFiles.contains(next) else {
                self.stop()
                self.status = "Waiting for playlist recordings to sync."
                return
            }
            self.pendingNext = nil
            self.playRecording(next)
        }
    }

    private func activateSession() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func isBasename(_ name: String) -> Bool {
        !name.isEmpty && name != "." && name != ".." && (name as NSString).lastPathComponent == name
    }

    private func reloadFiles() {
        let contents = (try? FileManager.default.contentsOfDirectory(
            at: storageURL, includingPropertiesForKeys: [.contentModificationDateKey]
        )) ?? []
        let audioExts: Set<String> = ["m4a", "mp3", "wav", "caf", "aac"]
        let files = contents.filter { audioExts.contains($0.pathExtension.lowercased()) }
        if let playlist = settings.playlist {
            let byName = Dictionary(uniqueKeysWithValues: files.map { ($0.lastPathComponent, $0) })
            var seen = Set<String>()
            receivedFiles = playlist.compactMap { name in
                guard seen.insert(name).inserted else { return nil }
                return byName[name]
            }
        } else {
            receivedFiles = files.sorted {
                let a = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
                let b = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
                return a > b
            }
        }
    }
}

extension WatchSessionManager: WCSessionDelegate {
    func session(_ session: WCSession,
                 activationDidCompleteWith activationState: WCSessionActivationState,
                 error: Error?) {}

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        if let json = userInfo["watchSettings"] as? String,
           let data = json.data(using: .utf8),
           let updated = try? JSONDecoder().decode(Settings.self, from: data) {
            DispatchQueue.main.async {
                let oldMusic = self.settings.musicFile
                self.settings = updated
                UserDefaults.standard.set(data, forKey: self.settingsKey)
                self.reloadFiles()
                if !self.playlistIsComplete {
                    if self.currentlyPlaying != nil { self.stop() }
                    self.status = "Waiting for playlist recordings to sync."
                } else if let current = self.currentlyPlaying {
                    if !self.receivedFiles.contains(current) {
                        self.stop()
                    } else if !self.musicIsAvailable {
                        self.stop()
                        self.status = "Waiting for background music to sync."
                    } else if oldMusic != updated.musicFile && !self.startMusic() {
                        self.stop()
                        self.status = "Could not play background music."
                    } else {
                        self.musicPlayer?.volume = min(1, max(0, updated.musicGain))
                        if self.isPaused { self.musicPlayer?.pause() }
                    }
                } else {
                    self.status = ""
                }
            }
        }
        guard let name = userInfo["removeFile"] as? String, isBasename(name) else { return }
        let dest = storageURL.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: dest)
        DispatchQueue.main.async {
            var t = self.titles
            t.removeValue(forKey: name)
            self.titles = t
            self.reloadFiles()
            if self.currentlyPlaying?.lastPathComponent == name || !self.playlistIsComplete {
                self.stop()
            }
            if !self.playlistIsComplete { self.status = "Waiting for playlist recordings to sync." }
        }
    }

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        // WCSession deletes the temporary file as soon as this callback returns.
        let name = file.fileURL.lastPathComponent
        guard isBasename(name) else { return }
        let isMusic = (file.metadata?["kind"] as? String) == "music"
        let directory = isMusic ? musicURL : storageURL
        let title = file.metadata?["title"] as? String
        let dest = directory.appendingPathComponent(name)
        let staged = directory.appendingPathComponent(name + ".incoming")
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
            session.transferUserInfo(["receiveFailed": name, "error": error.localizedDescription])
            DispatchQueue.main.async {
                self.status = "Could not save “\(title ?? name)”: \(error.localizedDescription)"
            }
            return
        }
        DispatchQueue.main.async {
            if isMusic {
                if self.currentlyPlaying != nil && self.settings.musicFile == name {
                    if !self.startMusic() {
                        self.stop()
                        self.status = "Could not play background music."
                        return
                    }
                    if self.isPaused { self.musicPlayer?.pause() }
                }
            } else {
                if let title, !title.isEmpty {
                    var t = self.titles
                    t[name] = title
                    self.titles = t
                }
                self.reloadFiles()
            }
            self.status = self.playlistIsComplete
                ? "Received “\(title ?? name)”"
                : "Waiting for playlist recordings to sync."
        }
    }
}

extension WatchSessionManager: AVAudioPlayerDelegate {
    func audioPlayerDidFinishPlaying(_ finishedPlayer: AVAudioPlayer, successfully flag: Bool) {
        DispatchQueue.main.async {
            guard self.player === finishedPlayer else { return }
            if flag {
                self.elapsedRecordingTime += finishedPlayer.duration
                self.advance()
            } else {
                self.stop()
                self.status = "Playback stopped unexpectedly."
            }
        }
    }
}
