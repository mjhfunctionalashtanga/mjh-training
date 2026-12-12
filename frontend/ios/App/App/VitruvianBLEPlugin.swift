import Capacitor
import CoreBluetooth
import Foundation
import UIKit

/**
 * The Vitruvian cable machine over CoreBluetooth, for the admin trainer screen in the iPhone app
 * (docs/dev/vitruvian.md, "iPhone"). WKWebView has no Web Bluetooth, so this stands in for it.
 *
 * A THIN BYTE PIPE. It builds no frame and decides nothing about a set: every command frame is
 * built and checked on the page (lib/vitruvian/protocol.ts, the cap filter in control-transport.ts)
 * and arrives here as base64. The page's link is lib/vitruvian/capacitor-transport.ts, which also
 * runs the polling (sample every 100 ms, property every 500 ms) and its own one-at-a-time queue.
 *
 * What it took from the Apple TV app's VitruvianBLE.swift (branch mjh-tvos), itself a port of
 * workoutmachineappfree's device.js:
 *   - names starting "Vee" or "Vitruvian"; the central is made on the first scan, so the Bluetooth
 *     prompt comes when the trainer connects, not at launch;
 *   - service 6e400001-…, every characteristic in it; the command characteristic 6e400002-… is
 *     written WITH response (device.js:221-234);
 *   - one GATT operation at a time (device.js:53-89), each with a 2 s limit so one that never
 *     answers cannot stall everything behind it;
 *   - STOP does not wait in that queue: a write marked `urgent` drops every queued write and goes
 *     out at once;
 *   - maximumWriteValueLength is logged and returned (a 96-byte program frame must fit one write).
 * One thing on top: every write's response is matched to the write that asked for it by a token,
 * so a late response after a timeout can never complete the next write.
 *
 * Backgrounding: iOS may suspend the page (and with it the link's JavaScript) as soon as the app
 * leaves the screen. So the page hands this plugin the release frame while a set is loaded
 * (setStopOnBackground). When the app resigns active with it armed, or enters the background at
 * with a set loaded, the plugin writes those bytes itself, waits for the answer (1 s at most), then
 * drops the link. Nothing resumes: the page sees a 'disconnected' event with reason 'backgrounded'.
 * An idle link (no set loaded) is KEPT in the background (owner, 2026-12-12: "stay connected until I
 * tap Disconnect") for 10 minutes at most (`idleBackgroundLimit`): then, or on coming back after
 * that long, it is dropped with reason 'idle', so a phone left in a pocket does not hold the machine
 * from the next person. If iOS suspends the app before the timer, the check on coming back drops it.
 *
 * Usage from JS (capacitor-transport.ts):
 *   const BLE = registerPlugin('VitruvianBLE')
 *   await BLE.status()                                  // { state, connected }
 *   await BLE.scan({ timeoutMs, settleMs })             // { devices: [{ id, name, rssi }] }, strongest first
 *   await BLE.connect({ id, timeoutMs })                // { id, name, maxWriteWithResponse, maxWriteWithoutResponse,
 *                                                       //   characteristics: [{ uuid, properties: ['read', 'notify', …] }] }
 *   await BLE.startNotifications({ uuid })
 *   await BLE.write({ value: base64, urgent })          // the command characteristic, with response
 *   await BLE.read({ uuid })                            // { value: base64 }; the sample or property characteristic
 *   await BLE.setStopOnBackground({ value: base64 | null })
 *   await BLE.disconnect()
 *   BLE.addListener('notify', ({ uuid, value }) => …)
 *   BLE.addListener('disconnected', ({ reason, stopSent }) => …)   // reason: 'peripheral' | 'app' | 'backgrounded' | 'idle' | 'failed'
 *   BLE.addListener('log', ({ message }) => …)
 * UUIDs are lowercase strings; capacitor-transport.test.js checks the ones below against protocol.ts.
 */
