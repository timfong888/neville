import Foundation

func completesPlaylistLoop(current: String, start: String, order: [String]) -> Bool {
    guard let currentIndex = order.firstIndex(of: current),
          let startIndex = order.firstIndex(of: start) else { return order.last == current }
    return (currentIndex + 1) % order.count == startIndex
}

#if canImport(WatchConnectivity)
import WatchConnectivity
import AVFoundation

/// Receives audio files from the paired iPhone and plays them offline.
final class WatchSessionManager: NSObject, ObservableObject {
    static let shared = WatchSessionManager()

    @Published var receivedFiles: [URL] = []
    @Published var currentlyPlaying: URL?
    @Published var isPaused = false
    @Published var status: String = ""

    private struct MusicOption: Codable {
        var id: String
        var title: String
        var file: String?
    }

    private struct Settings: Codable {
        var loop: String = "all"
        var sessionMode: String = "until-stopped"
        var sessionTarget: Double = 1
        var musicFile: String? = nil
        var musicGain: Float = 1
        var musicOptions: [MusicOption] = []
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
            musicOptions = try values.decodeIfPresent([MusicOption].self, forKey: .musicOptions) ?? []
            playlist = try values.decodeIfPresent([String].self, forKey: .playlist)
        }
    }

    private var player: AVAudioPlayer?
    private var musicPlayer: AVAudioPlayer?
    private let storageURL: URL
    private let musicURL: URL
    private let titlesKey = "recordingTitles"
    private let settingsKey = "watchSettings"
    @Published private var settings: Settings
    private let phoneMusicKey = "watchPhoneMusicFile"
    private let pendingMusicKey = "watchPendingMusicChoice"
    private var playbackGeneration = 0
    private var completedLoops = 0
    private var loopStartName: String?
    private var elapsedRecordingTime: TimeInterval = 0
    private var pendingNext = false
    private var pendingCompletion: Bool?
    private var allowsIncompletePlaylist = false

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
        NotificationCenter.default.addObserver(
            self, selector: #selector(audioRouteChanged),
            name: AVAudioSession.routeChangeNotification, object: nil
        )
        activateSession()
    }

    func title(for url: URL) -> String {
        titles[url.lastPathComponent] ?? url.deletingPathExtension().lastPathComponent
    }

    private var titles: [String: String] {
        get { (UserDefaults.standard.dictionary(forKey: titlesKey) as? [String: String]) ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: titlesKey) }
    }

    var musicTitle: String {
        settings.musicOptions.first { $0.file == settings.musicFile }?.title
            ?? (settings.musicFile == nil ? "Off" : "Background music")
    }

    var canCycleMusic: Bool { !settings.musicOptions.isEmpty }

    func cycleMusic() {
        let options = settings.musicOptions
        guard !options.isEmpty else { return }
        let current = options.firstIndex { $0.file == settings.musicFile }
        let next = options[current.map { ($0 + 1) % options.count } ?? 0]
        settings.musicFile = next.file
        saveSettings()
        UserDefaults.standard.set(next.id, forKey: pendingMusicKey)
        sendPendingMusicChoice()
        updateMusicForSelection()
    }

    private func sendPendingMusicChoice() {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated,
              let choice = UserDefaults.standard.string(forKey: pendingMusicKey) else { return }
        WCSession.default.transferUserInfo(["musicChoice": choice])
    }

    private func saveSettings() {
        if let data = try? JSONEncoder().encode(settings) {
            UserDefaults.standard.set(data, forKey: settingsKey)
        }
    }

    private func updateMusicForSelection() {
        guard currentlyPlaying != nil else { return }
        guard musicIsAvailable else {
            musicPlayer?.stop()
            musicPlayer = nil
            status = "Waiting for background music to sync."
            return
        }
        if !startMusic(paused: isPaused) {
            status = "Could not play background music."
        } else {
            status = ""
        }
    }

    func togglePlaylist() {
        if currentlyPlaying != nil {
            if isPaused {
                activatePlayback(resuming: true)
            } else {
                pausePlayback()
            }
            return
        }
        guard playlistIsComplete else {
            status = "Waiting for playlist recordings to sync."
            return
        }
        guard let url = playlistFiles.first else { return }
        start(url, allowingIncompletePlaylist: false)
    }

    func play(_ url: URL) {
        start(url, allowingIncompletePlaylist: true)
    }

    private func start(_ url: URL, allowingIncompletePlaylist: Bool) {
        stop()
        allowsIncompletePlaylist = allowingIncompletePlaylist
        guard receivedFiles.contains(url) else { return }
        guard musicIsAvailable else {
            status = "Waiting for background music to sync."
            return
        }
        completedLoops = 0
        loopStartName = url.lastPathComponent
        elapsedRecordingTime = 0
        activatePlayback(starting: url)
    }

    private func pausePlayback() {
        isPaused = true
        playbackGeneration += 1
        player?.pause()
        musicPlayer?.pause()
    }

    @objc private func audioRouteChanged(_ notification: Notification) {
        DispatchQueue.main.async {
            guard self.currentlyPlaying != nil, !self.isPaused,
                  !self.hasAudioOutput(AVAudioSession.sharedInstance()) else { return }
            self.pausePlayback()
            self.status = "Connect Bluetooth headphones to play."
        }
    }

    private func activatePlayback(starting url: URL? = nil, resuming: Bool = false) {
        playbackGeneration += 1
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
                    if !resuming { self.stop() }
                    self.status = "Connect Bluetooth headphones to play."
                    return
                }
                guard (self.allowsIncompletePlaylist || self.playlistIsComplete),
                      url.map({ self.receivedFiles.contains($0) }) ?? (self.currentlyPlaying != nil) else {
                    self.stop()
                    self.status = "Waiting for playlist recordings to sync."
                    return
                }
                guard self.musicIsAvailable else {
                    self.stop()
                    self.status = "Waiting for background music to sync."
                    return
                }
                if resuming {
                    self.isPaused = false
                    self.status = ""
                    if let musicPlayer = self.musicPlayer, !musicPlayer.play() {
                        self.stop()
                        self.status = "Could not play background music."
                        return
                    }
                    if let completion = self.pendingCompletion {
                        self.pendingCompletion = nil
                        self.finishRecording(successfully: completion)
                    } else if self.pendingNext {
                        self.scheduleNext()
                    } else if self.player?.play() != true {
                        self.stop()
                        self.status = "Could not start playback."
                    }
                } else {
                    guard self.startMusic() else {
                        self.stop()
                        self.status = "Could not play background music."
                        return
                    }
                    if let url { self.playRecording(url) }
                }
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
    private func startMusic(paused: Bool = false) -> Bool {
        musicPlayer?.stop()
        musicPlayer = nil
        guard settings.musicGain > 0, let name = settings.musicFile else { return true }
        guard isBasename(name) else { return false }
        do {
            let music = try AVAudioPlayer(contentsOf: musicURL.appendingPathComponent(name))
            music.numberOfLoops = -1
            music.volume = min(1, max(0, settings.musicGain))
            guard paused ? music.prepareToPlay() : music.play() else { return false }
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
        guard settings.musicGain > 0, let name = settings.musicFile else { return true }
        return isBasename(name) && FileManager.default.fileExists(atPath: musicURL.appendingPathComponent(name).path)
    }

    private var playlistFiles: [URL] {
        guard let playlist = settings.playlist else { return receivedFiles }
        let byName = Dictionary(uniqueKeysWithValues: receivedFiles.map { ($0.lastPathComponent, $0) })
        var seen = Set<String>()
        return playlist.compactMap { name in
            guard seen.insert(name).inserted else { return nil }
            return byName[name]
        }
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
        pendingNext = false
        pendingCompletion = nil
        allowsIncompletePlaylist = false
        loopStartName = nil
        status = ""
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func advance() {
        guard let current = currentlyPlaying else {
            stop()
            return
        }
        var seen = Set<String>()
        let names = (settings.playlist ?? receivedFiles.map { $0.lastPathComponent })
            .filter { seen.insert($0).inserted }
        let index = names.firstIndex(of: current.lastPathComponent)
        let wraps = settings.loop == "one" || completesPlaylistLoop(
            current: current.lastPathComponent,
            start: loopStartName ?? names.first ?? current.lastPathComponent,
            order: names
        )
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
        } else {
            let nextName: String?
            if let index, index + 1 < names.count {
                nextName = names[index + 1]
            } else if index == nil || settings.loop == "all" || settings.sessionMode == "loops" || settings.sessionMode == "time" {
                nextName = names.first
            } else {
                nextName = nil
            }
            guard let nextName else {
                stop()
                return
            }
            guard let available = receivedFiles.first(where: { $0.lastPathComponent == nextName }) else {
                stop()
                status = "Waiting for playlist recordings to sync."
                return
            }
            next = available
        }
        if settings.sessionMode == "time", settings.sessionTarget > 0 {
            // Match the phone's fixed-time rule, including its four-second inter-item gap.
            guard let duration = try? AVAudioPlayer(contentsOf: next).duration else {
                stop()
                status = "Could not read the next recording."
                return
            }
            if elapsedRecordingTime + 4 + duration >= settings.sessionTarget * 60 {
                stop()
                return
            }
            elapsedRecordingTime += 4
        }
        pendingNext = false
        playRecording(next)
    }

    private func scheduleNext() {
        pendingNext = true
        let generation = playbackGeneration
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self, self.playbackGeneration == generation, !self.isPaused else { return }
            guard self.playlistIsComplete || self.allowsIncompletePlaylist else {
                self.stop()
                self.status = "Waiting for playlist recordings to sync."
                return
            }
            self.advance()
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
            let ordered = playlist.compactMap { name -> URL? in
                guard seen.insert(name).inserted else { return nil }
                return byName[name]
            }
            receivedFiles = ordered + files.filter { !seen.contains($0.lastPathComponent) }.sorted {
                $0.lastPathComponent < $1.lastPathComponent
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
                 error: Error?) {
        if activationState == .activated {
            DispatchQueue.main.async { self.sendPendingMusicChoice() }
        }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        if let json = userInfo["watchSettings"] as? String,
           let data = json.data(using: .utf8),
           let updated = try? JSONDecoder().decode(Settings.self, from: data) {
            DispatchQueue.main.async {
                let oldMusic = self.settings.musicFile
                let oldGain = self.settings.musicGain
                let phoneMusic = updated.musicFile ?? ""
                let previousPhoneMusic = UserDefaults.standard.string(forKey: self.phoneMusicKey)
                let pendingChoice = UserDefaults.standard.string(forKey: self.pendingMusicKey)
                let acknowledged = pendingChoice.flatMap { choice in
                    updated.musicOptions.first { $0.id == choice }
                }.map { $0.file == updated.musicFile } ?? false
                var merged = updated
                if pendingChoice != nil && !acknowledged {
                    merged.musicFile = oldMusic
                } else if pendingChoice == nil, let previousPhoneMusic, previousPhoneMusic == phoneMusic {
                    merged.musicFile = oldMusic
                }
                if acknowledged {
                    UserDefaults.standard.removeObject(forKey: self.pendingMusicKey)
                }
                UserDefaults.standard.set(phoneMusic, forKey: self.phoneMusicKey)
                self.settings = merged
                self.saveSettings()
                self.reloadFiles()
                if !self.playlistIsComplete && !self.allowsIncompletePlaylist {
                    if self.currentlyPlaying != nil { self.stop() }
                    self.status = "Waiting for playlist recordings to sync."
                } else if let current = self.currentlyPlaying {
                    if !self.receivedFiles.contains(current) {
                        self.stop()
                    } else if oldMusic != self.settings.musicFile || (oldGain > 0) != (self.settings.musicGain > 0) {
                        self.updateMusicForSelection()
                    } else {
                        self.musicPlayer?.volume = min(1, max(0, updated.musicGain))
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
            if self.currentlyPlaying?.lastPathComponent == name || (!self.playlistIsComplete && !self.allowsIncompletePlaylist) {
                self.stop()
            }
            if !self.playlistIsComplete && !self.allowsIncompletePlaylist {
                self.status = "Waiting for playlist recordings to sync."
            }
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
                    if !self.startMusic(paused: self.isPaused) {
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
            if self.isPaused && !self.hasAudioOutput(AVAudioSession.sharedInstance()) {
                self.status = "Connect Bluetooth headphones to play."
            } else {
                self.status = self.playlistIsComplete
                    ? "Received “\(title ?? name)”"
                    : "Waiting for playlist recordings to sync."
            }
        }
    }
}

extension WatchSessionManager {
    private func finishRecording(successfully flag: Bool) {
        if flag, let player {
            elapsedRecordingTime += player.duration
            player.stop()
            scheduleNext()
        } else {
            stop()
            status = "Playback stopped unexpectedly."
        }
    }
}

extension WatchSessionManager: AVAudioPlayerDelegate {
    func audioPlayerDidFinishPlaying(_ finishedPlayer: AVAudioPlayer, successfully flag: Bool) {
        DispatchQueue.main.async {
            guard self.player === finishedPlayer else { return }
            if self.isPaused {
                self.pendingCompletion = flag
            } else {
                self.finishRecording(successfully: flag)
            }
        }
    }
}
#endif
