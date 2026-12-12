import ExpoModulesCore
import WatchConnectivity

/// Phone-side WCSession bridge: activates the session, reports its state, and queues file transfers to the watch.
public class WatchConnectivityModule: Module {
    private var sessionActivated = false

    public func definition() -> ModuleDefinition {
        Name("WatchConnectivity")

        OnCreate {
            self.activateIfNeeded()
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
            guard WCSession.isSupported() else {
                return ["supported": false, "activated": false, "paired": false, "installed": false, "reachable": false, "pending": 0]
            }
            let s = WCSession.default
            return [
                "supported": true,
                "activated": s.activationState == .activated,
                "paired": s.isPaired,
                "installed": s.isWatchAppInstalled,
                "reachable": s.isReachable,
                "pending": s.outstandingFileTransfers.count,
            ]
        }

        // Queues `fileUri` for delivery to the watch. `metadata` (string values only) rides along and
        // is read by the watch's WCSessionDelegate. Returns true when the transfer was enqueued.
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
    }

    // MARK: - Private

    private func activateIfNeeded() {
        guard WCSession.isSupported(), !sessionActivated else { return }
        sessionActivated = true
        WCSession.default.delegate = WatchConnectivityDelegate.shared
        WCSession.default.activate()
    }
}

/// Minimal delegate: logs activation errors; transfers are fire-and-forget for the spike.
private final class WatchConnectivityDelegate: NSObject, WCSessionDelegate {
    static let shared = WatchConnectivityDelegate()

    func session(_ session: WCSession,
                 activationDidCompleteWith activationState: WCSessionActivationState,
                 error: Error?) {
        if let error { print("[WatchConnectivity] activation error:", error) }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }
}