@objc(VitruvianBLEPlugin)
public class VitruvianBLEPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "VitruvianBLEPlugin"
    public let jsName = "VitruvianBLE"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setStopOnBackground", returnType: CAPPluginReturnPromise),
    ]

    // The machine's GATT layout (protocol.ts SERVICE_UUID, COMMAND_CHAR_UUID, SAMPLE_CHAR_UUID;
    // transport.ts PROPERTY_CHAR_UUID).
    static let serviceUUID = CBUUID(string: "6e400001-b5a3-f393-e0a9-e50e24dcca9e")
    static let commandUUID = CBUUID(string: "6e400002-b5a3-f393-e0a9-e50e24dcca9e")
    static let sampleUUID = CBUUID(string: "90e991a6-c548-44ed-969b-eb541014eae3")
    static let propertyUUID = CBUUID(string: "5fa538ec-d041-42f6-bbd6-c30d475387b7")
    static let namePrefixes = ["Vee", "Vitruvian"]
    static let opTimeout: TimeInterval = 2.0
    static let backgroundStopWait: TimeInterval = 1.0
    /// How long an idle link stays while the app is in the background.
    static let idleBackgroundLimit: TimeInterval = 10 * 60

    // Everything below is touched on the main queue only (the central's queue).
    private var central: CBCentralManager?
    private var whenPoweredOn: [(String?) -> Void] = []

    private var seen: [UUID: CBPeripheral] = [:]
    private var found: [UUID: (name: String, rssi: Int)] = [:]
    private var scanCall: CAPPluginCall?
    private var scanTimer: Timer?
    private var settleTimer: Timer?

    private var peripheral: CBPeripheral?
    private var command: CBCharacteristic?
    private var chars: [CBCharacteristic] = []
    private var connectCall: CAPPluginCall?
    private var connectTimer: Timer?
    private var isConnected = false
    /// Why the link is being dropped, for the 'disconnected' event; nil: the machine dropped it.
    private var dropReason: String?
    private var stopSent = false

    private enum Op {
        case write(Data, CAPPluginCall)
        case read(CBCharacteristic, CAPPluginCall)
    }
    private var queue: [Op] = []
    private var current: (op: Op, token: Int)?
    private var opTimer: Timer?
    private var nextToken = 0
    /// One entry per write sent, in order: CoreBluetooth answers writes on one characteristic in
    /// the order they went out, and answers each exactly once (or the link drops).
    private enum Ack { case op(Int), urgent(Int), background }
    private var acks: [Ack] = []
    private var urgentCalls: [Int: (call: CAPPluginCall, timer: Timer)] = [:]
    private var notifyCalls: [CBUUID: CAPPluginCall] = [:]

    private var stopOnBackground: Data?
    private var leaving = false
    private var leaveTimer: Timer?
    private var bgTask: UIBackgroundTaskIdentifier = .invalid
    private var afterDrop: (() -> Void)?
    private var backgroundedAt: Date?
    private var idleTimer: Timer?
    private var afterDropTimer: Timer?

    override public func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(willResignActive), name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(didEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    private func onMain(_ f: @escaping () -> Void) {
        if Thread.isMainThread { f() } else { DispatchQueue.main.async(execute: f) }
    }

    private func log(_ message: String) {
        CAPLog.print("[VitruvianBLE] \(message)")
        notifyListeners("log", data: ["message": message])
    }

    private static func hex(_ u: CBUUID) -> String { u.uuidString.lowercased() }

    // MARK: status and power

    @objc func status(_ call: CAPPluginCall) {
        onMain {
            call.resolve(["state": self.stateName(), "connected": self.isConnected])
        }
    }

    private func stateName() -> String {
        guard let c = central else { return "unknown" }
        switch c.state {
        case .poweredOn: return "on"
        case .poweredOff: return "off"
        case .unauthorized: return "unauthorized"
        case .unsupported: return "unsupported"
        case .resetting: return "resetting"
        default: return "unknown"
        }
    }

    /// Runs `then` once Bluetooth is on, or with the reason it cannot be. Makes the central (and so
    /// the permission prompt) on first use.
    private func poweredOn(_ then: @escaping (String?) -> Void) {
        if central == nil {
            whenPoweredOn.append(then)
            central = CBCentralManager(delegate: self, queue: .main)
            return
        }
        switch central!.state {
        case .poweredOn: then(nil)
        case .unknown, .resetting: whenPoweredOn.append(then)
        default: then(problem())
        }
    }

    private func problem() -> String {
        switch central?.state {
        case .unauthorized?: return "Bluetooth is not allowed for MJH Training (Settings, Privacy, Bluetooth)."
        case .poweredOff?: return "Bluetooth is off."
        case .unsupported?: return "This iPhone has no Bluetooth LE."
        default: return "Bluetooth is not ready."
        }
    }

    // MARK: scanning

    @objc func scan(_ call: CAPPluginCall) {
        let timeout = (call.getDouble("timeoutMs") ?? 10000) / 1000
        let settle = (call.getDouble("settleMs") ?? 1500) / 1000
        onMain {
            self.poweredOn { problem in
                if let p = problem { call.reject(p, "unavailable"); return }
                // A link an earlier page left behind (a reload, the web content process restarted):
                // this plugin outlives the page. Release and drop it first; a connected machine
                // does not advertise, so the scan would not find it anyway.
                if self.peripheral != nil {
                    self.log("a link from an earlier page is still up: releasing and dropping it first")
                    self.dropStale { self.startScan(call, timeout: timeout, settle: settle) }
                    return
                }
                self.startScan(call, timeout: timeout, settle: settle)
            }
        }
    }

    private func startScan(_ call: CAPPluginCall, timeout: TimeInterval, settle: TimeInterval) {
        finishScan(nil)
        found = [:]
        scanCall = call
        self.settle = settle
        central?.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        scanTimer = Timer.scheduledTimer(withTimeInterval: timeout, repeats: false) { [weak self] _ in self?.finishScan(nil) }
    }
    private var settle: TimeInterval = 1.5

    @objc func stopScan(_ call: CAPPluginCall) {
        onMain { self.finishScan(nil); call.resolve() }
    }

    /// Stops scanning and answers the scan in progress with what it found, strongest first.
    private func finishScan(_ error: String?) {
        scanTimer?.invalidate(); scanTimer = nil
        settleTimer?.invalidate(); settleTimer = nil
        guard let call = scanCall else { return }
        scanCall = nil
        central?.stopScan()
        if let e = error { call.reject(e); return }
        let list = found.sorted { $0.value.rssi > $1.value.rssi }
            .map { ["id": $0.key.uuidString, "name": $0.value.name, "rssi": $0.value.rssi] as [String: Any] }
        call.resolve(["devices": list])
    }

    static func matches(_ name: String?) -> Bool {
        guard let n = name else { return false }
        return namePrefixes.contains { n.hasPrefix($0) }
    }

    // MARK: connecting

    @objc func connect(_ call: CAPPluginCall) {
        guard let idText = call.getString("id"), let id = UUID(uuidString: idText) else { call.reject("id is needed"); return }
        let timeout = (call.getDouble("timeoutMs") ?? 10000) / 1000
        onMain {
            self.poweredOn { problem in
                if let p = problem { call.reject(p, "unavailable"); return }
                if self.peripheral != nil || self.connectCall != nil { call.reject("already connected or connecting"); return }
                guard let p = self.seen[id] ?? self.central?.retrievePeripherals(withIdentifiers: [id]).first else {
                    call.reject("that machine is no longer in range; scan again"); return
                }
                self.finishScan(nil)
                self.peripheral = p
                self.dropReason = nil
                self.stopSent = false
                self.leaving = false
                p.delegate = self
                self.connectCall = call
                self.connectTimer = Timer.scheduledTimer(withTimeInterval: timeout, repeats: false) { [weak self] _ in
                    self?.failConnect("no answer from the machine within \(Int(timeout)) s")
                }
                self.central?.connect(p, options: nil)
            }
        }
    }

    private func failConnect(_ message: String) {
        connectTimer?.invalidate(); connectTimer = nil
        guard let call = connectCall else { return }
        connectCall = nil
        log("connect failed: \(message)")
        call.reject(message)
        dropReason = "failed"
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
        // A peripheral that never connected gets no didDisconnect: forget it here.
        if !isConnected { reset() }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        onMain {
            self.stopOnBackground = nil
            if self.connectCall != nil { self.failConnect("connect cancelled by disconnect") }
            if let p = self.peripheral {
                if self.dropReason == nil { self.dropReason = "app" }
                self.central?.cancelPeripheralConnection(p)
            }
            call.resolve()
        }
    }

    // MARK: notifications, reads, writes

    private func characteristic(_ uuid: String?) -> CBCharacteristic? {
        guard let u = uuid else { return nil }
        let want = CBUUID(string: u)
        return chars.first { $0.uuid == want }
    }

    @objc func startNotifications(_ call: CAPPluginCall) {
        onMain {
            guard self.isConnected, let p = self.peripheral, let c = self.characteristic(call.getString("uuid")) else {
                call.reject("not connected, or no such characteristic"); return
            }
            guard c.uuid != Self.commandUUID, c.properties.contains(.notify) || c.properties.contains(.indicate) else {
                call.reject("that characteristic does not notify"); return
            }
            self.notifyCalls[c.uuid]?.reject("superseded")
            self.notifyCalls[c.uuid] = call
            p.setNotifyValue(true, for: c)
        }
    }

    /// Reads one of the two characteristics the page polls: the sample, or the property keep-alive.
    @objc func read(_ call: CAPPluginCall) {
        onMain {
            guard self.isConnected, !self.leaving, let c = self.characteristic(call.getString("uuid")) else {
                call.reject("not connected, or no such characteristic"); return
            }
            guard c.uuid == Self.sampleUUID || c.uuid == Self.propertyUUID else {
                call.reject("only the sample and property characteristics are read"); return
            }
            self.queue.append(.read(c, call))
            self.pump()
        }
    }

    /// Writes the bytes to the command characteristic, with response. `urgent`: the STOP lane.
    @objc func write(_ call: CAPPluginCall) {
        guard let b64 = call.getString("value"), let data = Data(base64Encoded: b64), !data.isEmpty else {
            call.reject("value (base64) is needed"); return
        }
        let urgent = call.getBool("urgent") ?? false
        onMain {
            guard self.isConnected, let p = self.peripheral, let cmd = self.command else { call.reject("not connected"); return }
            if urgent {
                // Nothing queued may follow a STOP.
                self.dropQueuedWrites("dropped by STOP")
                let token = self.takeToken()
                self.acks.append(.urgent(token))
                let timer = Timer.scheduledTimer(withTimeInterval: Self.opTimeout, repeats: false) { [weak self] _ in
                    guard let entry = self?.urgentCalls.removeValue(forKey: token) else { return }
                    entry.call.reject("no answer within \(Int(Self.opTimeout)) s")
                }
                self.urgentCalls[token] = (call, timer)
                p.writeValue(data, for: cmd, type: .withResponse)
                return
            }
            if self.leaving { call.reject("the app is leaving the screen"); return }
            self.queue.append(.write(data, call))
            self.pump()
        }
    }

    /// The release frame the plugin writes by itself if the app leaves the screen; null disarms.
    @objc func setStopOnBackground(_ call: CAPPluginCall) {
        let b64 = call.getString("value")
        onMain {
            if let s = b64, let d = Data(base64Encoded: s), !d.isEmpty { self.stopOnBackground = d } else { self.stopOnBackground = nil }
            call.resolve()
        }
    }

    // MARK: the queue

    private func takeToken() -> Int { nextToken += 1; return nextToken }

    private func dropQueuedWrites(_ why: String) {
        var kept: [Op] = []
        for op in queue {
            if case .write(_, let c) = op { c.reject(why) } else { kept.append(op) }
        }
        queue = kept
    }

    private func pump() {
        guard current == nil, !queue.isEmpty, let p = peripheral else { return }
        let op = queue.removeFirst()
        let token = takeToken()
        current = (op, token)
        switch op {
        case .write(let data, _):
            guard let cmd = command else { finishCurrent(token, error: "no command characteristic"); return }
            acks.append(.op(token))
            p.writeValue(data, for: cmd, type: .withResponse)
        case .read(let c, _):
            p.readValue(for: c)
        }
        opTimer?.invalidate()
        opTimer = Timer.scheduledTimer(withTimeInterval: Self.opTimeout, repeats: false) { [weak self] _ in
            self?.finishCurrent(token, error: "no answer within \(Int(Self.opTimeout)) s")
        }
    }

    private func finishCurrent(_ token: Int, error: String?, value: Data? = nil) {
        guard let cur = current, cur.token == token else { return }
        opTimer?.invalidate(); opTimer = nil
        current = nil
        switch cur.op {
        case .write(_, let call):
            if let e = error { call.reject(e) } else { call.resolve() }
        case .read(_, let call):
            if let e = error { call.reject(e) } else { call.resolve(["value": (value ?? Data()).base64EncodedString()]) }
        }
        pump()
    }

    private func failEverything(_ why: String) {
        opTimer?.invalidate(); opTimer = nil
        if let cur = current {
            switch cur.op {
            case .write(_, let c): c.reject(why)
            case .read(_, let c): c.reject(why)
            }
        }
        current = nil
        for op in queue {
            switch op {
            case .write(_, let c): c.reject(why)
            case .read(_, let c): c.reject(why)
            }
        }
        queue = []
        acks = []
        for (_, e) in urgentCalls { e.timer.invalidate(); e.call.reject(why) }
        urgentCalls = [:]
        for (_, c) in notifyCalls { c.reject(why) }
        notifyCalls = [:]
    }

    private func reset() {
        peripheral = nil
        command = nil
        chars = []
        isConnected = false
        stopOnBackground = nil
        leaving = false
        leaveTimer?.invalidate(); leaveTimer = nil
        idleTimer?.invalidate(); idleTimer = nil
        backgroundedAt = nil
    }

    // MARK: leaving the screen

    @objc private func willResignActive() {
        // A loaded set (the page armed the release) is stopped even for Control Center or a call
        // banner; an unloaded link is left alone until the app really goes to the background.
        onMain { if self.stopOnBackground != nil { self.leave() } }
    }

    @objc private func didEnterBackground() {
        onMain {
            // A loaded set: the release, then the link dropped, as always.
            if self.stopOnBackground != nil { self.leave(); return }
            guard self.isConnected, !self.leaving else { return }
            // Idle: the link stays, for 10 minutes at most.
            self.log("backgrounded with no set loaded: keeping the link for \(Int(Self.idleBackgroundLimit)) s")
            self.backgroundedAt = Date()
            self.idleTimer?.invalidate()
            self.idleTimer = Timer.scheduledTimer(withTimeInterval: Self.idleBackgroundLimit, repeats: false) { [weak self] _ in self?.idleDrop() }
        }
    }

    @objc private func willEnterForeground() {
        onMain {
            self.idleTimer?.invalidate(); self.idleTimer = nil
            if let at = self.backgroundedAt, Date().timeIntervalSince(at) >= Self.idleBackgroundLimit { self.idleDrop() }
            self.backgroundedAt = nil
        }
    }

    /// The idle link was in the background too long: let it go, so the machine is free for the next phone.
    private func idleDrop() {
        idleTimer?.invalidate(); idleTimer = nil
        backgroundedAt = nil
        guard isConnected, !leaving else { return }
        if bgTask == .invalid {
            bgTask = UIApplication.shared.beginBackgroundTask(withName: "VitruvianIdle") { [weak self] in self?.endBackgroundTask() }
        }
        releaseAndDrop(reason: "idle")
    }

    private func leave() {
        guard isConnected, !leaving else { return }
        if bgTask == .invalid {
            bgTask = UIApplication.shared.beginBackgroundTask(withName: "VitruvianStop") { [weak self] in self?.endBackgroundTask() }
        }
        releaseAndDrop(reason: "backgrounded")
    }

    /// Drops a link a new page did not make: the armed release first, as when leaving the screen.
    /// `then` runs once it is gone (or at most 3 s later).
    private func dropStale(_ then: @escaping () -> Void) {
        afterDrop = then
        afterDropTimer?.invalidate()
        afterDropTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: false) { [weak self] _ in
            guard let self = self else { return }
            self.log("the old link did not close in time: forgetting it")
            self.failEverything("disconnected")
            self.reset()
            self.runAfterDrop()
        }
        if connectCall != nil { failConnect("superseded by a new scan") }
        if peripheral == nil { runAfterDrop(); return }
        if leaving { return }   // already on its way out; didDisconnect runs `then`
        if isConnected { releaseAndDrop(reason: "stale"); return }
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
        reset()
        runAfterDrop()
    }

    private func runAfterDrop() {
        afterDropTimer?.invalidate(); afterDropTimer = nil
        let f = afterDrop
        afterDrop = nil
        f?()
    }

    /// Writes the armed release (if any), waits for its answer (1 s at most), then disconnects.
    private func releaseAndDrop(reason: String) {
        guard let p = peripheral, let cmd = command else {
            if let p = peripheral { central?.cancelPeripheralConnection(p) }
            return
        }
        leaving = true
        dropReason = reason
        dropQueuedWrites("the app left the screen")
        if let stop = stopOnBackground {
            log("\(reason): writing the armed release, then disconnecting")
            acks.append(.background)
            p.writeValue(stop, for: cmd, type: .withResponse)
            leaveTimer = Timer.scheduledTimer(withTimeInterval: Self.backgroundStopWait, repeats: false) { [weak self] _ in self?.dropAfterLeaving() }
        } else {
            log("\(reason): disconnecting")
            dropAfterLeaving()
        }
    }

    private func dropAfterLeaving() {
        leaveTimer?.invalidate(); leaveTimer = nil
        if let p = peripheral { central?.cancelPeripheralConnection(p) } else { endBackgroundTask() }
    }

    private func endBackgroundTask() {
        if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid }
    }
}

