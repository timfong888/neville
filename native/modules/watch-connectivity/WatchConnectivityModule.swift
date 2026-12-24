import ExpoModulesCore
import WatchConnectivity

/// Phone-side WCSession bridge: activates the session, reports its state, queues file transfers to the
/// watch, and tells JS when a transfer finishes or the watch's paired/installed state changes.
public class WatchConnectivityModule: Module {
    private var sessionActivated = false

    public func definition() -> ModuleDefinition {
        Name("WatchConnectivity")

        // Fired on activation, on sessionWatchStateDidChange (pair, unpair, install, uninstall) and when a
        // queued file transfer finishes. The payload is the same snapshot `state()` returns.
        Events("onWatchStateChange")

        OnCreate {
            self.activateIfNeeded()
        }

        OnStartObserving {
            WatchConnectivityDelegate.shared.onChange = { [weak self] in
                guard let self else { return }
                self.sendEvent("onWatchStateChange", WatchConnectivityModule.snapshot())
            }
        }

        OnStopObserving {
            WatchConnectivityDelegate.shared.onChange = nil
        }

        // Returns true when the session is active and the watch app is installed.
        Function("isAvailable") { () -> Bool in
            guard WCSession.isSupported() else { return false }
            let s = WCSession.default
            return s.activationState == .activated && s.isWatchAppInstalled
        }

        // A snapshot of the session for the Settings screen and the sync loop. `paired` and
        // `installed` read false until activation completes, so callers retry while `activated` is false.
        Function("state") { () -> [String: Any] in
            WatchConnectivityModule.snapshot()
        }

        Function("takeMusicChoices") { () -> [String] in
            WatchConnectivityDelegate.shared.takeMusicChoices()
        }

        // Queues `fileUri` for delivery to the watch. `metadata` (string values only) rides along and
        // is read by the watch's WCSessionDelegate. Returns true when the transfer was *queued*; delivery
        // is reported later through `onWatchStateChange` (see `finished` in the snapshot).
        Function("sendFile") { (fileUri: String, metadata: [String: String]?) -> Bool in
            guard WCSession.isSupported() else { return false }
            let s = WCSession.default
            guard s.activationState == .activated, s.isWatchAppInstalled else { return false }
            let url: URL
            if let parsed = URL(string: fileUri), parsed.isFileURL {
                url = parsed
            } else {
                url = URL(fileURLWithPath: fileUri)
            }
            guard FileManager.default.fileExists(atPath: url.path) else { return false }
            s.transferFile(url, metadata: metadata)
            return true
        }

        // Queues a dictionary for delivery to the watch via transferUserInfo. Used for control
        // messages (e.g. removeFile) that must arrive even when the watch is not reachable.
        // Returns true when the message was successfully enqueued; false when the session guard fired.
        Function("sendUserInfo") { (info: [String: String]) -> Bool in
            guard WCSession.isSupported() else { return false }
            let s = WCSession.default
            guard s.activationState == .activated else { return false }
            s.transferUserInfo(info)
            return true
        }
    }

    // MARK: - Private

    private func activateIfNeeded() {
        guard WCSession.isSupported(), !sessionActivated else { return }
        sessionActivated = true
        WCSession.default.delegate = WatchConnectivityDelegate.shared
        WCSession.default.activate()
    }

    fileprivate static func snapshot() -> [String: Any] {
        guard WCSession.isSupported() else {
            return ["supported": false, "activated": false, "paired": false, "installed": false, "reachable": false,
                    "pending": 0, "pendingFiles": [String](), "finished": [[String: Any]]()]
        }
        let s = WCSession.default
        let outstanding = s.outstandingFileTransfers
        return [
            "supported": true,
            "activated": s.activationState == .activated,
            "paired": s.isPaired,
            "installed": s.isWatchAppInstalled,
            "reachable": s.isReachable,
            "pending": outstanding.count,
            // File names still queued, so a relaunch does not queue the same file twice.
            "pendingFiles": outstanding.map { $0.file.fileURL.lastPathComponent },
            // Transfers that finished in this process, newest last: [{ file, ok, error? }].
            "finished": WatchConnectivityDelegate.shared.finished,
        ]
    }
}

/// Session delegate. Transfers are asynchronous: `transferFile` only queues, and the system reports the
/// result here, possibly minutes later or after the app is relaunched. Results are kept in memory and
/// handed to JS, which records a file as delivered only when `ok` is true.
private final class WatchConnectivityDelegate: NSObject, WCSessionDelegate {
    static let shared = WatchConnectivityDelegate()

    var onChange: (() -> Void)?
    private(set) var finished: [[String: Any]] = []
    private var musicChoices: [String] = []
    private let musicChoicesLock = NSLock()

    func takeMusicChoices() -> [String] {
        musicChoicesLock.lock()
        defer { musicChoicesLock.unlock() }
        let choices = musicChoices
        musicChoices.removeAll()
        return choices
    }

    func session(_ session: WCSession,
                 activationDidCompleteWith activationState: WCSessionActivationState,
                 error: Error?) {
        if let error { print("[WatchConnectivity] activation error:", error) }
        notify()
    }

    /// Paired, installed or complication state changed: the watch app was just installed, or removed.
    func sessionWatchStateDidChange(_ session: WCSession) {
        notify()
    }

    func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
        record(file: fileTransfer.file.fileURL.lastPathComponent, ok: error == nil, error: error?.localizedDescription)
    }

    /// The watch received the bytes but could not keep them (full disk, failed move). It reports that here,
    /// after the system's successful didFinish, so the newest result for the file is the failure.
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        if let choice = userInfo["musicChoice"] as? String {
            musicChoicesLock.lock()
            musicChoices.append(choice)
            musicChoicesLock.unlock()
            notify()
        }
        if let file = userInfo["receiveFailed"] as? String {
            record(file: file, ok: false, error: userInfo["error"] as? String)
        }
    }

    private func record(file: String, ok: Bool, error: String?) {
        var entry: [String: Any] = ["file": file, "ok": ok]
        if let error { entry["error"] = error }
        DispatchQueue.main.async {
            self.finished.append(entry)
            if self.finished.count > 20 { self.finished.removeFirst(self.finished.count - 20) }
            self.notify()
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    private func notify() {
        DispatchQueue.main.async { self.onChange?() }
    }
}
