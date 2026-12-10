// CoreBluetooth for the Vitruvian, after workoutmachineappfree's device.js:
//   scan for names starting "Vee" (device.js:111; "Vitruvian" too, as Cable-4-Vitruvian does)
//   service 6e400001-…, every characteristic in it (device.js:130-158)
//   notifications on the seven notify characteristics, reps on 8308f2a6-… (device.js:178-218)
//   one GATT operation at a time (device.js:53-89)
//   writes WITH response to 6e400002-… (device.js:221-234)
//   sample read every 100 ms, property every 500 ms while a set runs (device.js:372-441)
// One difference on purpose: STOP does not wait in that queue. writeStopNow() drops every queued
// write and writes the stop frame at once.
//
// Everything here runs on the main queue (the central's queue); the async write hops onto it.
import Foundation
import CoreBluetooth

final class VitruvianBLE: NSObject, ObservableObject, VitruvianLink {
    struct Found: Identifiable, Equatable {
        let id: UUID
        let name: String
        let rssi: Int
    }

    enum Status: Equatable {
        case off, idle, scanning, connecting(String), connected(String), unavailable(String)
    }

    @Published private(set) var status: Status = .off
    @Published private(set) var found: [Found] = []
    @Published private(set) var connectedName: String? = nil
    @Published private(set) var maxWriteLength: Int? = nil

    var onMonitor: (([UInt8]) -> Void)?
    var onRep: (([UInt8]) -> Void)?
    var onDisconnect: (() -> Void)?
    /// Called once the characteristics are found and notifications are on (then the app sends init).
    var onReady: (() -> Void)?

    private var central: CBCentralManager?
    private var peripherals: [UUID: CBPeripheral] = [:]
    private var peripheral: CBPeripheral?
    private var rx: CBCharacteristic?
    private var monitor: CBCharacteristic?
    private var property: CBCharacteristic?
    private var pendingScan = false
    private(set) var isConnected = false
    var deviceKey: String? { peripheral?.identifier.uuidString }

    // The GATT queue (device.js:53-89).
    private enum Op {
        case write(Data, String, CheckedContinuation<Void, Error>)
        case read(CBCharacteristic)
    }
    private enum WriteAck { case op, stop }
    private var queue: [Op] = []
    private var current: Op?
    private var currentStarted = Date()
    /// Write responses come back in the order the writes went out: the queue's own and STOP's.
    private var acks: [WriteAck] = []
    private var monitorTimer: Timer?
    private var propertyTimer: Timer?
    private var opTimer: Timer?

    struct LinkError: Error, CustomStringConvertible {
        let description: String
    }

    // MARK: scanning and connecting

    /// The central is made on the first Connect, not at launch: the Bluetooth prompt comes then.
    func scan() {
        found = []
        if central == nil {
            pendingScan = true
            central = CBCentralManager(delegate: self, queue: .main)
            return
        }
        guard central?.state == .poweredOn else { pendingScan = true; return }
        status = .scanning
        central?.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    }

    func stopScan() {
        central?.stopScan()
        if status == .scanning { status = .idle }
    }

    func connect(_ id: UUID) {
        guard let p = peripherals[id] else { return }
        stopScan()
        peripheral = p
        p.delegate = self
        status = .connecting(p.name ?? "Vitruvian")
        central?.connect(p, options: nil)
    }

    func disconnect() {
        stopPolling()
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
    }

    static func matches(_ name: String?) -> Bool {
        guard let n = name else { return false }
        return VitruvianUUID.namePrefixes.contains { n.hasPrefix($0) }
    }

    // MARK: VitruvianLink