extension VitruvianBLEPlugin: CBCentralManagerDelegate {
    public func centralManagerDidUpdateState(_ c: CBCentralManager) {
        log("Bluetooth state: \(stateName())")
        if c.state == .unknown || c.state == .resetting { return }
        let waiting = whenPoweredOn
        whenPoweredOn = []
        let p: String? = c.state == .poweredOn ? nil : problem()
        for f in waiting { f(p) }
        if c.state != .poweredOn {
            finishScan(p)
            if connectCall != nil { failConnect(p ?? "Bluetooth went away") }
        }
    }

    public func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? p.name
        guard scanCall != nil, Self.matches(name), let n = name else { return }
        seen[p.identifier] = p
        found[p.identifier] = (n, RSSI.intValue)
        if settleTimer == nil {
            // The first match: give any other machine in the room a moment to show up too.
            settleTimer = Timer.scheduledTimer(withTimeInterval: settle, repeats: false) { [weak self] _ in self?.finishScan(nil) }
        }
    }

    public func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        p.discoverServices([Self.serviceUUID])
    }

    public func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        failConnect("could not connect: \(error?.localizedDescription ?? "unknown")")
        reset()
    }

    public func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        guard p == peripheral else { return }
        let was = isConnected
        let reason = dropReason ?? "peripheral"
        if connectCall != nil { failConnect("the machine dropped the link: \(error?.localizedDescription ?? "disconnected")") }
        failEverything("disconnected")
        reset()
        dropReason = nil
        if was {
            log("disconnected (\(reason))\(error.map { ": \($0.localizedDescription)" } ?? "")")
            notifyListeners("disconnected", data: ["reason": reason, "stopSent": stopSent])
        }
        stopSent = false
        endBackgroundTask()
        runAfterDrop()
    }
}

