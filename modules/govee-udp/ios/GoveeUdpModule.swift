import ExpoModulesCore
import Foundation

/**
 One unicast UDP socket for Govee LAN control (BSD sockets).

 `open(port)` binds 0.0.0.0:port with SO_REUSEADDR and SO_REUSEPORT and starts a non-blocking
 read loop that emits `onMessage {data, host, port}` per datagram. `send` is a plain unicast
 `sendto`; broadcast and multicast targets are refused here as well as in JS. No SO_BROADCAST,
 no IP_ADD_MEMBERSHIP: the app has no multicast entitlement.

 Rejection codes (the JS side maps them onto `UdpErrorCode`):
 BIND_FAILED, SEND_FAILED, LOCAL_NETWORK_DENIED (errno EHOSTUNREACH or EPERM: iOS Local Network
 permission not granted), CLOSED (send without an open socket, or on a socket iOS reclaimed:
 errno EBADF, EPIPE, ENOTCONN or ENOTSOCK; the socket is closed and the next open rebuilds it).
 */
public final class GoveeUdpModule: Module {
  private static let maxDatagram = 4096

  /** Every access to `fd` and `readSource` happens on this queue. */
  private let queue = DispatchQueue(label: "lampstudio.govee-udp")
  private var fd: Int32 = -1
  private var readSource: DispatchSourceRead?

  public func definition() -> ModuleDefinition {
    Name("GoveeUdp")

    Events("onMessage", "onError")

    AsyncFunction("open") { (port: Int) in
      try self.queue.sync { try self.openSocket(port: port) }
    }

    AsyncFunction("send") { (data: Data, host: String, port: Int) in
      try self.queue.sync { try self.sendDatagram(data, to: host, port: port) }
    }

    AsyncFunction("close") {
      self.queue.sync { self.closeSocket() }
    }

    OnDestroy {
      self.queue.sync { self.closeSocket() }
    }
  }

  // MARK: - Socket (all on `queue`)

  private func openSocket(port: Int) throws {
    if fd >= 0 {
      return // already open: idempotent
    }
    guard port > 0, port <= 65535 else {
      throw udpError("BIND_FAILED", "Invalid port \(port)")
    }
    let sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
    guard sock >= 0 else {
      throw udpError("BIND_FAILED", "socket() failed: errno \(errno)")
    }

    var one: Int32 = 1
    let optionLength = socklen_t(MemoryLayout<Int32>.size)
    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &one, optionLength)
    setsockopt(sock, SOL_SOCKET, SO_REUSEPORT, &one, optionLength)

    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = UInt16(port).bigEndian
    address.sin_addr.s_addr = in_addr_t(0) // INADDR_ANY: 0.0.0.0
    let bound = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
        bind(sock, sockaddrPointer, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bound == 0 else {
      let code = errno
      Darwin.close(sock)
      throw udpError("BIND_FAILED", "bind(0.0.0.0:\(port)) failed: errno \(code)")
    }

    let flags = fcntl(sock, F_GETFL)
    _ = fcntl(sock, F_SETFL, flags | O_NONBLOCK)

    let source = DispatchSource.makeReadSource(fileDescriptor: sock, queue: queue)
    source.setEventHandler { [weak self] in
      self?.receive()
    }
    source.setCancelHandler {
      Darwin.close(sock)
    }
    fd = sock
    readSource = source
    source.resume()
  }

  private func closeSocket() {
    guard fd >= 0 else {
      return // already closed: idempotent
    }
    fd = -1
    // The cancel handler closes the descriptor once the source has stopped reading it.
    readSource?.cancel()
    readSource = nil
  }

  private func sendDatagram(_ data: Data, to host: String, port: Int) throws {
    guard fd >= 0 else {
      throw udpError("CLOSED", "The UDP socket is closed")
    }
    guard port > 0, port <= 65535 else {
      throw udpError("SEND_FAILED", "Invalid port \(port)")
    }
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = UInt16(port).bigEndian
    guard inet_pton(AF_INET, host, &address.sin_addr) == 1 else {
      throw udpError("SEND_FAILED", "Not an IPv4 address: \(host)")
    }
    guard GoveeUdpModule.isUnicast(address.sin_addr) else {
      throw udpError("SEND_FAILED", "Refusing a non-unicast target: \(host)")
    }

    let sent = data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> Int in
      withUnsafePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
          sendto(fd, bytes.baseAddress, data.count, 0, sockaddrPointer, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
    }
    if sent < 0 {
      let code = errno
      if code == EHOSTUNREACH || code == EPERM {
        throw udpError("LOCAL_NETWORK_DENIED", "sendto failed: errno \(code)")
      }
      if code == EBADF || code == EPIPE || code == ENOTCONN || code == ENOTSOCK {
        // iOS reclaimed the socket while the app was suspended: close it, JS opens a new one.
        closeSocket()
        throw udpError("CLOSED", "sendto failed on a dead socket: errno \(code)")
      }
      throw udpError("SEND_FAILED", "sendto failed: errno \(code)")
    }
  }

  private func receive() {
    guard fd >= 0 else {
      return
    }
    let capacity = GoveeUdpModule.maxDatagram
    var buffer = [UInt8](repeating: 0, count: capacity)
    var from = sockaddr_in()
    var fromLength = socklen_t(MemoryLayout<sockaddr_in>.size)
    let count = withUnsafeMutablePointer(to: &from) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
        recvfrom(fd, &buffer, capacity, 0, sockaddrPointer, &fromLength)
      }
    }
    if count < 0 {
      let code = errno
      if code == EAGAIN || code == EWOULDBLOCK || code == EINTR {
        return
      }
      // The receive loop cannot continue: close the socket and tell JS, which reopens on demand.
      closeSocket()
      sendEvent("onError", ["code": "CLOSED", "message": "recvfrom failed: errno \(code)"])
      return
    }
    if count == 0 {
      return
    }
    sendEvent("onMessage", [
      "data": Data(bytes: buffer, count: Int(count)),
      "host": GoveeUdpModule.dotted(from.sin_addr),
      "port": Int(UInt16(bigEndian: from.sin_port))
    ])
  }

  // MARK: - Helpers

  /** True for a host address: not 224.0.0.0/4 or above (multicast, reserved, 255.255.255.255), not ending in .0 or .255. */
  private static func isUnicast(_ addr: in_addr) -> Bool {
    let value = UInt32(bigEndian: addr.s_addr)
    let first = UInt8(truncatingIfNeeded: value >> 24)
    let last = UInt8(truncatingIfNeeded: value)
    return first < 224 && last != 0 && last != 255
  }

  private static func dotted(_ addr: in_addr) -> String {
    var addr = addr
    var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
    guard inet_ntop(AF_INET, &addr, &text, socklen_t(INET_ADDRSTRLEN)) != nil else {
      return ""
    }
    return String(cString: text)
  }

  private func udpError(_ code: String, _ message: String) -> Exception {
    return Exception(name: "GoveeUdp", description: message, code: code)
  }
}