    func write(_ bytes: [UInt8], label: String) async throws {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            DispatchQueue.main.async {
                guard self.isConnected, self.rx != nil else { cont.resume(throwing: LinkError(description: "not connected")); return }
                self.queue.append(.write(Data(bytes), label, cont))
                self.pump()
            }
        }
    }

    func writeStopNow() {
        let run = {
            // Every write still waiting is dropped: nothing queued may follow a STOP.
            var kept: [Op] = []
            for op in self.queue {
                if case .write(_, _, let c) = op { c.resume(throwing: LinkError(description: "dropped by STOP")) } else { kept.append(op) }
            }
            self.queue = kept
            guard self.isConnected, let p = self.peripheral, let rx = self.rx else { return }
            self.acks.append(.stop)
            p.writeValue(Data(VitruvianProtocol.stopCommand()), for: rx, type: .withResponse)
        }
        if Thread.isMainThread { run() } else { DispatchQueue.main.sync(execute: run) }
    }

    func startPolling() {
        DispatchQueue.main.async {
            self.stopPollingNow()
            self.monitorTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.enqueueRead(self?.monitor) }
            self.propertyTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.enqueueRead(self?.property) }
        }
    }

    func stopPolling() {
        if Thread.isMainThread { stopPollingNow() } else { DispatchQueue.main.async { self.stopPollingNow() } }
    }

    private func stopPollingNow() {
        monitorTimer?.invalidate(); monitorTimer = nil
        propertyTimer?.invalidate(); propertyTimer = nil
        queue.removeAll { if case .read = $0 { return true }; return false }
    }

    // MARK: the queue

    private func enqueueRead(_ c: CBCharacteristic?) {
        guard let c = c, isConnected else { return }
        // One read of each kind waiting at a time, so a slow link cannot pile reads up.
        let waiting = queue.contains { if case .read(let x) = $0 { return x.uuid == c.uuid }; return false }
        if waiting { return }
        if case .read(let x)? = current, x.uuid == c.uuid { return }
        queue.append(.read(c))
        pump()
    }

    private func pump() {
        guard current == nil, !queue.isEmpty, let p = peripheral else { return }
        let op = queue.removeFirst()
        current = op
        currentStarted = Date()
        switch op {
        case .write(let data, _, _):
            guard let rx = rx else { finishCurrent(LinkError(description: "no command characteristic")); return }
            acks.append(.op)
            p.writeValue(data, for: rx, type: .withResponse)
        case .read(let c):
            p.readValue(for: c)
        }
        // A GATT operation that never answers would stall everything behind it.
        opTimer?.invalidate()
        opTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: false) { [weak self] _ in
            self?.finishCurrent(LinkError(description: "no answer within 2 s"))
        }
    }

    private func finishCurrent(_ error: Error?) {
        opTimer?.invalidate(); opTimer = nil
        guard let op = current else { return }
        current = nil
        if case .write(_, _, let cont) = op {
            if let e = error { cont.resume(throwing: e) } else { cont.resume() }
        }
        pump()
    }

    private func failEverything() {
        opTimer?.invalidate(); opTimer = nil
        if case .write(_, _, let c)? = current { c.resume(throwing: LinkError(description: "disconnected")) }
        current = nil
        for op in queue { if case .write(_, _, let c) = op { c.resume(throwing: LinkError(description: "disconnected")) } }
        queue = []
        acks = []
    }
}

extension VitruvianBLE: CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        switch c.state {
        case .poweredOn:
            status = .idle
            if pendingScan { pendingScan = false; scan() }
        case .unauthorized: status = .unavailable("Bluetooth is not allowed for MJH Training (Settings → Privacy).")
        case .poweredOff: status = .unavailable("Bluetooth is off.")
        case .unsupported: status = .unavailable("This device has no Bluetooth LE.")
        default: status = .off
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? p.name
        guard Self.matches(name), let name = name else { return }
        peripherals[p.identifier] = p
        let f = Found(id: p.identifier, name: name, rssi: RSSI.intValue)
        if let i = found.firstIndex(where: { $0.id == f.id }) { found[i] = f } else { found.append(f) }
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        p.discoverServices([CBUUID(string: VitruvianUUID.nusService)])
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        status = .unavailable("Could not connect: \(error?.localizedDescription ?? "unknown")")
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        let was = isConnected
        isConnected = false
        stopPollingNow()
        failEverything()
        rx = nil; monitor = nil; property = nil
        connectedName = nil
        status = .idle
        if was { onDisconnect?() }
    }
}

extension VitruvianBLE: CBPeripheralDelegate {
    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard let s = p.services?.first(where: { $0.uuid == CBUUID(string: VitruvianUUID.nusService) }) else {
            status = .unavailable("No Vitruvian service on this device.")
            central?.cancelPeripheralConnection(p)
            return
        }
        p.discoverCharacteristics(nil, for: s)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        let chars = s.characteristics ?? []
        rx = chars.first { $0.uuid == CBUUID(string: VitruvianUUID.rx) }
        monitor = chars.first { $0.uuid == CBUUID(string: VitruvianUUID.monitor) }
        property = chars.first { $0.uuid == CBUUID(string: VitruvianUUID.property) }
        guard rx != nil else {                                     // device.js:160-162
            status = .unavailable("RX characteristic not found.")
            central?.cancelPeripheralConnection(p)
            return
        }
        let notify = Set(VitruvianUUID.notify.map { CBUUID(string: $0) })
        for c in chars where notify.contains(c.uuid) { p.setNotifyValue(true, for: c) }  // device.js:187-212
        maxWriteLength = p.maximumWriteValueLength(for: .withResponse)
        isConnected = true
        connectedName = p.name ?? "Vitruvian"
        status = .connected(connectedName ?? "Vitruvian")
        onReady?()
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        let bytes = [UInt8](c.value ?? Data())
        if c.uuid == CBUUID(string: VitruvianUUID.repNotify) { onRep?(bytes); return }
        if case .read(let x)? = current, x.uuid == c.uuid {
            if c.uuid == CBUUID(string: VitruvianUUID.monitor), error == nil { onMonitor?(bytes) }
            finishCurrent(nil)
        }
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        guard !acks.isEmpty else { return }
        if acks.removeFirst() == .op {
            if case .write? = current { finishCurrent(error) }
        }
    }
}
