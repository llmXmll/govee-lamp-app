package expo.modules.goveeudp

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketException

/**
 * One unicast UDP socket for Govee LAN control: the Android side of modules/govee-udp (the
 * Swift side is ios/GoveeUdpModule.swift; both expose the same open / send / close and the
 * same onMessage / onError events).
 *
 * `open(port)` binds 0.0.0.0:port with SO_REUSEADDR and starts a blocking receive thread that
 * emits `onMessage {data, host, port}` per datagram. `send` is a plain unicast send; broadcast
 * and multicast targets are refused here as well as in JS (no SO_BROADCAST, no group joins).
 *
 * Rejection codes (the JS side maps them onto `UdpErrorCode`): BIND_FAILED, SEND_FAILED,
 * CLOSED (send without an open socket, or on a socket the system closed underneath us; the
 * socket is closed and the next open rebuilds it). LOCAL_NETWORK_DENIED is iOS only.
 */
class GoveeUdpModule : Module() {
  private val lock = Any()
  private var socket: DatagramSocket? = null
  private var reader: Thread? = null

  override fun definition() = ModuleDefinition {
    Name("GoveeUdp")

    Events("onMessage", "onError")

    AsyncFunction("open") { port: Int ->
      synchronized(lock) { openSocket(port) }
    }

    AsyncFunction("send") { data: ByteArray, host: String, port: Int ->
      sendDatagram(data, host, port)
    }

    AsyncFunction("close") {
      synchronized(lock) { closeSocket() }
    }

    OnDestroy {
      synchronized(lock) { closeSocket() }
    }
  }

  // MARK: - Socket (open/close under `lock`)

  private fun openSocket(port: Int) {
    if (socket != null) {
      return // already open: idempotent
    }
    if (port <= 0 || port > 65535) {
      throw udpError("BIND_FAILED", "Invalid port $port")
    }
    val sock = try {
      DatagramSocket(null).apply {
        reuseAddress = true
        broadcast = false
        bind(InetSocketAddress(port))
      }
    } catch (e: Exception) {
      throw udpError("BIND_FAILED", "bind(0.0.0.0:$port) failed: ${e.message}", e)
    }
    socket = sock
    reader = Thread({ receiveLoop(sock) }, "lampstudio.govee-udp").apply {
      isDaemon = true
      start()
    }
  }

  private fun closeSocket() {
    val sock = socket ?: return // already closed: idempotent
    socket = null
    reader = null
    // close() unblocks the receive loop, which then sees the socket is gone and exits quietly.
    sock.close()
  }

  private fun sendDatagram(data: ByteArray, host: String, port: Int) {
    val sock = synchronized(lock) { socket } ?: throw udpError("CLOSED", "The UDP socket is closed")
    if (port <= 0 || port > 65535) {
      throw udpError("SEND_FAILED", "Invalid port $port")
    }
    val address = parseIpv4(host) ?: throw udpError("SEND_FAILED", "Not an IPv4 address: $host")
    if (!isUnicast(address)) {
      throw udpError("SEND_FAILED", "Refusing a non-unicast target: $host")
    }
    try {
      sock.send(DatagramPacket(data, data.size, InetAddress.getByAddress(address), port))
    } catch (e: SocketException) {
      // The system closed the socket underneath us: close it, JS opens a new one.
      synchronized(lock) {
        if (socket === sock) closeSocket()
      }
      throw udpError("CLOSED", "send failed on a dead socket: ${e.message}", e)
    } catch (e: Exception) {
      throw udpError("SEND_FAILED", "send failed: ${e.message}", e)
    }
  }

  private fun receiveLoop(sock: DatagramSocket) {
    val buffer = ByteArray(MAX_DATAGRAM)
    while (true) {
      val packet = DatagramPacket(buffer, buffer.size)
      try {
        sock.receive(packet)
      } catch (e: Exception) {
        val stillOurs = synchronized(lock) {
          if (socket === sock) {
            closeSocket()
            true
          } else {
            false
          }
        }
        // Closed on purpose: exit quietly. Died on its own: tell JS, which reopens on demand.
        if (stillOurs) {
          sendEvent("onError", mapOf("code" to "CLOSED", "message" to "receive failed: ${e.message}"))
        }
        return
      }
      if (packet.length <= 0) continue
      sendEvent(
        "onMessage",
        mapOf(
          "data" to packet.data.copyOfRange(packet.offset, packet.offset + packet.length),
          "host" to (packet.address?.hostAddress ?: ""),
          "port" to packet.port
        )
      )
    }
  }

  // MARK: - Helpers

  private fun udpError(code: String, message: String, cause: Throwable? = null) =
    CodedException(code, message, cause)

  companion object {
    private const val MAX_DATAGRAM = 4096

    /** Dotted IPv4 text to 4 bytes, without a DNS lookup; null when it is not one. */
    fun parseIpv4(host: String): ByteArray? {
      val parts = host.split('.')
      if (parts.size != 4) return null
      val bytes = ByteArray(4)
      for (i in 0 until 4) {
        val part = parts[i]
        if (part.isEmpty() || part.length > 3 || !part.all { it.isDigit() }) return null
        val value = part.toInt()
        if (value > 255) return null
        bytes[i] = value.toByte()
      }
      return bytes
    }

    /** True for a host address: not 224.0.0.0/4 or above (multicast, reserved, 255.255.255.255), not ending in .0 or .255. */
    fun isUnicast(address: ByteArray): Boolean {
      val first = address[0].toInt() and 0xff
      val last = address[3].toInt() and 0xff
      return first < 224 && last != 0 && last != 255
    }
  }
}
