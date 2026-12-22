import AppKit
import Foundation
import Darwin

let fm = FileManager.default
let early = ["runtime", "runtime/profile", "runtime/session", "runtime/crash", "cache", "cache/chromium", "temp", "logs"]
func failure(_ message: String) -> NSError { NSError(domain: "PocketLauncher", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
func rejectLink(_ url: URL) throws {
    let values = try url.resourceValues(forKeys: [.isSymbolicLinkKey])
    if values.isSymbolicLink == true { throw failure("Workspace symbolic link rejected") }
}
func locate(_ start: URL) -> URL? {
    var dir = start
    while true {
        if fm.fileExists(atPath: dir.appendingPathComponent("pocket.manifest.json").path) { return dir }
        let parent = dir.deletingLastPathComponent()
        if parent.path == dir.path { return nil }
        dir = parent
    }
}
func run() throws {
    let app = NSApplication.shared
    let bundle = Bundle.main.bundleURL
    var selected = locate(bundle.deletingLastPathComponent())
    if selected == nil {
        let picker = NSOpenPanel()
        picker.canChooseDirectories = true; picker.canChooseFiles = false
        picker.allowsMultipleSelection = false; picker.message = "Select the portable workspace containing pocket.manifest.json"
        guard picker.runModal() == .OK else { return }
        selected = picker.url
    }
    guard let root = selected else { return }
    var ancestor = root
    while true {
        try rejectLink(ancestor)
        let parent = ancestor.deletingLastPathComponent()
        if parent.path == ancestor.path { break }; ancestor = parent
    }
    let marker = root.appendingPathComponent("pocket.manifest.json")
    try rejectLink(marker)
    guard let size = (try fm.attributesOfItem(atPath: marker.path)[.size]) as? NSNumber, size.intValue <= 4096,
          let data = try JSONSerialization.jsonObject(with: Data(contentsOf: marker)) as? [String: Any],
          data["formatVersion"] as? Int == 1, let id = data["workspaceId"] as? String, UUID(uuidString: id) != nil else { throw failure("Invalid workspace manifest") }
    let free = try root.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity ?? 0
    guard free >= 128 * 1024 * 1024 else { throw failure("Insufficient workspace storage") }
    for relative in early {
        var current = root
        for part in relative.split(separator: "/") {
            current.appendPathComponent(String(part))
            if fm.fileExists(atPath: current.path) { try rejectLink(current) }
            else { try fm.createDirectory(at: current, withIntermediateDirectories: false) }
        }
    }
    let probe = root.appendingPathComponent(".pocket-probe-" + UUID().uuidString)
    let fd = open(probe.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw failure("Workspace is not writable") }
    guard fsync(fd) == 0 else { close(fd); throw failure("Storage flush failed") }
    close(fd); try fm.removeItem(at: probe)
    let lock = root.appendingPathComponent("runtime/launcher.lock")
    let lockFD = open(lock.path, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
    guard lockFD >= 0 else { throw failure("Cannot open workspace lock") }
    defer { close(lockFD) }
    guard flock(lockFD, LOCK_EX | LOCK_NB) == 0 else { throw failure("Workspace is already open") }
    _ = fcntl(lockFD, F_SETFD, FD_CLOEXEC)
    let process = Process()
    process.executableURL = bundle.appendingPathComponent("Contents/MacOS/Electron")
    process.currentDirectoryURL = root
    var env = ProcessInfo.processInfo.environment
    for key in ["ELECTRON_RUN_AS_NODE","NODE_OPTIONS","NODE_PATH","ELECTRON_ENABLE_LOGGING","ELECTRON_LOG_FILE","ELECTRON_ENABLE_STACK_DUMPING","CHROME_LOG_FILE"] { env.removeValue(forKey: key) }
    env["POCKET_WORKSPACE"] = root.path
    for key in ["TMPDIR","TMP","TEMP"] { env[key] = root.appendingPathComponent("temp").path }
    for key in ["XDG_CONFIG_HOME","XDG_DATA_HOME","XDG_STATE_HOME"] { env[key] = root.appendingPathComponent("runtime/profile").path }
    env["XDG_CACHE_HOME"] = root.appendingPathComponent("cache/chromium").path
    env["CUDA_CACHE_PATH"] = root.appendingPathComponent("cache/chromium").path
    process.environment = env
    process.arguments = ["--user-data-dir=" + root.appendingPathComponent("runtime/profile").path, "--disk-cache-dir=" + root.appendingPathComponent("cache/chromium").path, "--disable-background-networking", "--disable-http-cache", "--disable-component-update"]
    try process.run()
    process.waitUntilExit()
    exit(process.terminationStatus)
}
do { try run() } catch {
    let alert = NSAlert(); alert.messageText = "Looping AI Pocket — startup"; alert.informativeText = error.localizedDescription; alert.runModal()
    exit(1)
}