extension VitruvianBLEPlugin: CBPeripheralDelegate {
    public func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard let s = p.services?.first(where: { $0.uuid == Self.serviceUUID }) else {
            failConnect("no Vitruvian service on this device"); return
        }
        p.discoverCharacteristics(nil, for: s)
    }

    public func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        guard let call = connectCall else { return }
        chars = s.characteristics ?? []
        guard let cmd = chars.first(where: { $0.uuid == Self.commandUUID }) else {
            failConnect("command characteristic \(Self.hex(Self.commandUUID)) not found"); return   // device.js:160-162
        }
        command = cmd
        connectTimer?.invalidate(); connectTimer = nil
        connectCall = nil
        isConnected = true
        let withResp = p.maximumWriteValueLength(for: .withResponse)
        let withoutResp = p.maximumWriteValueLength(for: .withoutResponse)
        log("connected to \(p.name ?? "Vitruvian"); max write \(withResp) bytes with response, \(withoutResp) without")
        let list: [[String: Any]] = chars.map { c in
            var props: [String] = []
            if c.properties.contains(.read) { props.append("read") }
            if c.properties.contains(.write) { props.append("write") }
            if c.properties.contains(.writeWithoutResponse) { props.append("writeWithoutResponse") }
            if c.properties.contains(.notify) { props.append("notify") }
            if c.properties.contains(.indicate) { props.append("indicate") }
            return ["uuid": Self.hex(c.uuid), "properties": props]
        }
        call.resolve([
            "id": p.identifier.uuidString,
            "name": p.name ?? "Vitruvian",
            "maxWriteWithResponse": withResp,
            "maxWriteWithoutResponse": withoutResp,
            "characteristics": list,
        ])
    }

    public func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        guard let call = notifyCalls.removeValue(forKey: c.uuid) else { return }
        if let e = error { call.reject(e.localizedDescription) } else { call.resolve() }
    }

    public func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        if let cur = current, case .read(let want, _) = cur.op, want.uuid == c.uuid {
            finishCurrent(cur.token, error: error?.localizedDescription, value: c.value)
            return
        }
        guard error == nil, c.isNotifying, let v = c.value else { return }
        notifyListeners("notify", data: ["uuid": Self.hex(c.uuid), "value": v.base64EncodedString()])
    }

    public func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        guard c.uuid == Self.commandUUID, !acks.isEmpty else { return }
        switch acks.removeFirst() {
        case .op(let token):
            finishCurrent(token, error: error?.localizedDescription)   // ignored if that write already timed out
        case .urgent(let token):
            guard let entry = urgentCalls.removeValue(forKey: token) else { return }
            entry.timer.invalidate()
            if let e = error { entry.call.reject(e.localizedDescription) } else { entry.call.resolve() }
        case .background:
            stopSent = error == nil
            log(error == nil ? "release written" : "release failed: \(error!.localizedDescription)")
            dropAfterLeaving()
        }
    }
}
